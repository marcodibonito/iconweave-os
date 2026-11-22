import { OPERATIONS } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import {
  dailyDecisionCapOf,
  decidePresentation,
  decisionClassOf,
  evaluate,
  expectedPresentationDay,
  freeSlotsToday,
  operationDecisionClasses,
  planPolicyChange,
  type PolicyChangeRequest,
  PROPOSED_DAILY_DECISION_CAP,
  URGENT_OPERATIONS,
  validatePolicyDocument,
} from '../src/index.js';
import { action, input, NOW, permissive, policy } from './fixtures.js';

const owner = { kind: 'owner', userId: 'u-1' } as const;
const agent = { kind: 'agent', agentKey: 'cfo' } as const;

const request = (overrides: Partial<PolicyChangeRequest>): PolicyChangeRequest => ({
  current: policy([], 4),
  expectedVersion: 4,
  actor: owner,
  command: { kind: 'set_daily_decision_cap', cap: 3 },
  reason: 'Motivo',
  evidence: null,
  now: NOW,
  knownAgentKeys: ['cfo'],
  ...overrides,
});

const withCap = (cap: number, version = 4) => ({ version, document: { capabilities: [], limits: { dailyDecisionCap: cap } } });

describe('tetto delle decisioni nella policy', () => {
  it('senza il campo vale il valore proposto, 5', () => {
    expect(PROPOSED_DAILY_DECISION_CAP).toBe(5);
    expect(dailyDecisionCapOf({ capabilities: [] })).toEqual({ cap: 5, proposed: true });
    expect(dailyDecisionCapOf({ capabilities: [], limits: {} })).toEqual({ cap: 5, proposed: true });
    expect(dailyDecisionCapOf({ capabilities: [], limits: { dailyDecisionCap: 2 } })).toEqual({ cap: 2, proposed: false });
    expect(dailyDecisionCapOf(null)).toEqual({ cap: 5, proposed: true });
  });

  it('le policy salvate senza limiti restano valide; un tetto fuori da 1–50 o un campo ignoto no', () => {
    expect(validatePolicyDocument({ capabilities: [] }).ok).toBe(true);
    expect(validatePolicyDocument({ capabilities: [], limits: {} }).ok).toBe(true);
    expect(validatePolicyDocument({ capabilities: [], limits: { dailyDecisionCap: 1 } }).ok).toBe(true);
    expect(validatePolicyDocument({ capabilities: [], limits: { dailyDecisionCap: 50 } }).ok).toBe(true);
    for (const bad of [0, 51, 2.5, '5', null, -1]) {
      expect(validatePolicyDocument({ capabilities: [], limits: { dailyDecisionCap: bad } }).ok).toBe(false);
    }
    expect(validatePolicyDocument({ capabilities: [], limits: { altro: 1 } }).ok).toBe(false);
    expect(validatePolicyDocument({ capabilities: [], limits: [] }).ok).toBe(false);
  });

  it('una policy con il tetto non blocca le valutazioni del Governor', () => {
    const snapshot = { version: 3, document: { ...permissive().document, limits: { dailyDecisionCap: 2 } } };
    const decision = evaluate(input({ action: action('mail.message.send'), policy: snapshot }));
    expect(decision.outcome).toBe('REQUIRE_APPROVAL');
  });

  it('abbassare il tetto è una restrizione, ammessa anche a un agente e senza evidenze', () => {
    for (const actor of [owner, agent]) {
      const plan = planPolicyChange(request({ actor }));
      expect(plan.ok).toBe(true);
      if (!plan.ok) return;
      expect(plan.changeKind).toBe('restriction');
      expect(plan.version).toBe(5);
      expect(plan.document.limits).toEqual({ dailyDecisionCap: 3 });
      expect(plan.classification.restrictions).toEqual(['tetto delle decisioni giornaliere: 5 → 3']);
    }
  });

  it('alzare il tetto è un allentamento: solo il proprietario, con motivo ed evidenze', () => {
    const raise = { kind: 'set_daily_decision_cap', cap: 8 } as const;
    const byAgent = planPolicyChange(request({ actor: agent, command: raise, evidence: 'prove' }));
    expect(byAgent).toMatchObject({ ok: false, code: 'POLICY_LOOSENING_FORBIDDEN' });
    expect(planPolicyChange(request({ command: raise }))).toMatchObject({ ok: false, code: 'POLICY_EVIDENCE_REQUIRED' });
    expect(planPolicyChange(request({ command: raise, reason: ' ', evidence: 'prove' }))).toMatchObject({
      ok: false,
      code: 'POLICY_REASON_REQUIRED',
    });
    const plan = planPolicyChange(request({ command: raise, evidence: 'Due settimane senza arretrato' }));
    expect(plan).toMatchObject({ ok: true, changeKind: 'loosening', document: { limits: { dailyDecisionCap: 8 } } });
    // da un tetto esplicito più basso
    const fromThree = planPolicyChange(request({ current: withCap(3), command: { kind: 'set_daily_decision_cap', cap: 4 }, evidence: 'x' }));
    expect(fromThree).toMatchObject({ ok: true, changeKind: 'loosening' });
  });

  it('fissare il valore proposto (da assente a 5) è una scelta del proprietario', () => {
    const fix = { kind: 'set_daily_decision_cap', cap: 5 } as const;
    expect(planPolicyChange(request({ actor: agent, command: fix, evidence: 'x' }))).toMatchObject({
      ok: false,
      code: 'POLICY_LOOSENING_FORBIDDEN',
    });
    const plan = planPolicyChange(request({ command: fix, evidence: 'Confermato dopo lo Sprint 0' }));
    expect(plan).toMatchObject({ ok: true, changeKind: 'loosening' });
    if (plan.ok) expect(plan.classification.loosenings).toEqual(['tetto delle decisioni giornaliere: 5 fissato (prima proposto)']);
  });

  it('stesso tetto ⇒ nessuna modifica; fuori da 1–50 ⇒ POLICY_INVALID; versione sbagliata ⇒ conflitto', () => {
    expect(planPolicyChange(request({ current: withCap(3), command: { kind: 'set_daily_decision_cap', cap: 3 } }))).toMatchObject({
      ok: false,
      code: 'POLICY_NO_CHANGE',
    });
    for (const cap of [0, 51, 1.5]) {
      expect(planPolicyChange(request({ command: { kind: 'set_daily_decision_cap', cap } }))).toMatchObject({ ok: false, code: 'POLICY_INVALID' });
    }
    expect(planPolicyChange(request({ expectedVersion: 3 }))).toMatchObject({ ok: false, code: 'POLICY_VERSION_CONFLICT' });
  });

  it('le modifiche delle capability conservano il tetto', () => {
    const current = { version: 4, document: { ...permissive().document, limits: { dailyDecisionCap: 2 } } };
    const plan = planPolicyChange(
      request({ current, actor: agent, command: { kind: 'revoke', agentKey: 'cfo', operationType: 'mail.message.send' } }),
    );
    expect(plan).toMatchObject({ ok: true, changeKind: 'restriction', document: { limits: { dailyDecisionCap: 2 } } });
  });
});

