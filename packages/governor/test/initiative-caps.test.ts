import { describe, expect, it } from 'vitest';
import {
  classifyPolicyChange,
  CONCURRENT_RESEARCH_CAP_MAX,
  CONCURRENT_RESEARCH_CAP_MIN,
  concurrentResearchCapOf,
  DAILY_INITIATIVE_CAP_MAX,
  DAILY_INITIATIVE_CAP_MIN,
  dailyDecisionCapOf,
  dailyInitiativeCapOf,
  decideInitiativeAuthorization,
  decideInitiativeCreation,
  planPolicyChange,
  type PolicyChangeRequest,
  type PolicyDocument,
  PROPOSED_CONCURRENT_RESEARCH_CAP,
  PROPOSED_DAILY_INITIATIVE_CAP,
  validatePolicyDocument,
} from '../src/index.js';
import { NOW, policy } from './fixtures.js';

// Tetti delle iniziative (regola 6; baseline sezione 6): tre iniziative autonome al giorno e due di ricerca contemporanee,
// proposti e applicati comunque. T03: un agente non alza un tetto; T11: limiti applicati, oltre il tetto si rifiuta.

const owner = { kind: 'owner', userId: 'u-1' } as const;
const agent = { kind: 'agent', agentKey: 'ceo' } as const;

const request = (overrides: Partial<PolicyChangeRequest>): PolicyChangeRequest => ({
  current: policy([], 4),
  expectedVersion: 4,
  actor: owner,
  command: { kind: 'set_daily_initiative_cap', cap: 2 },
  reason: 'Motivo',
  evidence: null,
  now: NOW,
  knownAgentKeys: ['ceo'],
  ...overrides,
});

const withLimits = (limits: PolicyDocument['limits'], version = 4) => ({ version, document: { capabilities: [], limits } });

describe('tetti nella policy', () => {
  it('senza i campi valgono i valori proposti, 3 e 2', () => {
    expect(PROPOSED_DAILY_INITIATIVE_CAP).toBe(3);
    expect(PROPOSED_CONCURRENT_RESEARCH_CAP).toBe(2);
    expect(dailyInitiativeCapOf({ capabilities: [] })).toEqual({ cap: 3, proposed: true });
    expect(concurrentResearchCapOf({ capabilities: [], limits: {} })).toEqual({ cap: 2, proposed: true });
    expect(dailyInitiativeCapOf({ capabilities: [], limits: { dailyInitiativeCap: 5 } })).toEqual({ cap: 5, proposed: false });
    expect(concurrentResearchCapOf({ capabilities: [], limits: { concurrentResearchCap: 1 } })).toEqual({ cap: 1, proposed: false });
    expect(dailyInitiativeCapOf(null)).toEqual({ cap: 3, proposed: true });
  });

  it('limiti 1–20 e 1–10, interi; fuori dai limiti il documento non è valido', () => {
    expect([DAILY_INITIATIVE_CAP_MIN, DAILY_INITIATIVE_CAP_MAX, CONCURRENT_RESEARCH_CAP_MIN, CONCURRENT_RESEARCH_CAP_MAX]).toEqual([1, 20, 1, 10]);
    expect(validatePolicyDocument({ capabilities: [], limits: { dailyInitiativeCap: 1, concurrentResearchCap: 10 } }).ok).toBe(true);
    expect(validatePolicyDocument({ capabilities: [], limits: { dailyInitiativeCap: 20, concurrentResearchCap: 1, dailyDecisionCap: 5 } }).ok).toBe(true);
    for (const bad of [0, 21, 2.5, '3', null, -1]) {
      expect(validatePolicyDocument({ capabilities: [], limits: { dailyInitiativeCap: bad } }).ok).toBe(false);
    }
    for (const bad of [0, 11, 1.5, '2', null]) {
      const result = validatePolicyDocument({ capabilities: [], limits: { concurrentResearchCap: bad } });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues[0]?.path).toBe('$.limits.concurrentResearchCap');
    }
  });

  it('un valore non valido letto dal database vale il proposto (il Governor nega comunque le azioni)', () => {
    expect(dailyInitiativeCapOf({ capabilities: [], limits: { dailyInitiativeCap: 99 } })).toEqual({ cap: 3, proposed: true });
    expect(concurrentResearchCapOf({ capabilities: [], limits: { concurrentResearchCap: 0 } })).toEqual({ cap: 2, proposed: true });
  });
});

