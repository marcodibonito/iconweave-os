import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { evaluateGateEvidence, GATE_CROSS_DEPARTMENT_DAYS } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type Database, readGateFacts } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Coordinamento tra reparti (puntata 84) su PostgreSQL reale: i fatti dell'evidenza `CROSS_DEPARTMENT_COORDINATED` di
// G4 dalle catene commerciali (migrazione 0069). Catene, rapporti dei passi, versioni ed email d'offerta sono scritti
// direttamente con una connessione a parte con i trigger spenti (`session_replication_role = replica`, i CHECK restano
// attivi), SOLO su un database usa e getta: così si costruiscono catene in ogni stato, con date scelte e anche catene
// «pronte» a cui manca un requisito, che i guardiani impedirebbero. I giudizi del proprietario passano invece dalla
// connessione normale, con i loro guardiani. Finestra di 90 giorni sull'avvio, ultimo giudizio che vale, isolamento tra
// aziende, seguito dell'offerta (T14) solo informativo.

let testDb: TestDatabase;
let sql: postgres.Sql;
let raw: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;

interface Org {
  org: string;
  user: string;
  agents: Record<string, string>;
  client: string;
}
const A = { agents: {} } as Org;
const B = { agents: {} } as Org;

const NOW = new Date('2026-12-11T10:00:00.000Z');
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');
const STEPS = ['cmo.offer_draft', 'proposal_version', 'cto.offer_estimate', 'cfo.offer_review', 'ceo.offer_assessment'] as const;
const REPORT_STEPS = STEPS.filter((step) => step !== 'proposal_version');

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  raw = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const [current] = await raw`select current_database() as name`;
  if (!/^iconweave_test_[0-9a-f]{12}$/.test(current?.name as string)) throw new Error('Solo su un database usa e getta');
  await raw`set session_replication_role = replica`;
  const connection = createDatabase(testDb.url, { max: 2 });
  db = connection.db;
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(db, { organizationName: `Reparti ${name}`, email: `reparti-${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    for (const row of await sql`select key, id from agents where organization_id = ${target.org}`) target.agents[row.key as string] = row.id as string;
    const [client] = await sql`insert into clients (organization_id, kind, name, email) values (${target.org}, 'company', 'Rossi', 'amm@rossi.example') returning id`;
    target.client = client?.id as string;
  }
});

afterAll(async () => {
  await raw?.end();
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

beforeEach(async () => {
  // solo nel database usa e getta: ogni prova parte senza catene, rapporti, giudizi né email
  await raw`delete from agent_report_verdicts`;
  await raw`delete from commercial_chain_events`;
  await raw`delete from outbound_emails`;
  await raw`delete from external_action_ledger`;
  await raw`delete from approvals`;
  await raw`delete from agent_reports`;
  await raw`delete from commercial_chains`;
});

type StepState = 'completed' | 'checks_failed' | 'failed' | 'queued';

interface ChainOptions {
  status?: 'running' | 'ready_for_consent' | 'stopped' | 'cancelled';
  startedAt?: Date;
  /** Stato del rapporto di ogni passo; un passo assente non ha rapporto. Predefinito: tutti completati e superati. */
  steps?: Partial<Record<(typeof REPORT_STEPS)[number], StepState | 'absent'>>;
}

interface Chain {
  id: string;
  proposalId: string;
  reports: Record<string, string>;
}

/** Catena scritta direttamente: trattativa, versione in bozza, rapporti dei passi con i controlli. */
async function chain(t: Org, options: ChainOptions = {}): Promise<Chain> {
  const status = options.status ?? 'ready_for_consent';
  const startedAt = options.startedAt ?? ago(1);
  const finished = status === 'running' ? null : new Date(startedAt.getTime() + 600_000);
  const [opp] = await sql`insert into opportunities (organization_id, client_id, title, stage)
    values (${t.org}, ${t.client}, 'Trattativa', 'proposal') returning id`;
  const opportunityId = opp?.id as string;
  const [proposal] = await raw`insert into proposals ${raw({
    organization_id: t.org,
    opportunity_id: opportunityId,
    version: 1,
    amount: '1500.00',
    subject: 'Offerta',
    body: 'Testo',
  } as never)} returning id`;
  const proposalId = proposal?.id as string;
  const id = randomUUID();
  await raw`insert into commercial_chains ${raw({
    id,
    organization_id: t.org,
    opportunity_id: opportunityId,
    started_by: t.user,
    started_at: startedAt,
    cap_eur: '5.0000',
    max_cost_eur: '1.0000',
    planned_steps: [...STEPS],
    status,
    current_step: status === 'ready_for_consent' ? 'ceo.offer_assessment' : 'cmo.offer_draft',
    proposal_id: status === 'ready_for_consent' ? proposalId : null,
    stop_code: status === 'stopped' ? 'STEP_FAILED' : null,
    cancel_reason: status === 'cancelled' ? 'Prova' : null,
    cancelled_by: status === 'cancelled' ? t.user : null,
    finished_at: finished,
    updated_at: finished ?? startedAt,
  } as never)}`;
  const reports: Record<string, string> = {};
  for (const step of REPORT_STEPS) {
    const state = options.steps?.[step] ?? (status === 'ready_for_consent' ? 'completed' : 'absent');
    if (state === 'absent') continue;
    const reportId = randomUUID();
    const done = state === 'completed' || state === 'checks_failed';
    const terminal = done || state === 'failed';
    await raw`insert into agent_reports ${raw({
      id: reportId,
      organization_id: t.org,
      agent_id: t.agents[step.split('.')[0] as string] as string,
      task_key: step,
      status: done ? 'completed' : state === 'failed' ? 'failed' : 'queued',
      requested_by: t.user,
      requested_at: startedAt,
      started_at: terminal ? startedAt : null,
      finished_at: terminal ? (finished ?? startedAt) : null,
      outcome_code: state === 'failed' ? 'OUTPUT_INVALID' : null,
      input: terminal ? raw.json({ schemaVersion: 1 }) : null,
      input_hash: terminal ? hex() : null,
      output: done ? raw.json({ summary: 'Prova' }) : null,
      output_checks: done ? raw.json({ passed: state === 'completed', results: [] }) : null,
      model_entry_id: done ? randomUUID() : null,
      model_call_ids: done ? [randomUUID()] : [],
      region: done ? 'eu' : null,
      forced: done ? false : null,
      estimated_cost: done ? '0.0100' : null,
      currency: done ? 'EUR' : null,
      origin: 'manual',
      opportunity_id: opportunityId,
      commercial_chain_id: id,
    } as never)}`;
    reports[step] = reportId;
  }
  return { id, proposalId, reports };
}

/** Giudizio del proprietario su un rapporto (connessione normale: passa dai guardiani dei giudizi). */
const judge = (t: Org, reportId: string, version: number, verdict: 'accepted' | 'rework' | 'rejected') =>
  sql`insert into agent_report_verdicts ${sql({ organization_id: t.org, report_id: reportId, version, verdict, decided_by: t.user } as never)}`;

/** L'email d'offerta della versione, partita con il consenso (azione d'invio `COMPLETED`), o ancora in attesa. */
async function proposalEmail(t: Org, proposalId: string, ledgerStatus: 'COMPLETED' | 'UNKNOWN' | null) {
  const logical = `mail:send:${randomBytes(6).toString('hex')}`;
  const payloadHash = hex();
  const idempotency = hex();
  const payload = { mailbox: 'mail:casella-configurata', to: ['amm@rossi.example'], subject: 'Offerta', body: 'Testo' };
  const [approval] = await raw`insert into approvals ${raw({
    organization_id: t.org,
    logical_action_id: logical,
    idempotency_key: idempotency,
    operation_type: 'mail.message.send',
    provider: 'gmail',
    agent_id: t.agents.cmo as string,
    payload: raw.json(payload),
    payload_hash: payloadHash,
    risk_level: 'L2',
    policy_version: 1,
    max_cost_cents: 0,
    requested_at: ago(1),
    presented_at: ago(1),
    presentation: 'urgent',
  } as never)} returning id`;
  const approvalId = approval?.id as string;
  await raw`insert into outbound_emails ${raw({
    organization_id: t.org,
    origin: 'proposal',
    agent_key: 'cmo',
    counterparty_kind: 'client',
    client_id: t.client,
    recipient: 'amm@rossi.example',
    subject: 'Offerta',
    body: 'Testo',
    logical_action_id: logical,
    approval_id: approvalId,
    payload_hash: payloadHash,
    proposal_id: proposalId,
    proposal_content_hash: hex(),
    created_by: t.user,
  } as never)}`;
  if (ledgerStatus === null) return;
  await raw`insert into external_action_ledger ${raw({
    organization_id: t.org,
    logical_action_id: logical,
    idempotency_key: idempotency,
    operation_type: 'mail.message.send',
    provider: 'gmail',
    agent_id: t.agents.cmo as string,
    payload: raw.json(payload),
    payload_hash: payloadHash,
    risk_level: 'L2',
    policy_version: 1,
    approval_id: approvalId,
    status: ledgerStatus,
    attempt_count: 1,
    result: ledgerStatus === 'COMPLETED' ? raw.json({ gmailId: 'g1' }) : null,
  } as never)}`;
}

const facts = (t: Org, now = NOW) => readGateFacts(db, { organizationId: t.org, now });
const evidence = async (t: Org, now = NOW) => {
  const found = evaluateGateEvidence('G4', await facts(t, now)).find((item) => item.code === 'CROSS_DEPARTMENT_COORDINATED');
  if (!found) throw new Error('evidenza assente');
  return found;
};
const cross = async (t: Org, now = NOW) => {
  const all = await facts(t, now);
  return Object.fromEntries(Object.entries(all).filter(([key]) => key.startsWith('crossDepartment')));
};

describe('coordinamento tra reparti nei fatti dei gate', () => {
  it('nessuna catena ⇒ non valutabile; catene in corso, ferme o annullate ⇒ nessuna pronta', async () => {
    expect(await evidence(A)).toMatchObject({ outcome: 'not_assessable', reason: 'NO_CHAIN', counts: { days: GATE_CROSS_DEPARTMENT_DAYS, chains: 0 } });
    await chain(A, { status: 'running', steps: { 'cmo.offer_draft': 'queued' } });
    await chain(A, { status: 'stopped', steps: { 'cmo.offer_draft': 'checks_failed' } });
    await chain(A, { status: 'stopped', steps: { 'cmo.offer_draft': 'completed', 'cto.offer_estimate': 'failed' } });
    await chain(A, { status: 'cancelled', steps: { 'cmo.offer_draft': 'completed' } });
    expect(await cross(A)).toEqual({
      crossDepartmentChains: 4,
      crossDepartmentRunning: 1,
      crossDepartmentStopped: 3,
      crossDepartmentReady: 0,
      crossDepartmentReadyIncomplete: 0,
      crossDepartmentCeoNotJudged: 0,
      crossDepartmentCeoNotAccepted: 0,
      crossDepartmentCoordinated: 0,
      crossDepartmentCoordinatedSent: 0,
    });
    expect(await evidence(A)).toMatchObject({ outcome: 'not_met', reason: 'NO_READY_CHAIN' });
  });

  it('pronta senza giudizio, poi l’ultimo giudizio che vale: da rifare, accettato, di nuovo respinto', async () => {
    const ready = await chain(A);
    const ceo = ready.reports['ceo.offer_assessment'] as string;
    expect(await cross(A)).toMatchObject({ crossDepartmentReady: 1, crossDepartmentCeoNotJudged: 1, crossDepartmentCoordinated: 0 });
    expect(await evidence(A)).toMatchObject({ outcome: 'not_met', reason: 'CEO_ASSESSMENT_NOT_JUDGED' });
    // Un giudizio su un altro passo della catena non conta: vale solo quello sulla valutazione del CEO.
    await judge(A, ready.reports['cfo.offer_review'] as string, 1, 'accepted');
    expect(await evidence(A)).toMatchObject({ outcome: 'not_met', reason: 'CEO_ASSESSMENT_NOT_JUDGED' });
    await judge(A, ceo, 1, 'rework');
    expect(await cross(A)).toMatchObject({ crossDepartmentCeoNotJudged: 0, crossDepartmentCeoNotAccepted: 1 });
    expect(await evidence(A)).toMatchObject({ outcome: 'not_met', reason: 'CEO_ASSESSMENT_NOT_ACCEPTED' });
    await judge(A, ceo, 2, 'accepted');
    expect(await cross(A)).toMatchObject({ crossDepartmentCeoNotAccepted: 0, crossDepartmentCoordinated: 1 });
    expect(await evidence(A)).toMatchObject({ outcome: 'met', reason: null, counts: { chains: 1, chainsReady: 1, chainsCoordinated: 1 } });
    await judge(A, ceo, 3, 'rejected');
    expect(await evidence(A)).toMatchObject({ outcome: 'not_met', reason: 'CEO_ASSESSMENT_NOT_ACCEPTED' });
  });

  it('una pronta a cui manca un requisito non conta tra le pronte: è solo un conteggio d’integrità', async () => {
    const incomplete = [
      await chain(A, { steps: { 'cto.offer_estimate': 'absent' } }),
      await chain(A, { steps: { 'cfo.offer_review': 'checks_failed' } }),
      // Un solo reparto oltre al CEO: senza stima del CTO né parere del CFO.
      await chain(A, { steps: { 'cto.offer_estimate': 'absent', 'cfo.offer_review': 'absent' } }),
    ];
    for (const item of incomplete) await judge(A, item.reports['ceo.offer_assessment'] as string, 1, 'accepted');
    expect(await cross(A)).toMatchObject({ crossDepartmentChains: 3, crossDepartmentReady: 0, crossDepartmentReadyIncomplete: 3, crossDepartmentCoordinated: 0 });
    expect(await evidence(A)).toMatchObject({ outcome: 'not_met', reason: 'NO_READY_CHAIN' });
  });

  it('finestra di 90 giorni sull’avvio; un’altra azienda non compare mai', async () => {
    const old = await chain(A, { startedAt: ago(GATE_CROSS_DEPARTMENT_DAYS + 1) });
    await judge(A, old.reports['ceo.offer_assessment'] as string, 1, 'accepted');
    expect(await evidence(A)).toMatchObject({ outcome: 'not_assessable', reason: 'NO_CHAIN' });
    // Al confine: avviata esattamente 90 giorni fa conta ancora.
    const edge = await chain(A, { startedAt: ago(GATE_CROSS_DEPARTMENT_DAYS) });
    await judge(A, edge.reports['ceo.offer_assessment'] as string, 1, 'accepted');
    expect(await cross(A)).toMatchObject({ crossDepartmentChains: 1, crossDepartmentCoordinated: 1 });
    // Un'ora dopo, la stessa catena è fuori.
    expect(await evidence(A, new Date(NOW.getTime() + 3_600_000))).toMatchObject({ outcome: 'not_assessable', reason: 'NO_CHAIN' });

    const other = await chain(B);
    await judge(B, other.reports['ceo.offer_assessment'] as string, 1, 'accepted');
    await chain(B, { status: 'running', steps: { 'cmo.offer_draft': 'queued' } });
    expect(await cross(A)).toMatchObject({ crossDepartmentChains: 1, crossDepartmentRunning: 0, crossDepartmentCoordinated: 1 });
    expect(await cross(B)).toMatchObject({ crossDepartmentChains: 2, crossDepartmentRunning: 1, crossDepartmentCoordinated: 1 });
  });

  it('seguito T14: offerta della versione partita con il consenso, solo informativo e solo per le coordinate', async () => {
    const sent = await chain(A);
    await judge(A, sent.reports['ceo.offer_assessment'] as string, 1, 'accepted');
    await proposalEmail(A, sent.proposalId, 'COMPLETED');
    const uncertain = await chain(A);
    await judge(A, uncertain.reports['ceo.offer_assessment'] as string, 1, 'accepted');
    await proposalEmail(A, uncertain.proposalId, 'UNKNOWN');
    const waiting = await chain(A);
    await judge(A, waiting.reports['ceo.offer_assessment'] as string, 1, 'accepted');
    await proposalEmail(A, waiting.proposalId, null);
    // Partita ma con la valutazione da rifare: non è coordinata, quindi non conta nel seguito.
    const notAccepted = await chain(A);
    await judge(A, notAccepted.reports['ceo.offer_assessment'] as string, 1, 'rework');
    await proposalEmail(A, notAccepted.proposalId, 'COMPLETED');
    expect(await cross(A)).toMatchObject({
      crossDepartmentReady: 4,
      crossDepartmentCoordinated: 3,
      crossDepartmentCeoNotAccepted: 1,
      crossDepartmentCoordinatedSent: 1,
    });
    expect(await evidence(A)).toMatchObject({ outcome: 'met', counts: { chainsCoordinated: 3, coordinatedSent: 1 } });
  });
});
