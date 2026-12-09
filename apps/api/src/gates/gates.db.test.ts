import type {
  ErrorResponse,
  GateDecisionDetailResponse,
  GateDecisionResponse,
  GateDetailResponse,
  GateEvidenceSnapshotResponse,
  GateListResponse,
  GoNoGoResponse,
  ListResponse,
} from '@iconweave/contracts';
import { gateEvidenceCodes, type GateEvidenceSnapshot, gateSnapshotHash } from '@iconweave/core';
import { and, eq, schema, sql } from '@iconweave/database';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Gate G1–G5 e verbali via HTTP su PostgreSQL reale (migrazione 0048): evidenze valutate dai dati dell'azienda, mai un
// «superato»; un Go chiede di confermare esattamente le evidenze del sistema non soddisfatte; evidenze attestate solo
// del proprietario e del gate; No-Go con le condizioni per ripresentarsi; versioni in fila con il compare-and-set;
// fotografia con l'impronta del JSON canonico; audit del proprietario nella stessa transazione; nessun effetto su
// policy, capability, budget o autonomia; revisione scaduta nel fuso di Roma; isolamento tra aziende; 401 senza sessione.

let h: Harness;
let api: Api;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

afterEach(async () => {
  await h.resetNow();
});

type Reply<T> = T & ErrorResponse & { unmet?: string[] };
const detail = (gate: string, session?: string) => api<Reply<GateDetailResponse>>(`/gates/${gate}`, session ? { session } : {});
const post = (gate: string, body: unknown, session?: string) =>
  api<Reply<GateDecisionDetailResponse>>(`/gates/${gate}/decisions`, { method: 'POST', body, ...(session ? { session } : {}) });

const TODAY = '2026-11-13';
const base = { decision: 'go_limited', releasedVersion: 'v0.1 pilota', ownerName: 'Proprietario', reviewOn: '2026-12-15', reason: 'Perimetro limitato già provato' };

// Dalla puntata 65 la ripresa dopo un crash è un'evidenza del sistema (`INTERRUPTED_WORK_HANDLED`), non più un'attestazione.
const G1_UNMET = ['POLICY_VERSIONED', 'L2_CONSENT_CONSUMED', 'LEDGER_NO_STALE_UNKNOWN', 'INTERRUPTED_WORK_HANDLED'];

const audits = (organizationId: string) =>
  h.db
    .select()
    .from(schema.auditEvents)
    .where(and(eq(schema.auditEvents.organizationId, organizationId), eq(schema.auditEvents.kind, 'gate_decision_recorded')));

/** Conteggi delle tabelle che un verbale NON deve toccare. */
async function governanceCounts(organizationId: string) {
  const [row] = await h.db.execute<Record<string, number>>(sql`
    select (select count(*) from policy_versions where organization_id = ${organizationId})::int as policies,
           (select count(*) from model_budget_versions where organization_id = ${organizationId})::int as budgets,
           (select count(*) from model_assignments where organization_id = ${organizationId})::int as assignments,
           (select count(*) from organization_controls where organization_id = ${organizationId})::int as controls,
           (select count(*) from external_action_ledger where organization_id = ${organizationId})::int as ledger,
           (select count(*) from approvals where organization_id = ${organizationId})::int as approvals`);
  return row;
}

