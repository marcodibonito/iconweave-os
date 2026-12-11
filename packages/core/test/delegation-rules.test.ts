import { describe, expect, it } from 'vitest';
import {
  type Delegation,
  DELEGATION_ACTIVITIES,
  DELEGATION_ACTIVITY_KEYS,
  DELEGATION_BOUNDS,
  DELEGATION_MAX_DAYS,
  delegatedTaskCallFits,
  delegatedTaskCapEur,
  delegationGateState,
  delegationHold,
  delegationInvalidity,
  delegationIssues,
  delegationsOf,
  documentHasDelegations,
  GATE_KEYS,
  missingDelegationGates,
  PROPOSED_DELEGATION_VALUES,
} from '../src/index.js';

// Deleghe a gradi (puntata 80): registro chiuso delle attività, forma della delega, gate nel giorno di Roma, validità
// calcolata, fermo del battito e tetto del compito. Tutto puro.

const NOW = new Date('2026-12-10T09:00:00.000Z');
const delegation = (fields: Partial<Delegation> = {}): Delegation => ({
  id: '11111111-1111-4111-8111-111111111111',
  agentKey: 'ceo',
  activity: 'task.open',
  targetAgents: ['cfo', 'cmo'],
  maxPerDay: 1,
  maxCostCentsPerTask: 200,
  plafondCents: 1000,
  heartbeatAllowed: true,
  grantedAt: '2026-12-10T08:00:00.000Z',
  expiresAt: '2026-12-24T08:00:00.000Z',
  stopAfterCancelled: 2,
  suspension: null,
  ...fields,
});
const go = (fields: Partial<{ gateKey: string; version: number; decision: string; reviewOn: string; delegationUntil: string | null }> = {}) => ({
  gateKey: 'G2', version: 1, decision: 'go', reviewOn: '2026-12-31', delegationUntil: null, ...fields,
});

describe('registro delle attività', () => {
  it('tre attività, gradi e gate fissi; solo l’apertura dei compiti è disponibile', () => {
    expect(DELEGATION_ACTIVITY_KEYS.map((key) => [key, DELEGATION_ACTIVITIES[key].grade, DELEGATION_ACTIVITIES[key].gates, DELEGATION_ACTIVITIES[key].available])).toEqual([
      ['task.open', 'B', ['G2'], true],
      ['initiative.draft', 'C', ['G3'], false],
      ['research.start', 'D', ['G4', 'G5'], false],
    ]);
    for (const key of DELEGATION_ACTIVITY_KEYS) for (const gate of DELEGATION_ACTIVITIES[key].gates) expect(GATE_KEYS).toContain(gate);
  });
  it('i valori proposti stanno nei limiti', () => {
    const { durationDays, ...values } = PROPOSED_DELEGATION_VALUES;
    expect(durationDays).toBeLessThanOrEqual(DELEGATION_MAX_DAYS);
    expect(delegationIssues([delegation(values)])).toEqual([]);
  });
});

