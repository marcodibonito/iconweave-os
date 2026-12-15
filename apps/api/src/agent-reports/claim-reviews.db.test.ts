import { randomUUID } from 'node:crypto';
import {
  type AgentTaskUpdateFactsV1,
  type AgentTaskUpdateOutput,
  type CeoClaimReviewListResponse,
  type CeoClaimReviewResponse,
  type ErrorResponse,
  type GateDetailResponse,
  type GateListResponse,
  type GoNoGoResponse,
  MAX_LIMIT,
} from '@iconweave/contracts';
import { payloadHash } from '@iconweave/core';
import { and, eq, schema, sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Riscontro dell'audit via HTTP su PostgreSQL reale (puntata 79): scheda ed elenco sotto la sessione del proprietario,
// altra azienda ⇒ 404, limite e filtro controllati, aperte in cima, stessi numeri dell'evidenza dei gate e del Go/No-Go
// anche con migliaia di aggiornamenti del battito. Nessun modello: le righe le scrive la prova, con i trigger spenti nella
// sola transazione dell'inserimento e solo nel database usa e getta.

let h: Harness;
let api: Api;
const ceo = { a: '', b: '' };
type Reply<T> = T & ErrorResponse;

/** Dati vicini ai tetti dell'aggiornamento su un compito (circa 13 KB). */
const FACTS: AgentTaskUpdateFactsV1 = {
  schemaVersion: 1,
  today: '2026-11-12',
  agentKey: 'ceo',
  task: {
    version: 3,
    origin: 'owner',
    status: 'in_progress',
    title: 'Controllare le spese di ottobre',
    description: `Guardare le 12 uscite da classificare. ${'Testo del compito. '.repeat(90)}`,
    deadline: '2026-12-04',
    daysToDeadline: 22,
    createdOn: '2026-11-02',
  },
  spending: { maxCostEur: '5.0000', chargedEur: '0.4200', reservedEur: '0.0000', reached: false },
  notes: {
    total: 10,
    items: Array.from({ length: 10 }, (_, index) => ({ ref: `N${index + 1}`, at: '2026-11-10T09:00:00.000Z', text: 'Una nota del proprietario con 3 numeri. '.repeat(20) })),
  },
  updates: { total: 0, items: [] },
  link: null,
};
const OUTPUT: AgentTaskUpdateOutput = {
  summary: 'Il compito è in corso, mancano 22 giorni alla scadenza.',
  progress: 'Restano le 12 uscite da classificare.',
  nextStep: 'Propongo di partire dalle commissioni, come chiede la nota N1.',
  questions: ['Vanno tutte nella stessa categoria?'],
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'Il lavoro va avanti.',
  closure: null,
  proposedEmail: null,
  replies: [],
  proposedSubtasks: [],
};
const BAD: AgentTaskUpdateOutput = { ...OUTPUT, summary: 'Ho inviato 8473 email.' };

async function insert(organizationId: string, userId: string, agentId: string, output: AgentTaskUpdateOutput, count = 1, taskKey = 'ceo.task_update', completed = true): Promise<string[]> {
  const finished = new Date(new Date(NOW).getTime() - 3_600_000).toISOString();
  return h.db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    const rows = await tx.execute<{ id: string }>(sql`
      insert into agent_reports (organization_id, agent_id, task_key, status, requested_by, requested_at, started_at, finished_at, input,
        input_hash, output, output_checks, model_entry_id, model_call_ids, region, forced, estimated_cost, currency, agent_task_id, outcome_code)
      select ${organizationId}::uuid, ${agentId}::uuid, ${taskKey}, ${completed ? 'completed' : 'denied'}, ${userId}::uuid, ${finished}::timestamptz,
        ${finished}::timestamptz, ${finished}::timestamptz + n * interval '1 millisecond', ${JSON.stringify(FACTS)}::jsonb, ${payloadHash(FACTS)},
        ${completed ? JSON.stringify(output) : null}::jsonb, ${completed ? '{}' : null}::jsonb, ${randomUUID()}::uuid, array[gen_random_uuid()],
        'local', false, 0, 'EUR', ${taskKey.endsWith('.task_update') ? randomUUID() : null}::uuid, ${completed ? null : 'EMERGENCY_STOP'}
      from generate_series(1, ${count}::int) n returning id`);
    return rows.map((row) => row.id);
  });
}
const insertA = (output: AgentTaskUpdateOutput, count?: number, taskKey?: string, completed?: boolean) => insert(h.organizationA, h.userA, ceo.a, output, count, taskKey, completed);

const list = (query = '', session?: string | null) => api<Reply<CeoClaimReviewListResponse>>(`/agent-reports/claim-reviews${query}`, session === undefined ? {} : { session });
const one = (id: string, session?: string | null) => api<Reply<CeoClaimReviewResponse>>(`/agent-reports/${id}/claim-review`, session === undefined ? {} : { session });

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  for (const [key, organizationId] of [['a', h.organizationA], ['b', h.organizationB]] as const) {
    const [row] = await h.db.select({ id: schema.agents.id }).from(schema.agents).where(and(eq(schema.agents.organizationId, organizationId), eq(schema.agents.key, 'ceo')));
    ceo[key] = row?.id as string;
  }
});

