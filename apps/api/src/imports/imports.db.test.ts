import type { FicConnectionResponse, ImportEnqueueResponse, ImportRunResponse, ListResponse } from '@iconweave/contracts';
import { FIC_IMPORT_OPERATIONS, FIC_IMPORT_QUEUE, FIC_RESOURCE } from '@iconweave/contracts';
import { eq, schema, sql } from '@iconweave/database';
import { changePolicy, currentPolicy } from '@iconweave/integrations';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Importazioni via HTTP, su PostgreSQL reale: l'API accoda (riga del registro e lavoro pg-boss nella stessa
// transazione), mostra registro e stato del collegamento. Non legge mai le credenziali né chiama Fatture in Cloud.

const FAKE_TOKEN = 'FINTO-token-api-5d1e-NON-DEVE-USCIRE';
const FAKE_COMPANY = 'azienda-FINTA-api-3301';

let h: Harness;
let api: Api;
const saved = { token: process.env.FIC_ACCESS_TOKEN, company: process.env.FIC_COMPANY_ID };

beforeAll(async () => {
  // Anche se l'ambiente dell'API avesse le credenziali, l'API non le legge e non le mostra.
  process.env.FIC_ACCESS_TOKEN = FAKE_TOKEN;
  process.env.FIC_COMPANY_ID = FAKE_COMPANY;
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
  if (saved.token === undefined) delete process.env.FIC_ACCESS_TOKEN;
  else process.env.FIC_ACCESS_TOKEN = saved.token;
  if (saved.company === undefined) delete process.env.FIC_COMPANY_ID;
  else process.env.FIC_COMPANY_ID = saved.company;
});

const replies: string[] = [];
async function call<T>(path: string, options: Parameters<Api>[1] = {}) {
  const reply = await api<T>(path, options);
  replies.push(JSON.stringify(reply.body));
  return reply;
}

async function grant(organizationId: string, userId: string) {
  for (const operationType of FIC_IMPORT_OPERATIONS) {
    const { version } = await currentPolicy(h.db, organizationId);
    await changePolicy(h.db, {
      organizationId,
      actor: { kind: 'owner', userId },
      expectedVersion: version,
      command: {
        kind: 'grant',
        capability: {
          agentKey: 'cfo',
          operationType,
          maxLevel: 'L0',
          allowedResources: [FIC_RESOURCE],
          allowedRecipients: null,
          maxCostCentsPerAction: 0,
          expiresAt: null,
        },
      },
      reason: 'Prova',
      evidence: 'Banco di prova',
      now: new Date(NOW),
    });
  }
}

describe('richiesta di importazione', () => {
  it('accoda: riga queued e lavoro in coda con soli identificativi; una seconda richiesta restituisce quella attiva', async () => {
    const first = await call<ImportEnqueueResponse>('/imports/fatture-in-cloud', { method: 'POST' });
    expect(first.status).toBe(202);
    expect(first.body).toMatchObject({
      alreadyActive: false,
      run: { status: 'queued', trigger: 'manual', requestedBy: h.userA, source: 'fatture_in_cloud', outcomeCode: null },
    });
    const jobs = await h.db.execute<{ data: Record<string, unknown> }>(
      sql`select data from pgboss.job where name = ${FIC_IMPORT_QUEUE}`,
    );
    expect(jobs.map((j) => j.data)).toEqual([{ organizationId: h.organizationA, runId: first.body.run.id }]);

    const second = await call<ImportEnqueueResponse>('/imports/fatture-in-cloud', { method: 'POST' });
    expect(second.body).toMatchObject({ alreadyActive: true, run: { id: first.body.run.id } });
    expect(await h.db.execute(sql`select 1 from pgboss.job where name = ${FIC_IMPORT_QUEUE}`)).toHaveLength(1);
  });

  it('richieste contemporanee: una sola importazione accodata', async () => {
    const replies = await Promise.all(
      [0, 1, 2].map(() => call<ImportEnqueueResponse>('/imports/fatture-in-cloud', { method: 'POST', session: h.sessionB })),
    );
    expect(new Set(replies.map((r) => r.body.run.id)).size).toBe(1);
    expect(replies.filter((r) => !r.body.alreadyActive)).toHaveLength(1);
  });

  it('senza sessione: 401, niente in coda', async () => {
    const reply = await call('/imports/fatture-in-cloud', { method: 'POST', session: null });
    expect(reply.status).toBe(401);
  });
});