describe('forma', () => {
  it('valida; una policy senza il campo non ha deleghe', () => {
    expect(delegationIssues([delegation()])).toEqual([]);
    expect(delegationsOf({ capabilities: [] })).toEqual([]);
    expect(documentHasDelegations({ capabilities: [] })).toBe(false);
    expect(documentHasDelegations({ delegations: [] })).toBe(false);
    // Una forma illeggibile «c'è» ma non vale nulla.
    expect(documentHasDelegations({ delegations: 'x' })).toBe(true);
    expect(delegationsOf({ delegations: 'x' })).toBeNull();
  });
  it.each(Object.entries(DELEGATION_BOUNDS))('%s: confini esatti', (field, { min, max }) => {
    // Plafond e tetto insieme, così il confine provato è solo quello del campo.
    const base = field === 'maxCostCentsPerTask' ? { plafondCents: 10_000 } : field === 'plafondCents' ? { maxCostCentsPerTask: 1 } : {};
    const issues = (value: unknown) => delegationIssues([delegation({ ...base, [field]: value } as Partial<Delegation>)]);
    expect(issues(min)).toEqual([]);
    expect(issues(max)).toEqual([]);
    for (const bad of [min - 1, max + 1, min + 0.5, String(min), null, Number.NaN]) expect(issues(bad).map((i) => i.path)).toContain(`$.delegations[0].${field}`);
  });
  it.each<[string, Record<string, unknown>, string]>([
    ['altro agente', { agentKey: 'cfo' }, 'agentKey'],
    ['attività non disponibile C', { activity: 'initiative.draft' }, 'activity'],
    ['attività non disponibile D', { activity: 'research.start' }, 'activity'],
    ['attività ignota', { activity: 'toString' }, 'activity'],
    ['nessun agente', { targetAgents: [] }, 'targetAgents'],
    ['il CEO tra gli agenti', { targetAgents: ['cfo', 'ceo'] }, 'targetAgents'],
    ['agente ripetuto', { targetAgents: ['cfo', 'cfo'] }, 'targetAgents'],
    ['plafond sotto il tetto', { plafondCents: 199 }, 'plafondCents'],
    ['senza scadenza', { expiresAt: null }, 'expiresAt'],
    ['scadenza uguale alla concessione', { expiresAt: '2026-12-10T08:00:00.000Z' }, 'expiresAt'],
    ['oltre 30 giorni di un millisecondo', { expiresAt: '2027-01-09T08:00:00.001Z' }, 'expiresAt'],
    ['identificativo', { id: 'x' }, 'id'],
    ['campo ignoto', { extra: 1 }, 'extra'],
    ['sospensione senza motivo', { suspension: { reason: ' ', at: NOW.toISOString() } }, 'suspension'],
  ])('%s ⇒ non valida', (_label, fields, path) => {
    expect(delegationIssues([{ ...delegation(), ...fields }]).map((i) => i.path)).toContain(`$.delegations[0].${path}`);
  });
  it('30 giorni esatti sì; due deleghe per la stessa attività no', () => {
    expect(delegationIssues([delegation({ expiresAt: '2027-01-09T08:00:00.000Z' })])).toEqual([]);
    expect(delegationIssues([delegation(), delegation({ id: '22222222-2222-4222-8222-222222222222' })])).not.toEqual([]);
  });
});

describe('gate', () => {
  it('solo Go e Go limitato con la revisione non passata', () => {
    expect(delegationGateState(undefined, NOW)).toBe('no_decision');
    expect(delegationGateState(go(), NOW)).toBe('ok');
    expect(delegationGateState(go({ decision: 'go_limited' }), NOW)).toBe('ok');
    expect(delegationGateState(go({ decision: 'no_go' }), NOW)).toBe('no_go');
    expect(delegationGateState(go({ decision: 'altro' }), NOW)).toBe('no_go');
  });
  it('il giorno della revisione vale fino a mezzanotte di Roma, d’inverno e d’estate', () => {
    expect(delegationGateState(go({ reviewOn: '2026-12-10' }), new Date('2026-12-10T22:59:59.999Z'))).toBe('ok');
    expect(delegationGateState(go({ reviewOn: '2026-12-10' }), new Date('2026-12-10T23:00:00.000Z'))).toBe('review_overdue');
    expect(delegationGateState(go({ reviewOn: '2027-07-10' }), new Date('2027-07-10T21:59:59.999Z'))).toBe('ok');
    expect(delegationGateState(go({ reviewOn: '2027-07-10' }), new Date('2027-07-10T22:00:00.000Z'))).toBe('review_overdue');
  });
  it('«delega fino a» del verbale: il giorno stesso vale, da mezzanotte di Roma no; nulla = nessun limite', () => {
    const until = (delegationUntil: string | null, now: string, fields = {}) => delegationGateState(go({ reviewOn: '2027-12-31', delegationUntil, ...fields }), new Date(now));
    expect(until(null, '2027-12-31T12:00:00.000Z')).toBe('ok');
    expect(until('2026-12-10', '2026-12-10T22:59:59.999Z')).toBe('ok');
    expect(until('2026-12-10', '2026-12-10T23:00:00.000Z')).toBe('delegation_ended');
    expect(until('2027-07-10', '2027-07-10T21:59:59.999Z')).toBe('ok');
    expect(until('2027-07-10', '2027-07-10T22:00:00.000Z')).toBe('delegation_ended');
    expect(until('2026-12-09', '2026-12-10T09:00:00.000Z', { decision: 'go_limited' })).toBe('delegation_ended');
    // Un No-Go resta un No-Go; con entrambe le date passate si dice la revisione.
    expect(until('2026-12-09', '2026-12-10T09:00:00.000Z', { decision: 'no_go' })).toBe('no_go');
    expect(until('2026-12-09', '2026-12-10T09:00:00.000Z', { reviewOn: '2026-12-09' })).toBe('review_overdue');
  });
  it('la delega firmata finita ferma validità e battito', () => {
    const ended = { delegation: delegation(), gates: [go({ delegationUntil: '2026-12-09' })], cancelled: 0, now: NOW };
    expect(missingDelegationGates(DELEGATION_ACTIVITIES['task.open'], ended.gates, NOW)).toEqual(['G2']);
    expect(delegationInvalidity(ended)).toBe('GATE_MISSING');
    expect(delegationHold({ ...ended, taskAgentKey: 'cfo' })).toBe('GATE_MISSING');
  });
  it('il grado D ne chiede due', () => {
    expect(missingDelegationGates(DELEGATION_ACTIVITIES['research.start'], [go({ gateKey: 'G4' })], NOW)).toEqual(['G5']);
  });
});