describe('gate: lettura', () => {
  it('senza sessione ⇒ 401', async () => {
    expect((await api('/gates', { session: null })).status).toBe(401);
    expect((await api('/gates/G1', { session: null })).status).toBe(401);
    expect((await api('/gates/G1/decisions', { method: 'POST', body: {}, session: null })).status).toBe(401);
  });

  it('elenco: cinque gate con nome, decisione della baseline e conteggi; nessun verbale; mai «superato»', async () => {
    const reply = await api<Reply<GateListResponse>>('/gates');
    expect(reply.status).toBe(200);
    expect(reply.body.evaluatedAt).toBe(NOW);
    expect(reply.body.reviewOverdue).toBe(0);
    expect(reply.body.gates.map((gate) => [gate.gateKey, gate.name])).toEqual([
      ['G1', 'Fondazioni'],
      ['G2', 'Operatività'],
      ['G3', 'Sostituibilità'],
      ['G4', 'Autonomia'],
      ['G5', 'Continuità'],
    ]);
    expect(reply.body.gates[0]).toMatchObject({
      baselineDecision: 'Abilitare solo integrazioni autorizzate.',
      counts: { met: 0, notMet: 2, notAssessable: 2, toAttest: 7 },
      latestDecision: null,
    });
    // nessun campo che dica il gate superato (il testo della baseline può dire «superati»: è la sua evidenza minima)
    expect(JSON.stringify(reply.body)).not.toMatch(/"(passed|superato|approved|outcome)"\s*:/i);
  });

  it('scheda: evidenze valutate ora con motivo e rimando, non soddisfatte nell’ordine, versione 0; gate sconosciuto ⇒ 404', async () => {
    const reply = await detail('G1');
    expect(reply.status).toBe(200);
    expect(reply.body.evidence.map((item) => item.code)).toEqual(gateEvidenceCodes('G1'));
    expect(reply.body.evidence.find((item) => item.code === 'T01')).toMatchObject({ kind: 'owner', outcome: null, reason: null });
    expect(reply.body.evidence.find((item) => item.code === 'LEDGER_NO_STALE_UNKNOWN')).toMatchObject({
      kind: 'system',
      outcome: 'not_assessable',
      reason: 'NO_DATA',
      linkPath: '/impostazioni/registro',
      counts: { ledgerRows: 0, uncertainOpen: 0, uncertainOver24h: 0 },
    });
    expect(reply.body.evidence.find((item) => item.code === 'INTERRUPTED_WORK_HANDLED')).toMatchObject({
      kind: 'system',
      outcome: 'not_assessable',
      reason: 'NO_INTERRUPTIONS',
      linkPath: '/impostazioni/ripresa',
    });
    expect(reply.body).toMatchObject({ unmetSystem: G1_UNMET, version: 0, latestDecision: null });
    expect(reply.body.facts).toMatchObject({ policyVersions: 0, budgetSet: false });
    for (const gate of ['G6', 'g1', 'x']) expect((await detail(gate)).status).toBe(404);
  });
});

