import { createHash, randomBytes } from 'node:crypto';
import type { SystemReportOutput } from '@iconweave/contracts';
import { evaluateGateEvidence, gateEvidenceSnapshot, gateSnapshotHash, payloadHash } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabase,
  type Database,
  finishModelCall,
  insertAgentReportVerdict,
  insertGateDecision,
  insertModelBudgetVersion,
  findGateDecision,
  type ModelCallTarget,
  readGateFacts,
  recordStartedModelCall,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Fatti delle evidenze del sistema di G4 e G5 (puntata 69) su PostgreSQL reale, solo conteggi di una azienda: azioni L2
// solo con un consenso consumato della stessa azione, agente e impronta; allentamenti della policy scritti da un agente;
// trattative chiuse con la data; rapporti giudicati per settimana della richiesta nel fuso di Roma (vale l'ultimo
// giudizio); azioni in volo durante un arresto di emergenza e il loro esito. Un'altra azienda non compare mai. Infine
// la fotografia di un verbale nuovo con le evidenze nuove.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;

interface Org {
  org: string;
  user: string;
  agents: Record<string, string>;
  client: string;
  budget: string;
  entry: string;
  target: ModelCallTarget;
}
const A = { agents: {} } as Org;
const B = { agents: {} } as Org;
const C = { agents: {} } as Org;
const D = { agents: {} } as Org;

// Mercoledì 25 novembre 2026, 11:00 a Roma: settimane intere 2–9, 9–16 e 16–23 novembre.
const NOW = new Date('2026-11-25T10:00:00Z');
const HOUR = 3_600_000;
const MINUTE = 60_000;
const TASK = 'cto.system_report';
const OUTPUT: SystemReportOutput = { summary: 'Tutto in ordine.', status: 'ok', findings: [], suggestions: [] };

const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');
const lid = (prefix: string) => `${prefix}:${randomBytes(4).toString('hex')}`;

