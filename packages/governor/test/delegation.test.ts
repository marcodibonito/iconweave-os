import type { Delegation } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import {
  type DelegationChanges,
  type DelegationGrant,
  type DelegationRequest,
  evaluate,
  evaluateDelegation,
  DELEGATION_DENY_CODES,
  planPolicyChange,
  type PolicyChangeRequest,
  type PolicyDocument,
  validatePolicyDocument,
} from '../src/index.js';
import { action, input, NOW, permissive } from './fixtures.js';

// Deleghe a gradi nel Governor (puntata 80): ogni codice e ogni confine dell'uso, ordine fisso; concessione, modifica,
// sospensione, riattivazione e revoca come modifiche della policy (T03: un agente non si concede nulla).

const ID = '11111111-1111-4111-8111-111111111111';
const NEW_ID = '22222222-2222-4222-8222-222222222222';
const GO = [{ gateKey: 'G2', version: 1, decision: 'go', reviewOn: '2026-12-31', delegationUntil: null }];
const grantFields: DelegationGrant = {
  agentKey: 'ceo', activity: 'task.open', targetAgents: ['cmo', 'cfo'], maxPerDay: 2, maxCostCentsPerTask: 200, plafondCents: 1000,
  heartbeatAllowed: false, expiresAt: '2026-11-27T08:00:00.000Z', stopAfterCancelled: 2,
};
const delegation = (fields: Partial<Delegation> = {}): Delegation => ({ ...grantFields, id: ID, grantedAt: NOW.toISOString(), suspension: null, ...fields });
const doc = (fields: Partial<Delegation> = {}): PolicyDocument => ({ capabilities: [], delegations: [delegation(fields)] });

const use = (fields: Partial<DelegationRequest> = {}): DelegationRequest => ({
  emergencyStop: false, policy: { version: 4, document: doc() }, agentKey: 'ceo', activity: 'task.open', targetAgentKey: 'cfo',
  checksPassed: true, costCents: null, gates: GO, usage: { usedToday: 0, committedCents: 0, cancelled: 0 }, now: NOW, ...fields,
});
const usage = (fields: Partial<DelegationRequest['usage']>) => ({ usedToday: 0, committedCents: 0, cancelled: 0, ...fields });
const policyWith = (fields: Partial<Delegation>) => ({ policy: { version: 4, document: doc(fields) } });