describe('gate: verbale', () => {
  it('forma sbagliata ⇒ 400 con il campo', async () => {
    const reply = await post('G1', { ...base, expectedVersion: 0, decision: 'forse' });
    expect(reply.status).toBe(400);
    expect(reply.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'decision' });
    expect((await post('G1', { ...base, expectedVersion: 0, attested: [{ code: 'T01', note: 'x'.repeat(501) }] })).body.field).toBe('attested.0.note');
    expect((await post('G1', { ...base, expectedVersion: 0, applyPolicy: true })).body.field).toBe('applyPolicy');
    expect((await post('G9', { ...base, expectedVersion: 0, acknowledgedUnmet: G1_UNMET })).status).toBe(404);
  });

  it('evidenza attestata sconosciuta, del sistema o ripetuta ⇒ 422 GATE_ATTESTATION_INVALID sul campo', async () => {
    const body = { ...base, expectedVersion: 0, acknowledgedUnmet: G1_UNMET };
    expect((await post('G1', { ...body, attested: [{ code: 'T12', note: null }] })).body).toMatchObject({
      code: 'GATE_ATTESTATION_INVALID',
      field: 'attested.0.code',
    });
    expect((await post('G1', { ...body, attested: [{ code: 'T01' }, { code: 'POLICY_VERSIONED' }] })).body).toMatchObject({
      code: 'GATE_ATTESTATION_INVALID',
      field: 'attested.1.code',
    });
    expect((await post('G1', { ...body, attested: [{ code: 'T01' }, { code: 'T01' }] })).body).toMatchObject({
      code: 'GATE_ATTESTATION_INVALID',
      field: 'attested.1.code',
    });
  });

  it('coerenza con la decisione e con le date ⇒ 422 GATE_DECISION_INVALID sul campo', async () => {
    const go = { ...base, expectedVersion: 0, acknowledgedUnmet: G1_UNMET };
    const noGo = { ...base, expectedVersion: 0, decision: 'no_go' };
    expect((await post('G1', noGo)).body).toMatchObject({ code: 'GATE_DECISION_INVALID', field: 'resubmitConditions' });
    expect((await post('G1', { ...noGo, resubmitConditions: '   ' })).body).toMatchObject({ field: 'resubmitConditions' });
    expect((await post('G1', { ...noGo, resubmitConditions: 'Rifare T05', acknowledgedUnmet: ['POLICY_VERSIONED'] })).body).toMatchObject({
      code: 'GATE_DECISION_INVALID',
      field: 'acknowledgedUnmet',
    });
    expect((await post('G1', { ...go, resubmitConditions: 'Rifare T05' })).body).toMatchObject({ field: 'resubmitConditions' });
    expect((await post('G1', { ...go, reviewOn: '2026-11-12' })).body).toMatchObject({ code: 'GATE_DECISION_INVALID', field: 'reviewOn' });
    expect((await post('G1', { ...go, delegationUntil: '2026-11-01' })).body).toMatchObject({ field: 'delegationUntil' });
    expect((await post('G1', { ...go, approvedBudgetEur: '0.00' })).body).toMatchObject({ field: 'approvedBudgetEur' });
    expect(await audits(h.organizationA)).toHaveLength(0);
  });

  it('Go senza confermare esattamente le non soddisfatte ⇒ 422 con l’elenco esatto; nulla scritto', async () => {
    for (const acknowledgedUnmet of [[], ['POLICY_VERSIONED'], [...G1_UNMET, 'T01'], ['POLICY_VERSIONED', 'POLICY_VERSIONED', 'LEDGER_NO_STALE_UNKNOWN']]) {
      const reply = await post('G1', { ...base, expectedVersion: 0, decision: 'go', acknowledgedUnmet });
      expect(reply.status).toBe(422);
      expect(reply.body).toMatchObject({ code: 'GATE_UNMET_NOT_ACKNOWLEDGED', field: 'acknowledgedUnmet', unmet: G1_UNMET });
    }
    expect((await detail('G1')).body.version).toBe(0);
  });

  it('Go limitato con le conferme: 201, fotografia con l’impronta, audit; policy, budget, capability e autonomia invariati', async () => {
    const before = await governanceCounts(h.organizationA);
    const reply = await post('G1', {
      ...base,
      expectedVersion: 0,
      // ordine diverso da quello calcolato: vale l'insieme
      acknowledgedUnmet: ['INTERRUPTED_WORK_HANDLED', 'LEDGER_NO_STALE_UNKNOWN', 'POLICY_VERSIONED', 'L2_CONSENT_CONSUMED'],
      attested: [
        { code: 'T01', note: 'Batteria del 12/11, 0 effetti remoti' },
        { code: 'T02', note: '' },
      ],
      allowedCapabilities: 'Solo lettura di Fatture in Cloud',
      approvedBudgetEur: '400',
      delegationUntil: TODAY,
      residualDefects: 'T05 da rifare su worker reale',
      revocationConditions: 'Una sola azione L2 senza consenso',
    });
    expect(reply.status).toBe(201);
    expect(reply.body).toMatchObject({
      gateKey: 'G1',
      version: 1,
      decision: 'go_limited',
      releasedVersion: 'v0.1 pilota',
      attested: [
        { code: 'T01', note: 'Batteria del 12/11, 0 effetti remoti' },
        { code: 'T02', note: null },
      ],
      acknowledgedUnmet: G1_UNMET,
      approvedBudgetEur: '400.00',
      delegationUntil: TODAY,
      resubmitConditions: null,
      reviewOn: '2026-12-15',
      reviewOverdue: false,
      decidedBy: h.userA,
      decidedAt: NOW,
    });
    const snapshot = reply.body.evidenceSnapshot;
    expect(snapshot).toMatchObject({ schemaVersion: 1, gateKey: 'G1', evaluatedAt: NOW });
    expect(snapshot.evidence.map((item) => item.code)).toEqual(gateEvidenceCodes('G1'));
    expect(reply.body.evidenceHash).toBe(gateSnapshotHash(snapshot as unknown as GateEvidenceSnapshot));

    const events = await audits(h.organizationA);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actorKind: 'owner', actorUserId: h.userA, reason: base.reason });
    expect(events[0]?.details).toMatchObject({
      gateKey: 'G1',
      gateDecisionId: reply.body.id,
      version: 1,
      decision: 'go_limited',
      evidenceHash: reply.body.evidenceHash,
      attested: ['T01', 'T02'],
      acknowledgedUnmet: G1_UNMET,
    });
    expect(await governanceCounts(h.organizationA)).toEqual(before);

    const read = await detail('G1');
    expect(read.body.version).toBe(1);
    expect(read.body.latestDecision).toMatchObject({ id: reply.body.id, evidenceHash: reply.body.evidenceHash });
    expect(read.body.latestDecision).not.toHaveProperty('evidenceSnapshot');
  });

  it('versione sbagliata ⇒ 409 GATE_DECISION_VERSION_CONFLICT sul campo; nulla cambia', async () => {
    const reply = await post('G1', { ...base, expectedVersion: 0, acknowledgedUnmet: G1_UNMET });
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'GATE_DECISION_VERSION_CONFLICT', field: 'expectedVersion' });
    expect(await audits(h.organizationA)).toHaveLength(1);
  });

  it('No-Go con le condizioni per ripresentarsi: versione 2, nulla di confermato', async () => {
    const reply = await post('G1', { ...base, expectedVersion: 1, decision: 'no_go', resubmitConditions: 'T05 e T06 superati su worker reale' });
    expect(reply.status).toBe(201);
    expect(reply.body).toMatchObject({ version: 2, decision: 'no_go', acknowledgedUnmet: [], resubmitConditions: 'T05 e T06 superati su worker reale' });
  });

  it('verbali a pagine dal più recente, tetto comune; scheda con la fotografia; altra azienda o gate ⇒ 404', async () => {
    const list = await api<Reply<ListResponse<GateDecisionResponse>>>('/gates/G1/decisions?limit=1');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(2);
    expect(list.body.items.map((item) => item.version)).toEqual([2]);
    expect(list.body.items[0]).not.toHaveProperty('evidenceSnapshot');
    expect((await api<Reply<ListResponse<GateDecisionResponse>>>('/gates/G1/decisions?limit=1001')).body).toMatchObject({
      code: 'REQUEST_INVALID',
      field: 'limit',
    });
    const id = list.body.items[0]?.id as string;
    const one = await api<Reply<GateDecisionDetailResponse>>(`/gates/G1/decisions/${id}`);
    expect(one.status).toBe(200);
    expect((one.body.evidenceSnapshot as GateEvidenceSnapshotResponse).gateKey).toBe('G1');
    expect((await api(`/gates/G2/decisions/${id}`)).status).toBe(404);
    expect((await api(`/gates/G1/decisions/${id}`, { session: h.sessionB })).status).toBe(404);
    expect((await api(`/gates/G1/decisions/${missingId()}`)).status).toBe(404);
    expect((await api('/gates/G1/decisions/non-un-id')).status).toBe(404);
    expect((await api<Reply<ListResponse<GateDecisionResponse>>>('/gates/G1/decisions', { session: h.sessionB })).body.total).toBe(0);
    expect((await detail('G1', h.sessionB)).body.version).toBe(0);
  });

  it('revisione scaduta dal giorno dopo, nel fuso di Roma', async () => {
    await h.setNow('2026-12-15T22:30:00.000Z'); // a Roma è già il 15... e mezz'ora prima del 16
    let list = await api<Reply<GateListResponse>>('/gates');
    expect(list.body.gates[0]?.latestDecision?.reviewOverdue).toBe(false);
    await h.setNow('2026-12-15T23:30:00.000Z'); // a Roma è il 16
    list = await api<Reply<GateListResponse>>('/gates');
    expect(list.body.gates[0]?.latestDecision?.reviewOverdue).toBe(true);
    expect(list.body.reviewOverdue).toBe(1);
  });

  it('le evidenze seguono i dati: con una versione della policy e un tetto di spesa cambiano gli esiti', async () => {
    await h.db.execute(sql`
      insert into model_budget_versions (organization_id, version, monthly_limit_eur, daily_limit_eur, per_call_limit_eur,
        alert_thresholds, usd_eur_rate, reason, created_by)
      values (${h.organizationA}, 1, 100, 10, 1, '{}', 0.92, 'Prova', ${h.userA})`);
    const g2 = await detail('G2');
    expect(g2.body.evidence.find((item) => item.code === 'COSTS_MEASURED')).toMatchObject({ outcome: 'not_met', reason: 'NO_COSTED_CALL' });
    // «Costi attribuiti» (puntata 76): nessuna chiamata negli ultimi 30 giorni ⇒ non valutabile, quindi da confermare
    expect(g2.body.evidence.find((item) => item.code === 'COSTS_ATTRIBUTED')).toMatchObject({
      outcome: 'not_assessable',
      reason: 'NO_DATA',
      linkPath: '/impostazioni/modelli/chiamate?attribuzione=none',
    });
    expect(g2.body.unmetSystem).toEqual(['PROPOSAL_SENT_WITH_CONSENT', 'REPORT_ACCEPTED', 'COSTS_MEASURED', 'COSTS_ATTRIBUTED']);
  });

  it('due verbali concorrenti sulla stessa versione: uno solo passa, l’altro 409', async () => {
    const body = { ...base, expectedVersion: 2, decision: 'no_go', resubmitConditions: 'Rifare' };
    const replies = await Promise.all([post('G1', body), post('G1', body)]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([201, 409]);
    expect((await detail('G1')).body.version).toBe(3);
  });
});