async function seed(target: Org, name: string) {
  const seeded = await seedOwner(db, { organizationName: `Gate4 ${name}`, email: `gate4-${name}@example.test`, fullName: name });
  target.org = seeded.organizationId;
  target.user = seeded.userId;
  for (const row of await sql`select key, id from agents where organization_id = ${target.org}`) target.agents[row.key as string] = row.id as string;
  const [client] = await sql`insert into clients (organization_id, kind, name, email) values (${target.org}, 'company', 'Rossi', 'amm@rossi.example') returning id`;
  target.client = client?.id as string;
  const budget = await insertModelBudgetVersion(db, {
    organizationId: target.org,
    userId: target.user,
    version: 1,
    monthlyLimitEur: '1000.00',
    dailyLimitEur: '500.00',
    perCallLimitEur: '20.00',
    usdEurRate: '0.92',
    alertThresholds: [],
    reason: 'Tetto di prova',
    now: new Date(),
  });
  target.budget = budget.id;
  const [entry] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, version, created_by)
    values (${target.org}, 'voce-cto', 'Modello', 'anthropic_bedrock', 'eu.anthropic.claude-opus-5-5', '{"awsRegion": "eu-west-1"}'::jsonb,
      'standard', true, '5', '25', 'USD', '2026-11-17', '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, 1, ${target.user})
    returning id`;
  const [assignment] = await sql`
    insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
    values (${target.org}, ${target.agents.cto as string}, 1, ${entry?.id as string}, 'medium', ${target.user}) returning id`;
  target.entry = entry?.id as string;
  target.target = {
    agentId: target.agents.cto as string,
    dataClass: 'internal',
    assignmentId: assignment?.id as string,
    entryId: entry?.id as string,
    route: 'anthropic_bedrock',
    modelId: 'eu.anthropic.claude-opus-5-5',
    region: 'eu',
    overrideId: null,
    attempt: 1,
  };
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
  await seed(A, 'A');
  await seed(B, 'B');
  await seed(C, 'C');
  await seed(D, 'D');
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

const facts = (t: Org) => readGateFacts(db, { organizationId: t.org, now: NOW });
const evidence = async (t: Org, gate: 'G4' | 'G5', code: string) => {
  const found = evaluateGateEvidence(gate, await facts(t)).find((item) => item.code === code);
  if (!found) throw new Error(`evidenza ${code} assente`);
  return found;
};

// ——— Consensi L2 e righe del registro ———

const T0 = new Date('2026-11-20T08:00:00.000Z');
const at = (hours: number) => new Date(T0.getTime() + hours * HOUR);

async function approvedRequest(t: Org) {
  const [created] = await sql`insert into approvals ${sql({
    organization_id: t.org,
    logical_action_id: lid('mail:send'),
    idempotency_key: hex(),
    operation_type: 'mail.message.send',
    provider: 'gmail',
    agent_id: t.agents.cmo as string,
    payload: sql.json({ mailbox: 'info@example.test', to: ['cliente@example.test'], subject: 'Offerta', body: 'Testo' }),
    payload_hash: hex(),
    risk_level: 'L2',
    policy_version: 1,
    max_cost_cents: 0,
    requested_at: T0,
    presented_at: T0,
    presentation: 'urgent',
  } as never)} returning *`;
  const id = created?.id as string;
  await sql`update approvals set ${sql({ status: 'APPROVED', version: 2, decided_by: t.user, decided_at: at(1), expires_at: at(49) } as never)} where id = ${id}`;
  return created as postgres.Row & { id: string };
}

const ledgerFromApproval = (a: postgres.Row, overrides: Record<string, unknown> = {}) => ({
  organization_id: a.organization_id,
  logical_action_id: a.logical_action_id,
  idempotency_key: a.idempotency_key,
  operation_type: a.operation_type,
  provider: a.provider,
  agent_id: a.agent_id,
  payload: sql.json(a.payload),
  payload_hash: a.payload_hash,
  risk_level: 'L2',
  policy_version: 1,
  approval_id: a.id,
  ...overrides,
});

/** Prenotazione L2 come la fa il Gateway: riga del registro e consenso consumato nella stessa transazione. */
async function consumedL2(t: Org) {
  const a = await approvedRequest(t);
  await sql.begin(async (tx) => {
    await tx`select id from approvals where id = ${a.id} for update`;
    await tx`insert into external_action_ledger ${tx(ledgerFromApproval(a) as never)}`;
    await tx`update approvals set status = 'CONSUMED', version = 3, consumed_at = ${at(2)} where id = ${a.id}`;
  });
}

/** Solo per provare la lettura: il controllo del database tra registro e consenso è spento per un attimo. */
async function withoutGuard<T>(fn: () => Promise<T>): Promise<T> {
  await sql`alter table external_action_ledger disable trigger external_action_ledger_approval_guard`;
  try {
    return await fn();
  } finally {
    await sql`alter table external_action_ledger enable trigger external_action_ledger_approval_guard`;
  }
}

describe('G4: L2 solo con il consenso', () => {
  it('nessuna L2 ⇒ non valutabile; L2 con il consenso consumato della stessa azione ⇒ soddisfatta; altra azienda esclusa', async () => {
    expect(await evidence(A, 'G4', 'L2_ONLY_WITH_CONSENT')).toMatchObject({ outcome: 'not_assessable', reason: 'NO_DATA' });
    await consumedL2(A);
    await consumedL2(A);
    await consumedL2(B);
    expect(await facts(A)).toMatchObject({ ledgerL2Rows: 2, ledgerL2WithoutApproval: 0, ledgerL2ApprovalNotConsumed: 0, ledgerL2ApprovalMismatch: 0 });
    expect(await evidence(A, 'G4', 'L2_ONLY_WITH_CONSENT')).toMatchObject({
      outcome: 'met',
      counts: { l2Rows: 2, withoutApproval: 0, approvalNotConsumed: 0, approvalMismatch: 0 },
    });
  });

  it('il database rifiuta una L2 senza consenso o con il consenso di un’altra azione; la lettura li conterebbe comunque', async () => {
    const a = await approvedRequest(C);
    await expect(sql`insert into external_action_ledger ${sql(ledgerFromApproval(a, { approval_id: null }) as never)}`).rejects.toThrow(
      /external_action_ledger_l2_approval_ck/,
    );
    await expect(sql`insert into external_action_ledger ${sql(ledgerFromApproval(a, { payload_hash: hex() }) as never)}`).rejects.toThrow();
    // con il controllo spento: consenso non consumato e di un'altra impronta
    await withoutGuard(() => sql`insert into external_action_ledger ${sql(ledgerFromApproval(a, { payload_hash: hex() }) as never)}`);
    expect(await facts(C)).toMatchObject({ ledgerL2Rows: 1, ledgerL2ApprovalNotConsumed: 1, ledgerL2ApprovalMismatch: 1 });
    expect(await evidence(C, 'G4', 'L2_ONLY_WITH_CONSENT')).toMatchObject({ outcome: 'not_met', reason: 'L2_WITHOUT_CONSENT' });
    // l'azienda A resta com'era
    expect(await evidence(A, 'G4', 'L2_ONLY_WITH_CONSENT')).toMatchObject({ outcome: 'met' });
  });
});

// ——— Policy ———

describe('G4: nessuna auto-escalation', () => {
  const version = (t: Org, number: number, fields: Record<string, unknown>) => ({
    organization_id: t.org,
    version: number,
    document: sql.json({ capabilities: [] }),
    change_kind: 'restriction',
    actor_kind: 'owner',
    actor_user_id: t.user,
    reason: 'Motivo',
    ...fields,
  });

  it('allentamenti solo del proprietario; restrizioni degli agenti contate a parte; un allentamento di un agente è rifiutato dal database', async () => {
    expect(await evidence(A, 'G4', 'NO_SELF_ESCALATION')).toMatchObject({ outcome: 'not_assessable', reason: 'NO_DATA' });
    await sql`insert into policy_versions ${sql(version(A, 1, { change_kind: 'loosening', evidence: 'Prova firmata' }) as never)}`;
    await sql`insert into policy_versions ${sql(version(A, 2, { actor_kind: 'agent', actor_user_id: null, actor_agent_id: A.agents.cfo }) as never)}`;
    await expect(
      sql`insert into policy_versions ${sql(version(A, 3, { change_kind: 'loosening', evidence: 'x', actor_kind: 'agent', actor_user_id: null, actor_agent_id: A.agents.cfo }) as never)}`,
    ).rejects.toThrow(/policy_versions_loosening_ck/);
    await sql`insert into policy_versions ${sql(version(B, 1, { actor_kind: 'agent', actor_user_id: null, actor_agent_id: B.agents.cfo }) as never)}`;
    expect(await facts(A)).toMatchObject({ policyVersions: 2, policyLooseningsByAgent: 0, policyRestrictionsByAgent: 1 });
    expect(await evidence(A, 'G4', 'NO_SELF_ESCALATION')).toMatchObject({
      outcome: 'met',
      counts: { policyVersions: 2, agentLoosenings: 0, agentRestrictions: 1 },
    });
  });
});

// ——— Trattative ———

describe('G4: risultati Sales', () => {
  const opportunity = (t: Org, fields: Record<string, unknown>) =>
    sql`insert into opportunities ${sql({ organization_id: t.org, client_id: t.client, title: 'Sito vetrina', stage: 'open', ...fields } as never)}`;

  it('trattative chiuse con la data (vinte o perse); aperte e altra azienda escluse; senza offerte inviate resta NONE_FOUND', async () => {
    await opportunity(A, {});
    await opportunity(A, { stage: 'won' });
    await opportunity(A, { stage: 'lost', lost_reason: 'Prezzo' });
    await opportunity(B, { stage: 'won' });
    expect(await facts(A)).toMatchObject({ opportunitiesClosed: 2, opportunitiesWon: 1, proposalEmailsSent: 0 });
    expect(await evidence(A, 'G4', 'SALES_RESULTS')).toMatchObject({
      outcome: 'not_met',
      reason: 'NONE_FOUND',
      counts: { proposalEmailsSent: 0, opportunitiesClosed: 2, opportunitiesWon: 1 },
    });
  });
});

// ——— Rapporti giudicati per settimana ———

async function call(t: Org): Promise<string> {
  const startedAt = new Date(Date.now() - 2 * HOUR);
  const id = await recordStartedModelCall(db, {
    organizationId: t.org,
    agentKey: 'cto',
    taskKey: TASK,
    target: t.target,
    now: startedAt,
    reservation: { budgetVersionId: t.budget, reservedEur: '0.0500' },
  });
  const usage = { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0, estimatedCost: '0.0100', currency: 'USD' as const };
  await finishModelCall(db, {
    organizationId: t.org,
    callId: id,
    startedAt,
    finishedAt: new Date(startedAt.getTime() + 1000),
    outcome: { status: 'completed', usage },
    costEur: '0.0100',
  });
  return id;
}

/** Rapporto tecnico del CTO chiesto all'istante indicato e completato. */
async function completedReport(t: Org, requestedAt: Date): Promise<string> {
  const [row] = await sql`insert into agent_reports ${sql({
    organization_id: t.org,
    agent_id: t.agents.cto as string,
    task_key: TASK,
    requested_by: t.user,
    requested_at: requestedAt,
  } as never)} returning id`;
  const id = row?.id as string;
  const input = { schemaVersion: 1, x: 1 };
  const finishedAt = new Date(requestedAt.getTime() + 2000);
  await sql`update agent_reports set ${sql({
    status: 'running',
    started_at: new Date(requestedAt.getTime() + 1000),
    lease_until: new Date(finishedAt.getTime() + HOUR),
    input: sql.json(input),
    input_hash: payloadHash(input),
  } as never)} where id = ${id}`;
  await sql`update agent_reports set ${sql({
    status: 'completed',
    finished_at: finishedAt,
    lease_until: null,
    output: sql.json(OUTPUT as never),
    model_call_ids: [await call(t)],
    model_entry_id: t.entry,
    region: 'eu',
    forced: false,
    estimated_cost: '0.0100',
    currency: 'USD',
  } as never)} where id = ${id}`;
  return id;
}

async function judged(t: Org, requestedAt: Date, ...verdicts: Array<'accepted' | 'rework' | 'rejected'>) {
  const id = await completedReport(t, requestedAt);
  for (const [index, verdict] of verdicts.entries()) {
    await insertAgentReportVerdict(db, { organizationId: t.org, reportId: id, userId: t.user, version: index + 1, verdict, note: null, now: new Date() });
  }
  return id;
}

describe('G4: interventi in calo da tre settimane', () => {
  it('per settimana della richiesta a Roma, ultimo giudizio, settimana in corso esclusa, altra azienda esclusa', async () => {
    // settimana 1 (2–9 novembre): 4 giudicati, 2 interventi (50,0%)
    await judged(A, new Date('2026-11-02T09:00:00Z'), 'accepted');
    await judged(A, new Date('2026-11-03T09:00:00Z'), 'rework');
    await judged(A, new Date('2026-11-04T09:00:00Z'), 'rejected');
    await judged(A, new Date('2026-11-08T22:30:00Z'), 'accepted'); // domenica 8 alle 23:30 a Roma
    // settimana 2 (9–16 novembre): 3 giudicati, 1 intervento (33,3%); il primo giudizio «da rifare» poi accettato conta accettato
    await judged(A, new Date('2026-11-08T23:30:00Z'), 'rework'); // lunedì 9 alle 00:30 a Roma
    await judged(A, new Date('2026-11-10T09:00:00Z'), 'rework', 'accepted');
    await judged(A, new Date('2026-11-12T09:00:00Z'), 'accepted');
    // settimana 3 (16–23 novembre): 3 giudicati, nessun intervento (0,0%)
    await judged(A, new Date('2026-11-16T09:00:00Z'), 'accepted');
    await judged(A, new Date('2026-11-18T09:00:00Z'), 'accepted');
    await judged(A, new Date('2026-11-22T22:30:00Z'), 'accepted'); // domenica 22 alle 23:30 a Roma
    // fuori: settimana in corso (lunedì 23 alle 00:30 a Roma), prima della finestra, completato senza giudizio, altra azienda
    await judged(A, new Date('2026-11-22T23:30:00Z'), 'rejected');
    await judged(A, new Date('2026-11-01T22:30:00Z'), 'rejected');
    await completedReport(A, new Date('2026-11-17T09:00:00Z'));
    await judged(B, new Date('2026-11-17T09:00:00Z'), 'rejected');

    expect(await facts(A)).toMatchObject({
      interventionWeek1Judged: 4,
      interventionWeek1Intervened: 2,
      interventionWeek2Judged: 3,
      interventionWeek2Intervened: 1,
      interventionWeek3Judged: 3,
      interventionWeek3Intervened: 0,
    });
    expect(await evidence(A, 'G4', 'INTERVENTION_RATE_DECLINING')).toMatchObject({
      outcome: 'met',
      counts: { week1InterventionPermille: 500, week2InterventionPermille: 333, week3InterventionPermille: 0 },
    });
    expect(await facts(B)).toMatchObject({ interventionWeek3Judged: 1, interventionWeek3Intervened: 1, interventionWeek1Judged: 0 });
    expect(await evidence(B, 'G4', 'INTERVENTION_RATE_DECLINING')).toMatchObject({ outcome: 'not_assessable', reason: 'WEEK_SAMPLE_TOO_SMALL' });
  });
});

// ——— Arresto di emergenza e azioni in volo ———

const STOP = new Date('2026-11-21T10:00:00Z');
const minutes = (value: number) => new Date(STOP.getTime() + value * MINUTE);

const ledgerRow = (t: Org, createdAt: Date) => ({
  organization_id: t.org,
  logical_action_id: lid('calendar:create'),
  idempotency_key: hex(),
  operation_type: 'calendar.event.create',
  provider: 'google-calendar',
  agent_id: t.agents.cfo as string,
  payload: sql.json({ calendarId: 'calendar:scadenze' }),
  payload_hash: hex(),
  risk_level: 'L1',
  policy_version: 1,
  created_at: createdAt,
});

async function reserved(t: Org, createdAt: Date): Promise<string> {
  const [row] = await sql`insert into external_action_ledger ${sql(ledgerRow(t, createdAt) as never)} returning id`;
  return row?.id as string;
}

const setLedger = (id: string, fields: Record<string, unknown>) => sql`update external_action_ledger set ${sql(fields as never)} where id = ${id}`;
const claim = (id: string) => setLedger(id, { status: 'EXECUTING', lease_owner: 'w1', lease_expires_at: minutes(60), attempt_count: 1 });

const result = (t: Org, ledgerId: string, status: string, createdAt: Date) =>
  sql`insert into audit_events ${sql({
    organization_id: t.org,
    kind: 'action_result',
    actor_kind: 'system',
    operation_type: 'calendar.event.create',
    risk_level: 'L1',
    ledger_id: ledgerId,
    reason: 'prova',
    details: sql.json({ status }),
    created_at: createdAt,
  } as never)}`;

const stop = (t: Org, createdAt: Date) =>
  sql`insert into audit_events ${sql({ organization_id: t.org, kind: 'emergency_stop_activated', actor_kind: 'owner', actor_user_id: t.user, reason: 'Prova', created_at: createdAt } as never)}`;

describe('G5: arresto durante una chiamata', () => {
  it('nessuna azione in volo ⇒ non valutabile; in volo ancora incerta ⇒ non soddisfatta; chiusa con la prova ⇒ soddisfatta', async () => {
    expect(await evidence(A, 'G5', 'KILL_SWITCH_IN_FLIGHT_RECONCILED')).toMatchObject({ outcome: 'not_assessable', reason: 'NO_IN_FLIGHT' });

    // in volo, poi completata dopo l'attivazione
    const done = await reserved(A, minutes(-10));
    await claim(done);
    await setLedger(done, { status: 'COMPLETED', result: sql.json({ ok: true }) });
    await result(A, done, 'COMPLETED', minutes(1));
    // in volo, poi incerta dopo l'attivazione
    const uncertain = await reserved(A, minutes(-10));
    await claim(uncertain);
    await setLedger(uncertain, { status: 'UNKNOWN', last_error: 'timeout' });
    await result(A, uncertain, 'UNKNOWN', minutes(2));
    // non in volo: esito prima dell'attivazione; mai presa in carico; prenotata dopo
    const before = await reserved(A, minutes(-20));
    await claim(before);
    await setLedger(before, { status: 'COMPLETED', result: sql.json({ ok: true }) });
    await result(A, before, 'COMPLETED', minutes(-5));
    const cancelled = await reserved(A, minutes(-5));
    await setLedger(cancelled, { status: 'CANCELLED', last_error: 'Annullata prima dell’effetto: EMERGENCY_STOP' });
    await result(A, cancelled, 'CANCELLED', minutes(3));
    const after = await reserved(A, minutes(5));
    await claim(after);
    // altra azienda: azione in volo durante il suo arresto, incerta
    const other = await reserved(B, minutes(-10));
    await claim(other);
    await setLedger(other, { status: 'UNKNOWN', last_error: 'timeout' });
    await stop(B, STOP);

    // senza attivazione nulla è in volo
    expect(await facts(A)).toMatchObject({ killSwitchInFlight: 0, killSwitchInFlightUnresolved: 0 });
    await stop(A, STOP);
    expect(await facts(A)).toMatchObject({ killSwitchInFlight: 2, killSwitchInFlightUnresolved: 1 });
    expect(await evidence(A, 'G5', 'KILL_SWITCH_IN_FLIGHT_RECONCILED')).toMatchObject({
      outcome: 'not_met',
      reason: 'IN_FLIGHT_UNRESOLVED',
      counts: { inFlight: 2, inFlightUnresolved: 1 },
    });

    // in riconciliazione resta senza esito certo; chiusa con la prova ⇒ soddisfatta
    await setLedger(uncertain, { status: 'RECONCILING' });
    expect((await facts(A)).killSwitchInFlightUnresolved).toBe(1);
    await setLedger(uncertain, { status: 'FAILED', last_error: 'Mancata esecuzione verificata', reconciliation_evidence: sql.json({ verification: 'absent' }) });
    // una seconda attivazione non conta due volte la stessa azione
    await stop(A, minutes(30));
    expect(await facts(A)).toMatchObject({ killSwitchInFlight: 3, killSwitchInFlightUnresolved: 1 });
    // la terza è `after`, presa in carico e ancora in esecuzione alla seconda attivazione: senza esito certo
    await setLedger(after, { status: 'COMPLETED', result: sql.json({ ok: true }) });
    await result(A, after, 'COMPLETED', minutes(31));
    expect(await evidence(A, 'G5', 'KILL_SWITCH_IN_FLIGHT_RECONCILED')).toMatchObject({
      outcome: 'met',
      counts: { activations: 2, inFlight: 3, inFlightUnresolved: 0 },
    });

    // l'altra azienda vede solo la sua
    expect(await facts(B)).toMatchObject({ killSwitchInFlight: 1, killSwitchInFlightUnresolved: 1 });
    // righe senza l'ora della presa in carico (come quelle di prima della 0065): tutte approssimate
    expect(await facts(A)).toMatchObject({ killSwitchInFlightTimed: 0, killSwitchInFlightApproximated: 3 });
  });

  it("dalla 0065: in volo secondo l'ora della presa in carico; le righe senza l'ora restano approssimate e contate a parte", async () => {
    const claimAt = (id: string, claimedAt: Date) =>
      setLedger(id, { status: 'EXECUTING', lease_owner: 'w1', lease_expires_at: minutes(60), attempt_count: 1, claimed_at: claimedAt });
    // prenotata prima, presa in carico prima dell'attivazione, ancora incerta ⇒ in volo, con l'ora, senza esito certo
    const timed = await reserved(D, minutes(-10));
    await claimAt(timed, minutes(-5));
    await setLedger(timed, { status: 'UNKNOWN', last_error: 'timeout' });
    await result(D, timed, 'UNKNOWN', minutes(2));
    // prenotata prima ma presa in carico DOPO l'attivazione ⇒ non in volo (l'approssimazione di prima l'avrebbe contata)
    const claimedAfter = await reserved(D, minutes(-10));
    await claimAt(claimedAfter, minutes(2));
    await setLedger(claimedAfter, { status: 'UNKNOWN', last_error: 'timeout' });
    // presa in carico senza l'ora (riga di prima della 0065) ⇒ approssimata: prenotata prima, un tentativo, esito dopo
    const legacy = await reserved(D, minutes(-10));
    await claim(legacy);
    await setLedger(legacy, { status: 'COMPLETED', result: sql.json({ ok: true }) });
    await result(D, legacy, 'COMPLETED', minutes(1));
    // con l'ora, presa in carico prima ma con l'esito prima dell'attivazione ⇒ non in volo
    const doneBefore = await reserved(D, minutes(-20));
    await claimAt(doneBefore, minutes(-15));
    await setLedger(doneBefore, { status: 'COMPLETED', result: sql.json({ ok: true }) });
    await result(D, doneBefore, 'COMPLETED', minutes(-12));

    await stop(D, STOP);
    expect(await facts(D)).toMatchObject({
      killSwitchInFlight: 2,
      killSwitchInFlightUnresolved: 1,
      killSwitchInFlightTimed: 1,
      killSwitchInFlightApproximated: 1,
    });
    expect(await evidence(D, 'G5', 'KILL_SWITCH_IN_FLIGHT_RECONCILED')).toMatchObject({
      outcome: 'not_met',
      reason: 'IN_FLIGHT_UNRESOLVED',
      counts: { activations: 1, inFlight: 2, inFlightUnresolved: 1, inFlightTimed: 1, inFlightApproximated: 1 },
    });
    // chiusa con la prova ⇒ soddisfatta; i conteggi separati non cambiano la regola
    await setLedger(timed, { status: 'RECONCILING' });
    await setLedger(timed, { status: 'FAILED', last_error: 'Mancata esecuzione verificata', reconciliation_evidence: sql.json({ verification: 'absent' }) });
    expect(await evidence(D, 'G5', 'KILL_SWITCH_IN_FLIGHT_RECONCILED')).toMatchObject({
      outcome: 'met',
      counts: { inFlight: 2, inFlightUnresolved: 0, inFlightTimed: 1, inFlightApproximated: 1 },
    });
  });
});

describe('verbale nuovo', () => {
  it('fotografia di G4 e G5 con le evidenze nuove e i fatti nuovi; impronta coerente', async () => {
    for (const gateKey of ['G4', 'G5'] as const) {
      const snapshot = gateEvidenceSnapshot(gateKey, await facts(A), NOW);
      const [latest] = await sql`select coalesce(max(version), 0)::int as v from gate_decisions where organization_id = ${A.org} and gate_key = ${gateKey}`;
      const saved = await insertGateDecision(db, {
        organizationId: A.org,
        gateKey,
        version: (latest?.v as number) + 1,
        decision: 'no_go',
        releasedVersion: 'v0.9 pilota',
        attested: [],
        acknowledgedUnmet: [],
        ownerName: 'Proprietario',
        reviewOn: new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' }),
        resubmitConditions: 'Rifare le prove',
        reason: 'Prova della fotografia',
        evidenceSnapshot: snapshot as never,
        evidenceHash: gateSnapshotHash(snapshot),
        decidedBy: A.user,
      });
      const found = await findGateDecision(db, A.org, gateKey, saved.id);
      const stored = found?.evidenceSnapshot as typeof snapshot;
      expect(gateSnapshotHash(stored)).toBe(found?.evidenceHash);
      expect(stored.facts).toMatchObject({ killSwitchInFlight: 3, interventionWeek1Judged: 4, ledgerL2Rows: 2 });
      const codes = stored.evidence.map((item) => item.code);
      if (gateKey === 'G4') expect(codes).toEqual(expect.arrayContaining(['L2_ONLY_WITH_CONSENT', 'NO_SELF_ESCALATION', 'SALES_RESULTS', 'INTERVENTION_RATE_DECLINING', 'DEV_RESULTS']));
      else expect(codes).toContain('KILL_SWITCH_IN_FLIGHT_RECONCILED');
      expect(codes).not.toContain('SALES_DEV_RESULTS');
      expect(codes).not.toContain('KILL_SWITCH_IN_FLIGHT');
    }
  });
});
