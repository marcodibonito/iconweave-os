import { evaluateGateEvidence, gateEvidenceSnapshot, gateSnapshotHash } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabase,
  type Database,
  findGateDecision,
  GATE_FACTS_READ_TRANSACTION,
  type GateDecisionInsert,
  insertGateDecision,
  insertModelBudgetVersion,
  latestGateDecision,
  latestGateDecisions,
  listGateDecisions,
  readGateFacts,
  readGateFactsIn,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Verbali dei gate (migrazione 0048) su PostgreSQL reale: sola aggiunta, versioni in fila per azienda e gate dal
// trigger, forma delle evidenze attestate e confermate, condizioni per ripresentarsi solo con un No-Go, date non prima
// della firma a Roma, autore della stessa azienda, fotografia coerente col gate e impronta esadecimale, tipo d'audit del
// solo proprietario. Poi i fatti delle evidenze: conteggi di una sola azienda, in una transazione di sola lettura.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agents: {} as Record<string, string> };
const B = { org: '', user: '', agents: {} as Record<string, string> };
const NOW = new Date('2026-11-23T10:00:00Z');

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
  for (const [target, name] of [
    [A, 'A'],
    [B, 'B'],
  ] as const) {
    const seeded = await seedOwner(db, { organizationName: `Gate ${name}`, email: `gate-${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    for (const row of await sql`select key, id from agents where organization_id = ${target.org}`) target.agents[row.key as string] = row.id as string;
  }
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const inner = (error as { cause?: unknown }).cause ?? error;
    const { message, constraint_name: constraint } = inner as { message?: string; constraint_name?: string };
    return `${message ?? ''} ${constraint ?? ''}`;
  }
  throw new Error('Nessun errore: era atteso un rifiuto');
}

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });

function decision(t: typeof A, gateKey: string, version: number, fields: Partial<GateDecisionInsert> = {}): GateDecisionInsert {
  const snapshot = gateEvidenceSnapshot('G1', { ...EMPTY_FACTS }, NOW);
  return {
    organizationId: t.org,
    gateKey,
    version,
    decision: 'go_limited',
    releasedVersion: 'v0.1 pilota',
    attested: [{ code: 'T01', note: 'Batteria del 20/11' }],
    acknowledgedUnmet: ['L2_CONSENT_CONSUMED'],
    ownerName: 'Proprietario',
    reviewOn: today(),
    reason: 'Perimetro limitato provato',
    evidenceSnapshot: { ...snapshot, gateKey },
    evidenceHash: gateSnapshotHash(snapshot),
    decidedBy: t.user,
    ...fields,
  };
}

const EMPTY_FACTS = {
  policyVersions: 0,
  approvalsConsumed: 0,
  ledgerRows: 0,
  ledgerUncertainOpen: 0,
  ledgerUncertainOver24h: 0,
  proposalEmailsSent: 0,
  reportsCompleted: 0,
  reportsJudged: 0,
  reportsAccepted: 0,
  tasksWithAcceptanceRate: 0,
  maxJudgedPerTask: 0,
  budgetSet: false,
  costedModelCalls: 0,
  activeCatalogEntries: 0,
  activeCatalogRoutes: 0,
  comparisonsRevealedWithVotes: 0,
  assignedAgents: 0,
  assignedAgentsWithoutFallback: 0,
  mailSendsCompleted: 0,
  duplicateRemoteSends: 0,
  emergencyStopActivations: 0,
  emergencyStopReleases: 0,
  telegramConfigured: false,
  telegramReconfigureRequired: false,
  telegramMessagesSent: 0,
  restoreTestsPassed: 0,
  restoreTestsPassedRecent: 0,
  interruptedWorkRecent: 0,
  interruptedWorkOpenOver24h: 0,
  ledgerL2Rows: 0,
  ledgerL2WithoutApproval: 0,
  ledgerL2ApprovalNotConsumed: 0,
  ledgerL2ApprovalMismatch: 0,
  policyLooseningsByAgent: 0,
  policyRestrictionsByAgent: 0,
  opportunitiesClosed: 0,
  opportunitiesWon: 0,
  interventionWeek1Judged: 0,
  interventionWeek1Intervened: 0,
  interventionWeek2Judged: 0,
  interventionWeek2Intervened: 0,
  interventionWeek3Judged: 0,
  interventionWeek3Intervened: 0,
  killSwitchInFlight: 0,
  killSwitchInFlightUnresolved: 0,
  killSwitchInFlightTimed: 0,
  killSwitchInFlightApproximated: 0,
  modelCallsRecent: 0,
  modelCallsRecentToReport: 0,
  modelCallsRecentToComparison: 0,
  modelCallsRecentUnattributed: 0,
  modelCallsRecentUnattributedWithAmount: 0,
  accessActiveCapabilities: 0,
  accessUnboundedResource: 0,
  accessUnboundedRecipients: 0,
  accessUnboundedCapabilities: 0,
  accessNoExpiry: 0,
  accessUnusedRecently: 0,
  ceoReportsRecent: 0,
  ceoReportsNoDiscrepancy: 0,
  ceoReportsOpen: 0,
  ceoReportsClosed: 0,
  ceoReportsOpenNotVerifiable: 0,
  crossDepartmentChains: 0,
  crossDepartmentRunning: 0,
  crossDepartmentStopped: 0,
  crossDepartmentReady: 0,
  crossDepartmentReadyIncomplete: 0,
  crossDepartmentCeoNotJudged: 0,
  crossDepartmentCeoNotAccepted: 0,
  crossDepartmentCoordinated: 0,
  crossDepartmentCoordinatedSent: 0,
  delegatedInitiativeTasks: 0,
  delegatedInitiativeLinked: 0,
  delegatedInitiativeUnlinked: 0,
  delegatedInitiativeDone: 0,
  delegatedInitiativeTakenOver: 0,
  delegatedInitiativeFewUpdates: 0,
  delegatedInitiativeOverCap: 0,
  delegatedInitiativeFollowed: 0,
  delegatedInitiativeDistinct: 0,
  delegatedInitiativeManualUpdates: 0,
};

describe('verbali dei gate', () => {
  it('versioni in fila per azienda e gate; lettura dell’ultimo, a pagine e per identificativo', async () => {
    const first = await insertGateDecision(db, decision(A, 'G1', 1));
    expect(first).toMatchObject({ version: 1, decision: 'go_limited', gateKey: 'G1' });
    expect(await rejection(insertGateDecision(db, decision(A, 'G1', 3)))).toMatch(/la versione nuova è 2, non 3/);
    expect(await rejection(insertGateDecision(db, decision(A, 'G1', 1)))).toMatch(/la versione nuova è 2/);
    const second = await insertGateDecision(db, decision(A, 'G1', 2, { decision: 'no_go', acknowledgedUnmet: [], resubmitConditions: 'Rifare T05' }));
    // un altro gate e un'altra azienda partono da 1
    await insertGateDecision(db, decision(A, 'G2', 1));
    await insertGateDecision(db, decision(B, 'G1', 1));
    expect((await latestGateDecision(db, A.org, 'G1'))?.id).toBe(second.id);
    expect((await latestGateDecisions(db, A.org)).map((row) => [row.gateKey, row.version])).toEqual([
      ['G1', 2],
      ['G2', 1],
    ]);
    const page = await listGateDecisions(db, { organizationId: A.org, gateKey: 'G1', limit: 1, offset: 0 });
    expect(page.total).toBe(2);
    expect(page.rows.map((row) => row.version)).toEqual([2]);
    expect((await findGateDecision(db, A.org, 'G1', first.id))?.id).toBe(first.id);
    expect(await findGateDecision(db, B.org, 'G1', first.id)).toBeUndefined();
    expect(await findGateDecision(db, A.org, 'G2', first.id)).toBeUndefined();
  });

  it('sola aggiunta: nessuna modifica né cancellazione', async () => {
    expect(await rejection(sql`update gate_decisions set reason = 'altro' where organization_id = ${A.org}`)).toMatch(/non si modifica/);
    expect(await rejection(sql`delete from gate_decisions where organization_id = ${A.org}`)).toMatch(/non si modifica/);
  });

  it('gate, decisione e testi obbligatori nei limiti', async () => {
    expect(await rejection(insertGateDecision(db, decision(A, 'G6', 1)))).toMatch(/gate_decisions_gate_key_ck|gate_decisions_snapshot_ck/);
    expect(await rejection(insertGateDecision(db, decision(A, 'G3', 1, { decision: 'maybe' })))).toMatch(/gate_decisions_decision_ck/);
    expect(await rejection(insertGateDecision(db, decision(A, 'G3', 1, { releasedVersion: ' ' })))).toMatch(/released_version_ck/);
    expect(await rejection(insertGateDecision(db, decision(A, 'G3', 1, { releasedVersion: 'v'.repeat(101) })))).toMatch(/released_version_ck/);
    expect(await rejection(insertGateDecision(db, decision(A, 'G3', 1, { ownerName: 'x'.repeat(201) })))).toMatch(/owner_name_ck/);
    expect(await rejection(insertGateDecision(db, decision(A, 'G3', 1, { reason: '' })))).toMatch(/reason_ck/);
    expect(await rejection(insertGateDecision(db, decision(A, 'G3', 1, { residualDefects: '  ' })))).toMatch(/residual_defects_ck/);
    expect(await rejection(insertGateDecision(db, decision(A, 'G3', 1, { allowedCapabilities: 'x'.repeat(2001) })))).toMatch(/allowed_capabilities_ck/);
    expect(await rejection(insertGateDecision(db, decision(A, 'G3', 1, { revocationConditions: '' })))).toMatch(/revocation_conditions_ck/);
    expect(await rejection(insertGateDecision(db, decision(A, 'G3', 1, { approvedBudgetEur: '0' })))).toMatch(/budget_ck/);
  });

  it('condizioni per ripresentarsi: obbligatorie solo con un No-Go, vietate con un Go; con un No-Go nulla di confermato', async () => {
    expect(await rejection(insertGateDecision(db, decision(A, 'G3', 1, { decision: 'no_go', acknowledgedUnmet: [] })))).toMatch(/resubmit_ck/);
    expect(
      await rejection(insertGateDecision(db, decision(A, 'G3', 1, { decision: 'no_go', acknowledgedUnmet: [], resubmitConditions: ' ' }))),
    ).toMatch(/resubmit_ck/);
    expect(await rejection(insertGateDecision(db, decision(A, 'G3', 1, { decision: 'go', resubmitConditions: 'No' })))).toMatch(/resubmit_ck/);
    expect(
      await rejection(insertGateDecision(db, decision(A, 'G3', 1, { decision: 'no_go', resubmitConditions: 'Rifare', acknowledgedUnmet: ['X_Y'] }))),
    ).toMatch(/acknowledged_ck/);
  });

  it('evidenze attestate: oggetti con codice e nota (facoltativa, al più 500 caratteri), codici distinti', async () => {
    const bad = [
      [{ code: 'T01' }],
      [{ code: 'T01', note: null, extra: 1 }],
      [{ code: 't01', note: null }],
      [{ code: 'T01', note: '' }],
      [{ code: 'T01', note: 'x'.repeat(501) }],
      [{ code: 'T01', note: 3 }],
      [
        { code: 'T01', note: null },
        { code: 'T01', note: 'doppione' },
      ],
      ['T01'],
      { code: 'T01', note: null },
    ];
    for (const attested of bad) {
      expect(await rejection(insertGateDecision(db, decision(A, 'G3', 1, { attested })))).toMatch(/attested_ck/);
    }
    const ok = await insertGateDecision(db, decision(A, 'G3', 1, { attested: [{ code: 'T01', note: null }, { code: 'CRASH_RECOVERY', note: 'x'.repeat(500) }] }));
    expect(ok.version).toBe(1);
  });

  it('evidenze confermate: codici nel formato, distinti, in un elenco', async () => {
    for (const acknowledgedUnmet of [['a'], ['X_Y', 'X_Y'], [1], 'X_Y', [{ code: 'X_Y' }]]) {
      expect(await rejection(insertGateDecision(db, decision(A, 'G4', 1, { acknowledgedUnmet })))).toMatch(/acknowledged_ck/);
    }
  });

  it('fotografia dello stesso gate e impronta esadecimale', async () => {
    const snapshot = gateEvidenceSnapshot('G4', { ...EMPTY_FACTS }, NOW);
    expect(await rejection(insertGateDecision(db, decision(A, 'G4', 1, { evidenceSnapshot: snapshot, gateKey: 'G5' })))).toMatch(/snapshot_ck/);
    expect(await rejection(insertGateDecision(db, decision(A, 'G4', 1, { evidenceSnapshot: { gateKey: 'G4' } })))).toMatch(/snapshot_ck/);
    expect(await rejection(insertGateDecision(db, decision(A, 'G4', 1, { evidenceHash: 'ABC' })))).toMatch(/hash_ck/);
    expect(await rejection(insertGateDecision(db, decision(A, 'G4', 1, { evidenceHash: 'A'.repeat(64) })))).toMatch(/hash_ck/);
  });

  it('data di revisione e delega non prima del giorno della firma a Roma; autore della stessa azienda', async () => {
    expect(await rejection(insertGateDecision(db, decision(A, 'G5', 1, { reviewOn: '2020-01-01' })))).toMatch(/data di revisione/);
    expect(await rejection(insertGateDecision(db, decision(A, 'G5', 1, { delegationUntil: '2020-01-01' })))).toMatch(/la delega scade/);
    expect(await rejection(insertGateDecision(db, decision(A, 'G5', 1, { decidedBy: B.user })))).toMatch(/decided_by_fkey/);
    const ok = await insertGateDecision(db, decision(A, 'G5', 1, { delegationUntil: today(), approvedBudgetEur: '400.00' }));
    expect(ok).toMatchObject({ approvedBudgetEur: '400.00', delegationUntil: today() });
  });

  it('audit `gate_decision_recorded`: solo del proprietario, con il gate e il motivo', async () => {
    const base = { organization_id: A.org, kind: 'gate_decision_recorded', actor_kind: 'owner', actor_user_id: A.user, reason: 'Verbale', details: sql.json({ gateKey: 'G1' }) };
    await sql`insert into audit_events ${sql(base as never)}`;
    expect(await rejection(sql`insert into audit_events ${sql({ ...base, actor_kind: 'system', actor_user_id: null } as never)}`)).toMatch(/gate_decision_ck/);
    expect(await rejection(sql`insert into audit_events ${sql({ ...base, actor_user_id: null } as never)}`)).toMatch(/gate_decision_ck/);
    expect(await rejection(sql`insert into audit_events ${sql({ ...base, details: sql.json({ gateKey: 'G9' }) } as never)}`)).toMatch(/gate_decision_ck/);
    expect(await rejection(sql`insert into audit_events ${sql({ ...base, reason: null } as never)}`)).toMatch(/gate_decision_ck/);
    expect(await rejection(sql`insert into audit_events ${sql({ ...base, details: sql.json({}) } as never)}`)).toMatch(/gate_decision_ck/);
  });
});

describe('fatti delle evidenze', () => {
  it('azienda nuova: solo zeri e falsi; con dati: conteggi dell’azienda, mai dell’altra', async () => {
    const empty = await readGateFacts(db, { organizationId: B.org, now: new Date() });
    expect(empty).toEqual(EMPTY_FACTS);

    // arresto attivato e rilasciato (audit del proprietario col motivo)
    for (const kind of ['emergency_stop_activated', 'emergency_stop_released', 'emergency_stop_activated']) {
      await sql`insert into audit_events ${sql({ organization_id: A.org, kind, actor_kind: 'owner', actor_user_id: A.user, reason: 'Prova' } as never)}`;
    }
    // Telegram dichiarato configurato dal worker
    await sql`insert into notification_channel ${sql({ organization_id: A.org, configured: true, link_configured: true, declared_at: new Date(), active_since: new Date() } as never)}`;
    // tetto di spesa e due voci attive su due strade, una disattivata su una terza
    await insertModelBudgetVersion(db, {
      organizationId: A.org,
      userId: A.user,
      version: 1,
      monthlyLimitEur: '100.00',
      dailyLimitEur: '10.00',
      perCallLimitEur: '1.00',
      usdEurRate: '0.92',
      alertThresholds: [],
      reason: 'Prova',
      now: new Date(),
    });
    const entry = async (key: string, route: string, modelId: string, config: unknown) => {
      const [row] = await sql`
        insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
          input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, version, created_by)
        values (${A.org}, ${key}, 'Modello', ${route}, ${modelId}, ${sql.json(config as never)}, 'standard', true, '5', '25', 'USD',
          '2026-11-17', '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, 1, ${A.user})
        returning id`;
      return row?.id as string;
    };
    const bedrock = await entry('voce-eu', 'anthropic_bedrock', 'eu.anthropic.claude-opus-5-5', { awsRegion: 'eu-west-1' });
    const api = await entry('voce-api', 'anthropic_api', 'claude-opus-5-5', {});
    const local = await entry('voce-locale', 'lmstudio', 'qwen-local', {});
    await sql`update model_catalog_entries set active = false, version = 2 where id = ${local}`;
    // due agenti con un modello: il CTO con la riserva, il CEO senza (vale l'ultima versione)
    await sql`insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
      values (${A.org}, ${A.agents.cto as string}, 1, ${bedrock}, 'medium', ${A.user})`;
    await sql`insert into model_assignments (organization_id, agent_id, version, primary_entry_id, fallback_entry_id, effort, created_by)
      values (${A.org}, ${A.agents.cto as string}, 2, ${bedrock}, ${api}, 'medium', ${A.user})`;
    await sql`insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
      values (${A.org}, ${A.agents.ceo as string}, 1, ${bedrock}, 'medium', ${A.user})`;

    const facts = await readGateFacts(db, { organizationId: A.org, now: new Date() });
    expect(facts).toMatchObject({
      emergencyStopActivations: 2,
      emergencyStopReleases: 1,
      telegramConfigured: true,
      telegramReconfigureRequired: false,
      telegramMessagesSent: 0,
      budgetSet: true,
      activeCatalogEntries: 2,
      activeCatalogRoutes: 2,
      assignedAgents: 2,
      assignedAgentsWithoutFallback: 1,
      ledgerRows: 0,
    });
    expect(evaluateGateEvidence('G3', facts).find((item) => item.code === 'TWO_MODEL_ROUTES')?.outcome).toBe('met');
    expect(evaluateGateEvidence('G5', facts).find((item) => item.code === 'TELEGRAM_ALERTS_WORKING')?.reason).toBe('NEVER_SENT');
    // T12: nessuna prova di ripristino ⇒ evidenza del sistema non soddisfatta (la prova la fa il sistema, non si attesta)
    expect(evaluateGateEvidence('G5', facts).find((item) => item.code === 'RESTORE_TEST_RECENT')).toMatchObject({ outcome: 'not_met', reason: 'NONE_FOUND' });
    expect(await readGateFacts(db, { organizationId: B.org, now: new Date() })).toEqual(EMPTY_FACTS);
  });

  it('dentro una transazione di sola lettura: nessuna scrittura possibile', async () => {
    await expect(
      db.transaction(async (tx) => {
        await readGateFactsIn(tx, { organizationId: A.org, now: new Date() });
        await tx.execute(`insert into audit_events (organization_id, kind, actor_kind, reason) values ('${A.org}', 'emergency_stop_activated', 'owner', 'x')` as never);
      }, GATE_FACTS_READ_TRANSACTION),
    ).rejects.toThrow();
  });
});