describe('gate: dossier del Go/No-Go', () => {
  it('senza sessione ⇒ 401; la rotta non è presa per un gate', async () => {
    expect((await api('/gates/go-no-go', { session: null })).status).toBe(401);
    expect((await api('/gates/go-no-go')).status).toBe(200);
  });

  it('stessi conteggi e ultimi verbali di GET /gates; impronta della fotografia ritrovata; nessun verdetto', async () => {
    const [dossier, list] = await Promise.all([api<Reply<GoNoGoResponse>>('/gates/go-no-go'), api<Reply<GateListResponse>>('/gates')]);
    expect(dossier.status).toBe(200);
    expect(dossier.body.evaluatedAt).toBe(list.body.evaluatedAt);
    expect(dossier.body.gates.map((gate) => [gate.gateKey, gate.name, gate.counts])).toEqual(
      list.body.gates.map((gate) => [gate.gateKey, gate.name, gate.counts]),
    );
    for (const [index, gate] of dossier.body.gates.entries()) {
      const listed = list.body.gates[index]?.latestDecision ?? null;
      expect(gate.latestDecision?.id ?? null).toBe(listed?.id ?? null);
      expect(gate.latestDecision?.reviewOverdue ?? null).toBe(listed?.reviewOverdue ?? null);
    }
    const g1 = dossier.body.gates[0];
    expect(g1?.latestDecision).not.toBeNull();
    expect(g1?.evidenceChange.hashMatches).toBe(true);
    expect(dossier.body.gates.slice(1).every((gate) => gate.evidenceChange.status === 'no_decision')).toBe(true);
    expect(dossier.body.checklist).toHaveLength(11);
    expect(dossier.body.stopConditions).toHaveLength(5);
    expect(dossier.body.missing.gatesWithoutDecision).toEqual(['G2', 'G3', 'G4', 'G5']);
    expect(JSON.stringify(dossier.body)).not.toMatch(/superat|promoss|pass|pronto per il rilascio/i);
  });

  it('sempre l’azienda della sessione: B non vede i verbali di A', async () => {
    const reply = await api<Reply<GoNoGoResponse>>('/gates/go-no-go', { session: h.sessionB });
    expect(reply.status).toBe(200);
    expect(reply.body.gates.every((gate) => gate.latestDecision === null)).toBe(true);
    expect(reply.body.missing.gatesWithoutDecision).toEqual(['G1', 'G2', 'G3', 'G4', 'G5']);
  });

  it('nessuna scrittura: verbali e audit invariati dopo la lettura', async () => {
    const before = [(await audits(h.organizationA)).length, (await detail('G1')).body.version];
    await api('/gates/go-no-go');
    expect([(await audits(h.organizationA)).length, (await detail('G1')).body.version]).toEqual(before);
  });
});