describe('validità e battito', () => {
  const base = { delegation: delegation(), gates: [go()], cancelled: 0, now: NOW };
  it('ogni motivo, nell’ordine', () => {
    expect(delegationInvalidity(base)).toBeNull();
    expect(delegationInvalidity({ ...base, delegation: null })).toBe('DELEGATION_MISSING');
    const suspended = delegation({ suspension: { reason: 'x', at: NOW.toISOString() }, expiresAt: NOW.toISOString() });
    expect(delegationInvalidity({ ...base, delegation: suspended, gates: [], cancelled: 9 })).toBe('DELEGATION_SUSPENDED');
    expect(delegationInvalidity({ ...base, delegation: delegation({ expiresAt: NOW.toISOString() }), gates: [], cancelled: 9 })).toBe('DELEGATION_EXPIRED');
    expect(delegationInvalidity({ ...base, delegation: delegation({ expiresAt: '2026-12-10T09:00:00.001Z' }) })).toBeNull();
    expect(delegationInvalidity({ ...base, gates: [], cancelled: 9 })).toBe('GATE_MISSING');
    expect(delegationInvalidity({ ...base, cancelled: 1 })).toBeNull();
    expect(delegationInvalidity({ ...base, cancelled: 2 })).toBe('STOP_RULE_REACHED');
  });
  it('responsabile fuori ambito e battito non ammesso fermano il battito', () => {
    expect(delegationHold({ ...base, taskAgentKey: 'cfo' })).toBeNull();
    expect(delegationHold({ ...base, taskAgentKey: 'cto' })).toBe('AGENT_OUT_OF_SCOPE');
    expect(delegationHold({ ...base, delegation: delegation({ heartbeatAllowed: false }), taskAgentKey: 'cfo' })).toBe('HEARTBEAT_NOT_ALLOWED');
    expect(delegationHold({ ...base, delegation: null, taskAgentKey: 'cfo' })).toBe('DELEGATION_MISSING');
  });
});

describe('tetto del compito', () => {
  it('il più basso tra impegnato e tetto di adesso: alzarlo o toglierlo a mano non allarga', () => {
    expect(delegatedTaskCapEur(200, 20_000n)).toBe(20_000n);
    expect(delegatedTaskCapEur(200, 999_999n)).toBe(20_000n);
    expect(delegatedTaskCapEur(200, null)).toBe(20_000n);
    expect(delegatedTaskCapEur(200, 5_000n)).toBe(5_000n);
  });
  it('la chiamata ci sta tutta, fino al centesimo', () => {
    expect(delegatedTaskCallFits({ capEur: 20_000n, committedEur: 15_000n, reservationEur: 5_000n })).toBe(true);
    expect(delegatedTaskCallFits({ capEur: 20_000n, committedEur: 15_000n, reservationEur: 5_001n })).toBe(false);
  });
});
