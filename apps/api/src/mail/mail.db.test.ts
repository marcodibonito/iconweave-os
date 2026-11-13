import type {
  ErrorResponse,
  LeadResponse,
  ListResponse,
  MailCandidateAcceptResponse,
  MailCandidateResponse,
  MailConnectionResponse,
  MailEnqueueResponse,
  MailRunResponse,
} from '@iconweave/contracts';
import { MAIL_AGENT_KEYS, MAIL_DEFAULT_LEGAL_BASIS, MAIL_IMPORT_QUEUE, MAIL_OPERATIONS, MAIL_RESOURCE, type MailPurpose } from '@iconweave/contracts';
import { and, eq, schema, sql } from '@iconweave/database';
import { changePolicy, currentPolicy } from '@iconweave/integrations';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Posta via HTTP, su PostgreSQL reale: l'API accoda le letture (riga e lavoro pg-boss nella stessa transazione),
// mostra registro, collegamento e candidati, e trasforma un candidato accettato in lead. Non legge mai le credenziali
// di Gmail né chiama Google: anche se l'ambiente le avesse, non compaiono in nessuna risposta.

const FAKE = {
  GMAIL_CLIENT_ID: 'client-FINTO-api.apps.googleusercontent.com',
  GMAIL_CLIENT_SECRET: 'GOCSPX-FINTO-api-NON-DEVE-USCIRE',
  GMAIL_REFRESH_TOKEN: '1//FINTO-api-aggiornamento-NON-DEVE-USCIRE',
  GMAIL_MAILBOX: 'casella-finta-api@ideaware.example',
};

let h: Harness;
let api: Api;
const saved = Object.fromEntries(Object.keys(FAKE).map((k) => [k, process.env[k]]));

