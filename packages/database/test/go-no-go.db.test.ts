import { evaluateGateEvidence, GATE_KEYS, type GateFacts, type GateKey, gateEvidenceCounts, gateEvidenceSnapshot, gateSnapshotHash } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database, type GateDecisionInsert, insertGateDecision, readGateFacts, readGoNoGo } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Dossier del Go/No-Go su PostgreSQL reale: stessi conteggi delle evidenze dei gate dagli stessi fatti, ultimo verbale
// di ogni gate, evidenze cambiate dalla fotografia, altra azienda mai vista; nessuna scrittura.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '' };
const B = { org: '', user: '' };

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
    const seeded = await seedOwner(db, { organizationName: `Go/No-Go ${name}`, email: `gonogo-${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
  }
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });

function decision(t: typeof A, gateKey: GateKey, version: number, facts: GateFacts, fields: Partial<GateDecisionInsert> = {}): GateDecisionInsert {
  const snapshot = gateEvidenceSnapshot(gateKey, facts, new Date());
  return {
    organizationId: t.org,
    gateKey,
    version,
    decision: 'no_go',
    releasedVersion: 'v0.9 pilota',
    attested: [],
    acknowledgedUnmet: [],
    ownerName: 'Proprietario',
    reviewOn: today(),
    resubmitConditions: 'Rifare le prove',
    reason: 'Prova del dossier',
    evidenceSnapshot: snapshot,
    evidenceHash: gateSnapshotHash(snapshot),
    decidedBy: t.user,
    ...fields,
  };
}

async function tableCounts() {
  const [row] = await sql`
    select (select count(*) from gate_decisions)::int as decisions,
           (select count(*) from audit_events)::int as audits,
           (select count(*) from policy_versions)::int as policies`;
  return row;
}

describe('dossier del Go/No-Go', () => {
  it('senza verbali: conteggi uguali alle evidenze dei gate dagli stessi fatti; nulla scritto', async () => {
    const now = new Date();
    const before = await tableCounts();
    const dossier = await readGoNoGo(db, { organizationId: A.org, now });
    const facts = await readGateFacts(db, { organizationId: A.org, now });
    expect(dossier.gates.map((gate) => gate.gateKey)).toEqual([...GATE_KEYS]);
    for (const gate of dossier.gates) {
      expect(gate.counts).toEqual(gateEvidenceCounts(evaluateGateEvidence(gate.gateKey, facts)));
      expect(gate.latestDecision).toBeNull();
      expect(gate.evidenceChange.status).toBe('no_decision');
    }
    expect(dossier.missing.gatesWithoutDecision).toEqual([...GATE_KEYS]);
    expect(dossier.checklist).toHaveLength(11);
    expect(dossier.stopConditions).toHaveLength(5);
    expect(await tableCounts()).toEqual(before);
  });

  it('verbali: l’ultimo per gate, attestazioni lette, fotografia invariata o cambiata', async () => {
    const now = new Date();
    const facts = await readGateFacts(db, { organizationId: A.org, now });
    await insertGateDecision(db, decision(A, 'G1', 1, facts, { attested: [{ code: 'T01', note: null }] }));
    await insertGateDecision(db, decision(A, 'G1', 2, facts, { attested: [{ code: 'T03', note: null }] }));
    // fotografia di G2 scattata quando il tetto di spesa «c'era»: oggi l'esito è diverso
    await insertGateDecision(db, decision(A, 'G2', 1, { ...facts, budgetSet: true, costedModelCalls: 2 }));

    const dossier = await readGoNoGo(db, { organizationId: A.org, now });
    const g1 = dossier.gates.find((gate) => gate.gateKey === 'G1');
    expect(g1?.latestDecision).toMatchObject({ version: 2, decision: 'no_go', reviewOverdue: false });
    expect(g1?.evidenceChange).toMatchObject({ status: 'unchanged', hashMatches: true, changes: [] });
    const g2 = dossier.gates.find((gate) => gate.gateKey === 'G2');
    expect(g2?.evidenceChange).toMatchObject({
      status: 'changed',
      hashMatches: true,
      changes: [{ code: 'COSTS_MEASURED', before: 'met', now: 'not_met' }],
    });
    const l2 = dossier.checklist.find((item) => item.key === 'no_l2_without_consent');
    expect(l2?.evidence.find((item) => item.code === 'T01')?.attested).toBe(false);
    const escalation = dossier.checklist.find((item) => item.key === 'no_self_escalation');
    expect(escalation?.evidence.find((item) => item.code === 'T03')?.attested).toBe(true);
    expect(dossier.missing.gatesWithoutDecision).toEqual(['G3', 'G4', 'G5']);
  });

  it('altra azienda: mai i verbali di A', async () => {
    const dossier = await readGoNoGo(db, { organizationId: B.org, now: new Date() });
    expect(dossier.gates.every((gate) => gate.latestDecision === null)).toBe(true);
    expect(dossier.missing.gatesWithoutDecision).toEqual([...GATE_KEYS]);
  });
});