describe('evaluateDelegation', () => {
  it('ammessa: impegna il tetto della delega', () => {
    expect(evaluateDelegation(use())).toMatchObject({ allowed: true, code: 'DELEGATION_ALLOWED', costCents: 200, delegation: { id: ID } });
  });

  // Ogni caso nega da solo; insieme ai successivi vale sempre il primo dell'ordine.
  const cases: [string, Partial<DelegationRequest>][] = [
    ['EMERGENCY_STOP', { emergencyStop: true }],
    ['POLICY_INVALID', { policy: { version: 4, document: { ...doc(), extra: 1 } as unknown as PolicyDocument } }],
    ['DELEGATION_MISSING', { policy: { version: 4, document: { capabilities: [] } } }],
    ['DELEGATION_SUSPENDED', policyWith({ suspension: { reason: 'x', at: NOW.toISOString() } })],
    ['DELEGATION_EXPIRED', { now: new Date(grantFields.expiresAt) }],
    ['GATE_MISSING', { gates: [] }],
    ['AGENT_OUT_OF_SCOPE', { targetAgentKey: 'cto' }],
    ['CHECKS_FAILED', { checksPassed: false }],
    ['STOP_RULE_REACHED', { usage: usage({ cancelled: 2 }) }],
    ['DAILY_LIMIT_REACHED', { usage: usage({ usedToday: 2 }) }],
    ['TASK_COST_EXCEEDED', { costCents: 201 }],
    ['PLAFOND_EXCEEDED', { usage: usage({ committedCents: 801 }) }],
  ];
  it('un caso per ogni codice, nell’ordine dichiarato', () => expect(cases.map(([code]) => code)).toEqual([...DELEGATION_DENY_CODES]));
  it.each(cases)('%s da solo e davanti a tutti i successivi', (code, fields) => {
    expect(evaluateDelegation(use(fields))).toMatchObject({ allowed: false, code });
    const later = cases.slice(cases.findIndex(([c]) => c === code) + 1).filter(([c]) => !['DELEGATION_MISSING', 'DELEGATION_SUSPENDED', 'POLICY_INVALID'].includes(c));
    const merged = later.reduce<Partial<DelegationRequest>>((all, [, f]) => ({ ...all, ...f, usage: { ...usage({}), ...all.usage, ...f.usage } }), {});
    const worst = { ...merged, usage: usage({ cancelled: 2, usedToday: 2, committedCents: 801 }), ...fields };
    if (fields.usage) {
      // I codici dei conteggi: azzera quelli che vengono prima.
      worst.usage = usage({
        cancelled: code === 'STOP_RULE_REACHED' ? 2 : 0,
        usedToday: code === 'STOP_RULE_REACHED' || code === 'DAILY_LIMIT_REACHED' ? 2 : 0,
        committedCents: 801,
      });
    } else if (code === 'TASK_COST_EXCEEDED') worst.usage = usage({ committedCents: 801 });
    expect(evaluateDelegation(use(worst)).code).toBe(code);
  });
  it('confini: un passo prima di ogni limite è ammesso', () => {
    expect(evaluateDelegation(use({ usage: { usedToday: 1, committedCents: 800, cancelled: 1 }, costCents: 200 })).allowed).toBe(true);
    expect(evaluateDelegation(use({ now: new Date(Date.parse(grantFields.expiresAt) - 1) })).allowed).toBe(true);
  });
  it('nel dubbio nega: conteggi o costi illeggibili, altro agente, attività non disponibili', () => {
    for (const bad of [Number.NaN, -1, 0.5]) {
      expect(evaluateDelegation(use({ usage: usage({ cancelled: bad }) })).code).toBe('STOP_RULE_REACHED');
      expect(evaluateDelegation(use({ usage: usage({ usedToday: bad }) })).code).toBe('DAILY_LIMIT_REACHED');
      expect(evaluateDelegation(use({ usage: usage({ committedCents: bad }) })).code).toBe('PLAFOND_EXCEEDED');
      expect(evaluateDelegation(use({ costCents: bad })).code).toBe('TASK_COST_EXCEEDED');
    }
    expect(evaluateDelegation(use({ agentKey: 'cfo' })).code).toBe('DELEGATION_MISSING');
    for (const activity of ['initiative.draft', 'research.start'] as const) expect(evaluateDelegation(use({ activity })).code).toBe('DELEGATION_MISSING');
    expect(evaluateDelegation(use({ gates: [{ ...GO[0]!, decision: 'no_go' }] })).code).toBe('GATE_MISSING');
    expect(evaluateDelegation(use({ gates: [{ ...GO[0]!, reviewOn: '2026-11-12' }] })).code).toBe('GATE_MISSING');
    expect(evaluateDelegation(use({ gates: [{ ...GO[0]!, delegationUntil: '2026-11-12' }] })).code).toBe('GATE_MISSING');
  });
});

const owner = { kind: 'owner', userId: 'u-1' } as const;
const ceo = { kind: 'agent', agentKey: 'ceo' } as const;
const change = (fields: Partial<PolicyChangeRequest>): PolicyChangeRequest => ({
  current: { version: 7, document: doc() }, expectedVersion: 7, actor: owner, command: { kind: 'revoke_delegation', delegationId: ID },
  reason: 'Motivo', evidence: 'Prove', now: NOW, knownAgentKeys: ['ceo', 'cfo', 'cmo', 'cto', 'rnd'], delegation: { newId: NEW_ID, gates: GO }, ...fields,
});
const update = (changes: DelegationChanges) => ({ kind: 'update_delegation', delegationId: ID, changes }) as const;
const grant = (fields: Partial<DelegationGrant> = {}) => ({ kind: 'grant_delegation', delegation: { ...grantFields, ...fields } }) as const;
const empty = { version: 7, document: { capabilities: [] } };