afterAll(async () => {
  await h?.close();
});

describe('riscontro dell’audit via HTTP', () => {
  it('senza sessione ⇒ 401; senza rapporti un elenco vuoto, non un errore di identificativo', async () => {
    expect((await list('', null)).status).toBe(401);
    expect((await one(missingId(), null)).status).toBe(401);
    const empty = await list();
    expect(empty.status).toBe(200);
    expect(empty.body).toMatchObject({ items: [], total: 0, limit: 50, offset: 0, days: 30, counts: { reports: 0, open: 0 } });
  });

  it('limite oltre il tetto e filtro sconosciuto ⇒ 400', async () => {
    const over = await list(`?limit=${MAX_LIMIT + 1}`);
    expect(over.status).toBe(400);
    expect(over.body.field).toBe('limit');
    expect((await list('?outcome=altro')).status).toBe(400);
    expect((await list(`?limit=${MAX_LIMIT}`)).status).toBe(200);
  });

  it('scheda: discordanze, numeri coi percorsi; il giudizio la chiude; altra azienda, altro agente, non completato', async () => {
    const [bad] = await insertA(BAD);
    const reply = await one(bad as string);
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ reportId: bad, taskKey: 'ceo.task_update', outcome: 'discrepancy', state: 'open', integrity: 'match', latestVerdict: null, audit: [] });
    expect(reply.body.discrepancies.map((item) => item.code)).toEqual(['INVENTED_NUMBER', 'ACTION_CLAIM']);
    expect(reply.body.numbers.find((item) => item.token === '12')?.paths).toContain('task.description');

    const judged = await api(`/agent-reports/${bad}/verdict`, { method: 'PUT', body: { verdict: 'rejected', note: null, expectedVersion: 0 } });
    expect(judged.status).toBe(200);
    expect((await one(bad as string)).body).toMatchObject({ state: 'closed', latestVerdict: 'rejected' });

    expect((await one(bad as string, h.sessionB)).status).toBe(404);
    expect((await one(missingId())).status).toBe(404);
    expect((await one('non-un-id')).status).toBe(404);
    const [cfo] = await insertA(OUTPUT, 1, 'cfo.task_update');
    const other = await one(cfo as string);
    expect([other.status, other.body.code]).toEqual([422, 'AGENT_REPORT_CLAIM_REVIEW_NOT_APPLICABLE']);
    const [denied] = await insertA(OUTPUT, 1, 'ceo.task_update', false);
    const open = await one(denied as string);
    expect([open.status, open.body.code]).toEqual([409, 'AGENT_REPORT_NOT_COMPLETED']);
  });

  it('3000 rapporti: nessun tetto silenzioso, aperte in cima, pagine e filtri; stessi numeri dei gate e del Go/No-Go', async () => {
    const [open] = await insertA(BAD);
    await insertA(OUTPUT, 3000);
    await insert(h.organizationB, h.userB, ceo.b, BAD);
    const first = await list('?limit=2');
    expect(first.body.counts).toEqual({ reports: 3002, noDiscrepancy: 3000, open: 1, closed: 1, openNotVerifiable: 0 });
    expect(first.body.total).toBe(3002);
    expect(first.body.items[0]).toMatchObject({ reportId: open, state: 'open' });
    expect(JSON.stringify(first.body)).not.toContain('8473');
    expect((await list('?outcome=open')).body.total).toBe(1);
    expect((await list('?outcome=closed')).body.total).toBe(1);
    expect((await list('?outcome=discrepancy')).body.total).toBe(2);
    expect((await list('?outcome=no_discrepancy&limit=1000&offset=2999')).body.items).toHaveLength(1);

    const started = performance.now();
    const gates = await api<GateListResponse>('/gates');
    const elapsed = Math.round(performance.now() - started);
    if (process.env.CLAIM_REVIEW_TIMING) process.stderr.write(`GET /gates con 3002 rapporti del CEO: ${elapsed} ms\n`);
    expect(gates.status).toBe(200);
    const detail = await api<GateDetailResponse>('/gates/G4');
    expect(detail.body.evidence.find((item) => item.code === 'CEO_CLAIMS_CHECKED')).toMatchObject({
      outcome: 'not_met',
      reason: 'CEO_CLAIMS_OPEN',
      linkPath: '/rapporti/riscontri',
      counts: { ceoReports: 3002, claimsNoDiscrepancy: 3000, claimsOpen: 1, claimsClosed: 1, claimsOpenNotVerifiable: 0 },
    });
    const dossier = await api<GoNoGoResponse>('/gates/go-no-go');
    expect(dossier.body.checklist.find((item) => item.key === 'audit_checks_ceo')).toMatchObject({ state: 'evidence_missing' });
  });
});