describe('registro', () => {
  it('elenco con filtri e pagine, dettaglio; ogni azienda vede solo le sue', async () => {
    const list = await call<ListResponse<ImportRunResponse>>('/imports?status=queued&limit=10');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    const id = list.body.items[0]?.id ?? '';
    expect((await call<ImportRunResponse>(`/imports/${id}`)).body).toMatchObject({ id, status: 'queued' });
    expect((await call(`/imports/${id}`, { session: h.sessionB })).status).toBe(404);
    expect((await call(`/imports/${missingId()}`)).status).toBe(404);
    expect((await call('/imports/non-un-id')).status).toBe(404);
    expect((await call('/imports?status=inventato')).status).toBe(400);
    expect((await call<ListResponse<ImportRunResponse>>('/imports?status=completed')).body.total).toBe(0);
  });
});

describe('stato del collegamento', () => {
  it('senza capability: permesso mancante, configurazione sconosciuta', async () => {
    const reply = await call<FicConnectionResponse>('/imports/fatture-in-cloud/connection');
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      resource: FIC_RESOURCE,
      agentKey: 'cfo',
      permission: { allowed: false },
      configured: 'unknown',
      activeRun: { status: 'queued' },
    });
    expect(reply.body.permission.checks.map((c) => [c.operationType, c.ruleCode])).toEqual([
      ['fic.issued_invoices.list', 'CAPABILITY_MISSING'],
      ['fic.received_invoices.list', 'CAPABILITY_MISSING'],
    ]);
    // Le letture dell'anagrafica sono facoltative: a parte, non tolgono nulla al permesso delle fatture (puntata 102)
    expect(reply.body.optionalChecks.map((c) => [c.operationType, c.allowed])).toEqual([
      ['fic.clients.list', false],
      ['fic.suppliers.list', false],
    ]);
    // Nessuna valutazione registrata come azione: è solo una verifica
    const audit = await h.db.select().from(schema.auditEvents).where(eq(schema.auditEvents.organizationId, h.organizationA));
    expect(audit.filter((a) => a.kind === 'governor_decision')).toEqual([]);
  });

  it('con la capability concessa dal proprietario: permesso presente; esito «non configurato» ⇒ configured no', async () => {
    await grant(h.organizationA, h.userA);
    const [run] = await h.db.select().from(schema.importRuns).where(eq(schema.importRuns.organizationId, h.organizationA));
    await h.db
      .update(schema.importRuns)
      .set({ status: 'failed', outcomeCode: 'NOT_CONFIGURED', message: 'Collegamento non configurato', finishedAt: NOW })
      .where(eq(schema.importRuns.id, run?.id ?? ''));
    const reply = await call<FicConnectionResponse>('/imports/fatture-in-cloud/connection');
    expect(reply.body).toMatchObject({ permission: { allowed: true }, configured: 'no', activeRun: null, lastRun: { outcomeCode: 'NOT_CONFIGURED', clientEmailsRead: false, counts: { emailsFilled: 0 } } });
    expect(reply.body.optionalChecks.every((c) => !c.allowed)).toBe(true);
    // Dopo, si può accodare di nuovo
    const again = await call<ImportEnqueueResponse>('/imports/fatture-in-cloud', { method: 'POST' });
    expect(again.body.alreadyActive).toBe(false);
  });
});

describe('segreti', () => {
  it('nessuna risposta contiene token o ID azienda presenti nell’ambiente', () => {
    expect(replies.length).toBeGreaterThan(5);
    for (const body of replies) {
      expect(body).not.toContain(FAKE_TOKEN);
      expect(body).not.toContain(FAKE_COMPANY);
    }
  });
});