describe('concessione', () => {
  it('identificativo del server, istante di adesso, agenti ordinati', () => {
    const plan = planPolicyChange(change({ current: empty, command: grant() }));
    expect(plan).toMatchObject({ ok: true, changeKind: 'loosening' });
    expect(plan.ok && plan.document.delegations).toEqual([delegation({ id: NEW_ID, targetAgents: ['cfo', 'cmo'] })]);
  });
  it.each<[string, Partial<PolicyChangeRequest>, string]>([
    ['attività C', { command: grant({ activity: 'initiative.draft' }) }, 'DELEGATION_ACTIVITY_UNAVAILABLE'],
    ['attività D', { command: grant({ activity: 'research.start' }) }, 'DELEGATION_ACTIVITY_UNAVAILABLE'],
    ['a un altro agente', { command: grant({ agentKey: 'cfo' }) }, 'DELEGATION_AGENT_NOT_ALLOWED'],
    ['verso il CEO', { command: grant({ targetAgents: ['ceo'] }) }, 'POLICY_INVALID'],
    ['scadenza adesso', { command: grant({ expiresAt: NOW.toISOString() }) }, 'DELEGATION_EXPIRY_INVALID'],
    ['oltre 30 giorni', { command: grant({ expiresAt: '2026-12-13T08:00:00.001Z' }) }, 'DELEGATION_EXPIRY_INVALID'],
    ['oltre i limiti', { command: grant({ maxPerDay: 6 }) }, 'POLICY_INVALID'],
    ['senza evidenze', { command: grant(), evidence: ' ' }, 'POLICY_EVIDENCE_REQUIRED'],
    ['senza motivo', { command: grant(), reason: '' }, 'POLICY_REASON_REQUIRED'],
    ['un agente a sé stesso', { command: grant(), actor: ceo }, 'POLICY_LOOSENING_FORBIDDEN'],
    ['una seconda', { command: grant(), current: { version: 7, document: doc() } }, 'DELEGATION_EXISTS'],
  ])('%s ⇒ rifiuto', (_label, fields, code) => {
    expect(planPolicyChange(change({ current: empty, ...fields }))).toMatchObject({ ok: false, code });
  });
  it('senza verbale valido ⇒ rifiuto con i gate mancanti', () => {
    for (const gates of [[], [{ ...GO[0]!, decision: 'no_go' }], [{ ...GO[0]!, reviewOn: '2026-11-12' }], [{ ...GO[0]!, delegationUntil: '2026-11-12' }]]) {
      expect(planPolicyChange(change({ current: empty, command: grant(), delegation: { newId: NEW_ID, gates } }))).toMatchObject({
        ok: false, code: 'DELEGATION_GATE_MISSING', missingGates: ['G2'],
      });
    }
  });
});