describe('classe delle decisioni', () => {
  it('oggi tutte le operazioni del registro sono ordinarie', () => {
    expect(URGENT_OPERATIONS.size).toBe(0);
    expect(operationDecisionClasses()).toHaveLength(OPERATIONS.length);
    for (const { decisionClass } of operationDecisionClasses()) expect(decisionClass).toBe('ordinary');
    expect(decisionClassOf('operazione.inesistente.x')).toBe('ordinary');
  });
});

describe('presentazione delle richieste', () => {
  it('sotto il tetto si presenta, al tetto va in coda', () => {
    expect(decidePresentation({ decisionClass: 'ordinary', presentedToday: 0, cap: 5 })).toEqual({ kind: 'present_now', presentation: 'cap' });
    expect(decidePresentation({ decisionClass: 'ordinary', presentedToday: 4, cap: 5 })).toEqual({ kind: 'present_now', presentation: 'cap' });
    expect(decidePresentation({ decisionClass: 'ordinary', presentedToday: 5, cap: 5 })).toEqual({ kind: 'queue' });
    expect(decidePresentation({ decisionClass: 'ordinary', presentedToday: 9, cap: 5 })).toEqual({ kind: 'queue' });
  });

  it('le urgenti si presentano sempre, anche oltre il tetto', () => {
    expect(decidePresentation({ decisionClass: 'urgent', presentedToday: 50, cap: 1 })).toEqual({ kind: 'present_now', presentation: 'urgent' });
  });

  it('tetto o conteggio non validi ⇒ errore, mai una presentazione', () => {
    expect(() => decidePresentation({ decisionClass: 'ordinary', presentedToday: 0, cap: 0 })).toThrow();
    expect(() => decidePresentation({ decisionClass: 'ordinary', presentedToday: -1, cap: 5 })).toThrow();
  });

  it('giorno previsto dalla posizione nella coda', () => {
    const today = '2026-11-21';
    expect(freeSlotsToday(5, 7)).toBe(0);
    expect(freeSlotsToday(5, 3)).toBe(2);
    // tetto pieno oggi: le prime cinque domani, le successive dopodomani
    expect(expectedPresentationDay({ today, cap: 5, presentedToday: 5, position: 1 })).toBe('2026-11-22');
    expect(expectedPresentationDay({ today, cap: 5, presentedToday: 5, position: 5 })).toBe('2026-11-22');
    expect(expectedPresentationDay({ today, cap: 5, presentedToday: 5, position: 6 })).toBe('2026-11-23');
    // posto libero oggi (per esempio dopo che il tetto è stato alzato): oggi
    expect(expectedPresentationDay({ today, cap: 5, presentedToday: 3, position: 2 })).toBe(today);
    expect(expectedPresentationDay({ today, cap: 5, presentedToday: 3, position: 3 })).toBe('2026-11-22');
    // fine mese e tetto 1
    expect(expectedPresentationDay({ today: '2026-11-30', cap: 1, presentedToday: 1, position: 2 })).toBe('2026-12-02');
    expect(() => expectedPresentationDay({ today, cap: 5, presentedToday: 0, position: 0 })).toThrow();
  });
});