beforeAll(async () => {
  Object.assign(process.env, FAKE);
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const replies: string[] = [];
async function call<T>(path: string, options: Parameters<Api>[1] = {}) {
  const reply = await api<T>(path, options);
  replies.push(JSON.stringify(reply.body));
  return reply;
}

async function grant(organizationId: string, userId: string, purpose: MailPurpose) {
  for (const operationType of MAIL_OPERATIONS[purpose]) {
    const { version } = await currentPolicy(h.db, organizationId);
    await changePolicy(h.db, {
      organizationId,
      actor: { kind: 'owner', userId },
      expectedVersion: version,
      command: {
        kind: 'grant',
        capability: {
          agentKey: MAIL_AGENT_KEYS[purpose],
          operationType,
          maxLevel: 'L0',
          allowedResources: [MAIL_RESOURCE],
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

let counter = 0;
/** Un candidato come lo scrive il worker (la lettura c'è già nel registro). */
async function candidate(organizationId: string, runId: string, fields: Partial<typeof schema.mailLeadCandidates.$inferInsert> = {}) {
  const messageId = `18f${(++counter).toString(16).padStart(13, '0')}`;
  const [row] = await h.db
    .insert(schema.mailLeadCandidates)
    .values({
      organizationId,
      runId,
      messageId,
      threadId: messageId,
      senderName: 'Mario Bianchi',
      senderAddress: 'mario@azienda-nuova.example',
      subject: 'Richiesta di preventivo',
      receivedAt: '2026-11-10T09:00:00.000Z',
      excerpt: 'Vorremmo un preventivo per un gestionale.',
      ...fields,
    })
    .returning();
  if (!row) throw new Error('inserimento fallito');
  return row;
}

/** Lettura nel registro dell'azienda indicata (come se l'avesse accodata il proprietario). */
async function runOf(organizationId: string, userId: string): Promise<string> {
  const [row] = await h.db
    .insert(schema.mailRuns)
    .values({ organizationId, purpose: 'leads', trigger: 'manual', requestedBy: userId, requestedAt: '2026-11-01T00:00:00Z' })
    .returning();
  // chiusa subito, così non risulta attiva
  await h.db
    .update(schema.mailRuns)
    .set({ status: 'failed', outcomeCode: 'INTERNAL', message: 'Prova', finishedAt: '2026-11-01T00:00:01Z' })
    .where(eq(schema.mailRuns.id, row!.id));
  return row!.id;
}

describe('sessione', () => {
  it('senza sessione ⇒ 401 su ogni indirizzo', async () => {
    const id = missingId();
    for (const [path, method] of [
      ['/mail/imports', 'POST'],
      ['/mail/imports', 'GET'],
      [`/mail/imports/${id}`, 'GET'],
      ['/mail/connection', 'GET'],
      ['/mail/candidates', 'GET'],
      [`/mail/candidates/${id}`, 'GET'],
      [`/mail/candidates/${id}/accept`, 'POST'],
      [`/mail/candidates/${id}/discard`, 'POST'],
    ] as const) {
      expect((await api(path, { method, session: null })).status, `${method} ${path}`).toBe(401);
    }
  });
});

describe('letture', () => {
  it('accoda le due letture (riga e lavoro con soli identificativi); ripetuta, restituisce quelle attive', async () => {
    const first = await call<MailEnqueueResponse>('/mail/imports', { method: 'POST' });
    expect(first.status).toBe(202);
    expect(first.body.runs.map((r) => [r.run.purpose, r.run.agentKey, r.run.status, r.alreadyActive])).toEqual([
      ['leads', 'cmo', 'queued', false],
      ['f24', 'cfo', 'queued', false],
    ]);
    const jobs = await h.db.execute<{ data: Record<string, unknown> }>(sql`select data from pgboss.job where name = ${MAIL_IMPORT_QUEUE} order by created_on`);
    expect(jobs.map((j) => j.data)).toEqual(first.body.runs.map((r) => ({ organizationId: h.organizationA, runId: r.run.id })));

    const again = await call<MailEnqueueResponse>('/mail/imports', { method: 'POST', body: { purposes: ['f24'] } });
    expect(again.body.runs).toEqual([{ run: first.body.runs[1]!.run, alreadyActive: true }]);
    for (const body of [{ purposes: [] }, { purposes: ['posta'] }, { purposes: ['f24', 'f24'] }, { altro: 1 }]) {
      expect((await api('/mail/imports', { method: 'POST', body })).status, JSON.stringify(body)).toBe(400);
    }

    const list = await call<ListResponse<MailRunResponse>>('/mail/imports?purpose=f24');
    expect(list.body.items.map((r) => r.id)).toEqual([first.body.runs[1]!.run.id]);
    const one = await call<MailRunResponse>(`/mail/imports/${first.body.runs[0]!.run.id}`);
    expect(one.body).toMatchObject({ purpose: 'leads', counts: { messagesRead: 0 }, warnings: [] });
    expect((await api('/mail/imports?purpose=posta')).status).toBe(400);
  });

  it('isolamento: le letture dell’altra azienda non compaiono e rispondono 404', async () => {
    const b = await call<MailEnqueueResponse>('/mail/imports', { method: 'POST', session: h.sessionB, body: { purposes: ['leads'] } });
    const runB = b.body.runs[0]!.run.id;
    expect((await call<ListResponse<MailRunResponse>>('/mail/imports?limit=100')).body.items.map((r) => r.id)).not.toContain(runB);
    for (const id of [runB, missingId(), '123']) expect((await api(`/mail/imports/${id}`)).status).toBe(404);
    expect((await api(`/mail/imports/${runB}`, { session: h.sessionB })).status).toBe(200);
  });

  it('collegamento: permessi per lettura dal Governor, configurazione dall’ultima lettura; mai credenziali', async () => {
    const before = await call<MailConnectionResponse>('/mail/connection', { session: h.sessionB });
    expect(before.body).toMatchObject({ resource: MAIL_RESOURCE, configured: 'unknown' });
    expect(before.body.reads.map((r) => [r.purpose, r.agentKey, r.permission.allowed])).toEqual([
      ['leads', 'cmo', false],
      ['f24', 'cfo', false],
    ]);
    expect(before.body.reads[1]!.permission.checks.map((c) => c.operationType)).toEqual(['mail.messages.list', 'mail.attachment.get']);

    await grant(h.organizationB, h.userB, 'leads');
    const leadsOnly = await call<MailConnectionResponse>('/mail/connection', { session: h.sessionB });
    expect(leadsOnly.body.reads.map((r) => r.permission.allowed)).toEqual([true, false]);
    expect(leadsOnly.body.reads[0]!.activeRun?.purpose).toBe('leads');

    // Il worker ha chiuso la lettura «non configurata»
    const runId = leadsOnly.body.reads[0]!.activeRun!.id;
    await h.db
      .update(schema.mailRuns)
      .set({ status: 'failed', outcomeCode: 'NOT_CONFIGURED', message: 'Posta non configurata.', finishedAt: NOW })
      .where(and(eq(schema.mailRuns.organizationId, h.organizationB), eq(schema.mailRuns.id, runId)));
    const after = await call<MailConnectionResponse>('/mail/connection', { session: h.sessionB });
    expect(after.body.configured).toBe('no');
    expect(after.body.reads[0]!.lastRun?.outcomeCode).toBe('NOT_CONFIGURED');
    // L'altra azienda non vede nulla di B
    expect((await call<MailConnectionResponse>('/mail/connection')).body.configured).toBe('unknown');
  });
});

describe('candidati', () => {
  it('elenco e dettaglio; accettato ⇒ lead con origine email nella stessa transazione; doppia accettazione ⇒ 409', async () => {
    const runId = await runOf(h.organizationA, h.userA);
    const row = await candidate(h.organizationA, runId);
    const pending = await call<ListResponse<MailCandidateResponse>>('/mail/candidates?status=pending');
    expect(pending.body.items.map((c) => c.id)).toContain(row.id);
    expect((await call<MailCandidateResponse>(`/mail/candidates/${row.id}`)).body).toMatchObject({
      status: 'pending',
      messageId: row.messageId,
      senderAddress: 'mario@azienda-nuova.example',
      receivedAt: '2026-11-10T09:00:00.000Z',
    });

    const accepted = await call<MailCandidateAcceptResponse>(`/mail/candidates/${row.id}/accept`, { method: 'POST' });
    expect(accepted.status).toBe(200);
    expect(accepted.body.candidate).toMatchObject({ status: 'accepted', decidedBy: h.userA, decidedAt: NOW, leadId: accepted.body.lead.id });
    expect(accepted.body.lead).toMatchObject({
      source: 'email',
      sourceRef: row.messageId,
      status: 'new',
      contactName: 'Mario Bianchi',
      email: 'mario@azienda-nuova.example',
      legalBasis: MAIL_DEFAULT_LEGAL_BASIS,
      receivedAt: '2026-11-10T09:00:00.000Z',
      message: 'Richiesta di preventivo\n\nVorremmo un preventivo per un gestionale.',
    });
    expect((await call<LeadResponse>(`/leads/${accepted.body.lead.id}`)).body.sourceRef).toBe(row.messageId);

    const twice = await call<ErrorResponse>(`/mail/candidates/${row.id}/accept`, { method: 'POST' });
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe('STATE_CONFLICT');
    expect((await call(`/mail/candidates/${row.id}/discard`, { method: 'POST' })).status).toBe(409);
    const leads = await h.db.select().from(schema.leads).where(and(eq(schema.leads.organizationId, h.organizationA), eq(schema.leads.sourceRef, row.messageId)));
    expect(leads).toHaveLength(1);
  });

  it('lead con lo stesso messaggio già presente ⇒ 409 sul riferimento, il candidato resta in attesa', async () => {
    const runId = await runOf(h.organizationA, h.userA);
    const row = await candidate(h.organizationA, runId);
    await call('/leads', { body: { source: 'email', sourceRef: row.messageId, legalBasis: 'Inserito a mano', contactName: 'X' } });
    const reply = await call<ErrorResponse>(`/mail/candidates/${row.id}/accept`, { method: 'POST', body: { contactName: 'Mario', companyName: 'Nuova Srl' } });
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'DUPLICATE', field: 'sourceRef' });
    expect((await call<MailCandidateResponse>(`/mail/candidates/${row.id}`)).body.status).toBe('pending');
  });

  it('accettazione con dati indicati dal proprietario; scarto con motivo; corpo non valido ⇒ 400', async () => {
    const runId = await runOf(h.organizationA, h.userA);
    const one = await candidate(h.organizationA, runId, { senderName: null, subject: null, excerpt: null });
    const accepted = await call<MailCandidateAcceptResponse>(`/mail/candidates/${one.id}/accept`, {
      method: 'POST',
      body: { contactName: 'Giulia Verdi', companyName: 'Verdi Srl', legalBasis: 'Richiesta di contatto' },
    });
    expect(accepted.body.lead).toMatchObject({ contactName: 'Giulia Verdi', companyName: 'Verdi Srl', legalBasis: 'Richiesta di contatto', message: null });

    const two = await candidate(h.organizationA, runId);
    expect((await api(`/mail/candidates/${two.id}/discard`, { method: 'POST', body: { reason: 'x'.repeat(501) } })).status).toBe(400);
    expect((await api(`/mail/candidates/${two.id}/accept`, { method: 'POST', body: { altro: 1 } })).status).toBe(400);
    const discarded = await call<MailCandidateResponse>(`/mail/candidates/${two.id}/discard`, { method: 'POST', body: { reason: 'Pubblicità' } });
    expect(discarded.body).toMatchObject({ status: 'discarded', discardedReason: 'Pubblicità', decidedBy: h.userA, leadId: null });
    expect((await call(`/mail/candidates/${two.id}/accept`, { method: 'POST' })).status).toBe(409);
    const three = await candidate(h.organizationA, runId);
    expect((await call<MailCandidateResponse>(`/mail/candidates/${three.id}/discard`, { method: 'POST' })).body.discardedReason).toBeNull();
    expect((await call<ListResponse<MailCandidateResponse>>('/mail/candidates?status=discarded&limit=100')).body.items.map((c) => c.id)).toEqual(
      expect.arrayContaining([two.id, three.id]),
    );
    expect((await api('/mail/candidates?status=nuovo')).status).toBe(400);
  });

  it('isolamento: i candidati dell’altra azienda non compaiono e rispondono 404 su ogni indirizzo', async () => {
    const runB = await runOf(h.organizationB, h.userB);
    const rowB = await candidate(h.organizationB, runB);
    expect((await call<ListResponse<MailCandidateResponse>>('/mail/candidates?limit=100')).body.items.map((c) => c.id)).not.toContain(rowB.id);
    for (const id of [rowB.id, missingId(), '123']) {
      expect((await api(`/mail/candidates/${id}`)).status).toBe(404);
      expect((await api(`/mail/candidates/${id}/accept`, { method: 'POST' })).status).toBe(404);
      expect((await api(`/mail/candidates/${id}/discard`, { method: 'POST' })).status).toBe(404);
    }
    const [still] = await h.db.select().from(schema.mailLeadCandidates).where(eq(schema.mailLeadCandidates.id, rowB.id));
    expect(still?.status).toBe('pending');
    expect((await api(`/mail/candidates/${rowB.id}`, { session: h.sessionB })).status).toBe(200);
  });
});

describe('segreti', () => {
  it('nessuna risposta contiene le credenziali o l’indirizzo della casella, anche se l’ambiente li avesse', () => {
    expect(replies.length).toBeGreaterThan(10);
    const text = replies.join('\n');
    for (const value of Object.values(FAKE)) expect(text).not.toContain(value);
  });
});