describe('modifica, sospensione, riattivazione, revoca', () => {
  it.each<[string, DelegationChanges]>([
    ['un agente in più', { targetAgents: ['cfo', 'cmo', 'cto'] }],
    ['un agente al posto di un altro', { targetAgents: ['cfo', 'cto'] }],
    ['più al giorno', { maxPerDay: 3 }],
    ['tetto più alto', { maxCostCentsPerTask: 201 }],
    ['plafond più alto', { plafondCents: 1001 }],
    ['battito', { heartbeatAllowed: true }],
    ['scadenza più lontana', { expiresAt: '2026-11-27T08:00:00.001Z' }],
    ['mista: una cosa in più e una in meno', { maxPerDay: 1, plafondCents: 1001 }],
  ])('%s ⇒ allentamento: proprietario, evidenze e gate', (_label, changes) => {
    expect(planPolicyChange(change({ command: update(changes) }))).toMatchObject({ ok: true, changeKind: 'loosening' });
    expect(planPolicyChange(change({ command: update(changes), actor: ceo }))).toMatchObject({ code: 'POLICY_LOOSENING_FORBIDDEN' });
    expect(planPolicyChange(change({ command: update(changes), evidence: null }))).toMatchObject({ code: 'POLICY_EVIDENCE_REQUIRED' });
    expect(planPolicyChange(change({ command: update(changes), delegation: { newId: NEW_ID, gates: [] } }))).toMatchObject({ code: 'DELEGATION_GATE_MISSING' });
  });
  it.each<[string, DelegationChanges]>([
    ['un agente in meno', { targetAgents: ['cfo'] }],
    ['meno di tutto', { maxPerDay: 1, maxCostCentsPerTask: 100, plafondCents: 500, stopAfterCancelled: 1, expiresAt: '2026-11-14T08:00:00.000Z' }],
  ])('%s ⇒ restrizione, anche di un agente e senza gate', (_label, changes) => {
    expect(planPolicyChange(change({ command: update(changes), actor: ceo, evidence: null, delegation: { newId: NEW_ID, gates: [] } }))).toMatchObject({ ok: true, changeKind: 'restriction' });
  });
  it('la regola di arresto non si allarga mai; oltre 30 giorni dalla concessione nemmeno', () => {
    expect(planPolicyChange(change({ command: update({ stopAfterCancelled: 3 }) }))).toMatchObject({ code: 'DELEGATION_STOP_RULE_LOCKED' });
    expect(planPolicyChange(change({ command: update({ expiresAt: '2026-12-14T00:00:00.000Z' }), now: new Date('2026-11-20T00:00:00Z') }))).toMatchObject({ code: 'DELEGATION_EXPIRY_INVALID' });
  });
  it('sospendere e revocare restringono; riattivare allenta e chiede i gate', () => {
    const suspended = planPolicyChange(change({ command: { kind: 'suspend_delegation', delegationId: ID, reason: 'Pausa' }, actor: ceo, evidence: null }));
    expect(suspended).toMatchObject({ ok: true, changeKind: 'restriction' });
    if (!suspended.ok) throw new Error('attesa');
    const current = { version: 8, document: suspended.document };
    const reactivate = { current, expectedVersion: 8, command: { kind: 'reactivate_delegation', delegationId: ID } } as const;
    expect(planPolicyChange(change({ ...reactivate, actor: ceo }))).toMatchObject({ code: 'POLICY_LOOSENING_FORBIDDEN' });
    expect(planPolicyChange(change({ ...reactivate, delegation: { newId: NEW_ID, gates: [] } }))).toMatchObject({ code: 'DELEGATION_GATE_MISSING' });
    expect(planPolicyChange(change(reactivate))).toMatchObject({ ok: true, changeKind: 'loosening' });
    // Una restrizione su una delega sospesa la lascia sospesa.
    const stricter = planPolicyChange(change({ current, expectedVersion: 8, command: update({ maxPerDay: 1 }) }));
    expect(stricter.ok && stricter.document.delegations?.[0]?.suspension).toMatchObject({ reason: 'Pausa' });
    const revoked = planPolicyChange(change({ evidence: null, actor: ceo }));
    expect(revoked).toMatchObject({ ok: true, changeKind: 'restriction', document: { capabilities: [] } });
    expect(revoked.ok && 'delegations' in revoked.document).toBe(false);
    expect(planPolicyChange(change({ command: { kind: 'revoke_delegation', delegationId: NEW_ID } }))).toMatchObject({ code: 'DELEGATION_NOT_FOUND' });
  });
});

describe('policy salvate', () => {
  it('senza il campo restano valide; una delega non cambia le decisioni sulle operazioni', () => {
    expect(validatePolicyDocument({ capabilities: [] }).ok).toBe(true);
    const before = permissive();
    const after = { ...before, document: { ...before.document, ...{ delegations: [delegation()] } } };
    for (const type of ['calendar.event.create', 'mail.message.send', 'payment.transfer.execute']) {
      expect(evaluate(input({ action: action(type), policy: after }))).toEqual(evaluate(input({ action: action(type), policy: before })));
    }
    expect(validatePolicyDocument({ capabilities: [], delegations: [{ ...delegation(), agentKey: 'cfo' }] }).ok).toBe(false);
  });
});