describe('modifiche dei tetti', () => {
  it('abbassare è una restrizione, ammessa anche a un agente e senza evidenze', () => {
    for (const command of [
      { kind: 'set_daily_initiative_cap', cap: 1 },
      { kind: 'set_concurrent_research_cap', cap: 1 },
    ] as const) {
      const plan = planPolicyChange(request({ actor: agent, command }));
      expect(plan.ok).toBe(true);
      if (plan.ok) expect(plan.changeKind).toBe('restriction');
    }
  });

  it('alzare è un allentamento: solo il proprietario, con le evidenze (T03)', () => {
    const up = { kind: 'set_concurrent_research_cap', cap: 4 } as const;
    const byAgent = planPolicyChange(request({ actor: agent, command: up, evidence: 'Prove' }));
    expect(byAgent).toMatchObject({ ok: false, code: 'POLICY_LOOSENING_FORBIDDEN' });
    const noEvidence = planPolicyChange(request({ command: up }));
    expect(noEvidence).toMatchObject({ ok: false, code: 'POLICY_EVIDENCE_REQUIRED' });
    const plan = planPolicyChange(request({ command: up, evidence: 'Due ricerche chiuse nei tempi' }));
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.changeKind).toBe('loosening');
      expect(plan.document.limits).toEqual({ concurrentResearchCap: 4 });
      expect(plan.classification.loosenings).toEqual(['tetto della ricerca contemporanea: 2 → 4']);
    }
  });

  it('fissare il valore proposto (da assente a 3) è una scelta del proprietario', () => {
    const fix = { kind: 'set_daily_initiative_cap', cap: 3 } as const;
    expect(planPolicyChange(request({ actor: agent, command: fix }))).toMatchObject({ ok: false, code: 'POLICY_LOOSENING_FORBIDDEN' });
    const plan = planPolicyChange(request({ command: fix, evidence: 'Approvato in Sprint 0' }));
    expect(plan.ok).toBe(true);
    if (plan.ok) expect(plan.classification.loosenings).toEqual(['tetto delle iniziative autonome al giorno: 3 fissato (prima proposto)']);
  });

  it('stesso tetto ⇒ nessuna modifica; fuori dai limiti ⇒ POLICY_INVALID', () => {
    const current = withLimits({ dailyInitiativeCap: 2 });
    expect(planPolicyChange(request({ current, command: { kind: 'set_daily_initiative_cap', cap: 2 } }))).toMatchObject({
      ok: false,
      code: 'POLICY_NO_CHANGE',
    });
    expect(planPolicyChange(request({ command: { kind: 'set_daily_initiative_cap', cap: 21 } }))).toMatchObject({ ok: false, code: 'POLICY_INVALID' });
    expect(planPolicyChange(request({ command: { kind: 'set_concurrent_research_cap', cap: 0 } }))).toMatchObject({ ok: false, code: 'POLICY_INVALID' });
  });

  it('un tetto cambia senza toccare gli altri', () => {
    const current = withLimits({ dailyDecisionCap: 4, concurrentResearchCap: 1 });
    const plan = planPolicyChange(request({ current, command: { kind: 'set_daily_initiative_cap', cap: 1 } }));
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.document.limits).toEqual({ dailyDecisionCap: 4, concurrentResearchCap: 1, dailyInitiativeCap: 1 });
      expect(dailyDecisionCapOf(plan.document)).toEqual({ cap: 4, proposed: false });
    }
  });

  it('togliere un tetto fissato riporta al proposto: restrizione se il numero non cambia, altrimenti secondo il verso', () => {
    expect(classifyPolicyChange({ capabilities: [], limits: { concurrentResearchCap: 2 } }, { capabilities: [] }).kind).toBe('restriction');
    expect(classifyPolicyChange({ capabilities: [], limits: { dailyInitiativeCap: 1 } }, { capabilities: [] }).kind).toBe('loosening');
  });
});

describe('decisioni sui tetti (T11)', () => {
  it('le iniziative del proprietario non contano e passano sempre', () => {
    expect(decideInitiativeCreation({ origin: 'owner', autonomousToday: 99, cap: 3 })).toEqual({ kind: 'allowed' });
  });

  it('autonome: sotto il tetto passano, al tetto sono rifiutate con i numeri', () => {
    expect(decideInitiativeCreation({ origin: 'ceo', autonomousToday: 2, cap: 3 })).toEqual({ kind: 'allowed' });
    expect(decideInitiativeCreation({ origin: 'rnd', autonomousToday: 3, cap: 3 })).toEqual({ kind: 'cap_reached', cap: 3, used: 3 });
  });

  it('ricerca: al tetto rifiutata; le strategiche non contano', () => {
    expect(decideInitiativeAuthorization({ kind: 'research', activeResearch: 1, cap: 2 })).toEqual({ kind: 'allowed' });
    expect(decideInitiativeAuthorization({ kind: 'research', activeResearch: 2, cap: 2 })).toEqual({ kind: 'cap_reached', cap: 2, used: 2 });
    expect(decideInitiativeAuthorization({ kind: 'strategic', activeResearch: 9, cap: 2 })).toEqual({ kind: 'allowed' });
  });

  it('tetto o conteggio non validi ⇒ errore, mai un via libera', () => {
    expect(() => decideInitiativeCreation({ origin: 'ceo', autonomousToday: 0, cap: 0 })).toThrow();
    expect(() => decideInitiativeCreation({ origin: 'ceo', autonomousToday: -1, cap: 3 })).toThrow();
    expect(() => decideInitiativeAuthorization({ kind: 'research', activeResearch: 0, cap: 11 })).toThrow();
    expect(() => decideInitiativeAuthorization({ kind: 'research', activeResearch: 0.5, cap: 2 })).toThrow();
  });
});
