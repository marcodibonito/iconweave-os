import { describe, expect, it } from 'vitest';
import {
  DAILY_TASK_PROPOSAL_CAP_MAX,
  DAILY_TASK_PROPOSAL_CAP_MIN,
  dailyInitiativeCapOf,
  dailyTaskProposalCapOf,
  decideTaskProposal,
  planPolicyChange,
  type PolicyChangeRequest,
  type PolicyDocument,
  PROPOSED_DAILY_TASK_PROPOSAL_CAP,
  validatePolicyDocument,
} from '../src/index.js';
import { NOW, policy } from './fixtures.js';

// Tetto dei compiti proposti dal CEO (puntata 62, Prompt 2; regola 6): tre al giorno, proposto e applicato comunque.
// T03: un agente non alza un tetto; T11: oltre il tetto la proposta si scarta, mai in coda.

const owner = { kind: 'owner', userId: 'u-1' } as const;
const agent = { kind: 'agent', agentKey: 'ceo' } as const;

const request = (overrides: Partial<PolicyChangeRequest>): PolicyChangeRequest => ({
  current: policy([], 4),
  expectedVersion: 4,
  actor: owner,
  command: { kind: 'set_daily_task_proposal_cap', cap: 2 },
  reason: 'Motivo',
  evidence: null,
  now: NOW,
  knownAgentKeys: ['ceo'],
  ...overrides,
});

const withLimits = (limits: PolicyDocument['limits'], version = 4) => ({ version, document: { capabilities: [], limits } });

describe('tetto dei compiti proposti nella policy', () => {
  it('senza il campo vale il proposto, 3; un valore valido vale com’è', () => {
    expect(PROPOSED_DAILY_TASK_PROPOSAL_CAP).toBe(3);
    expect(dailyTaskProposalCapOf({ capabilities: [] })).toEqual({ cap: 3, proposed: true });
    expect(dailyTaskProposalCapOf(null)).toEqual({ cap: 3, proposed: true });
    expect(dailyTaskProposalCapOf({ capabilities: [], limits: { dailyTaskProposalCap: 7 } })).toEqual({ cap: 7, proposed: false });
    expect(dailyTaskProposalCapOf({ capabilities: [], limits: { dailyTaskProposalCap: 99 } })).toEqual({ cap: 3, proposed: true });
  });

  it('limiti 1–20, interi; fuori il documento non è valido', () => {
    expect([DAILY_TASK_PROPOSAL_CAP_MIN, DAILY_TASK_PROPOSAL_CAP_MAX]).toEqual([1, 20]);
    expect(validatePolicyDocument({ capabilities: [], limits: { dailyTaskProposalCap: 1 } }).ok).toBe(true);
    expect(validatePolicyDocument({ capabilities: [], limits: { dailyTaskProposalCap: 20, dailyInitiativeCap: 3 } }).ok).toBe(true);
    for (const bad of [0, 21, 2.5, '3', null, -1]) {
      const result = validatePolicyDocument({ capabilities: [], limits: { dailyTaskProposalCap: bad } });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues[0]?.path).toBe('$.limits.dailyTaskProposalCap');
    }
  });
});

describe('modifiche del tetto', () => {
  it('abbassare è una restrizione, ammessa anche a un agente', () => {
    const plan = planPolicyChange(request({ actor: agent, command: { kind: 'set_daily_task_proposal_cap', cap: 1 } }));
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.changeKind).toBe('restriction');
      expect(plan.document.limits).toEqual({ dailyTaskProposalCap: 1 });
    }
  });

  it('alzare è un allentamento: solo il proprietario e con le evidenze (T03)', () => {
    const up = { kind: 'set_daily_task_proposal_cap', cap: 6 } as const;
    expect(planPolicyChange(request({ actor: agent, command: up, evidence: 'Prove' }))).toMatchObject({ ok: false, code: 'POLICY_LOOSENING_FORBIDDEN' });
    expect(planPolicyChange(request({ command: up }))).toMatchObject({ ok: false, code: 'POLICY_EVIDENCE_REQUIRED' });
    const plan = planPolicyChange(request({ command: up, evidence: 'Proposte utili per due settimane' }));
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.changeKind).toBe('loosening');
      expect(plan.classification.loosenings).toEqual(['tetto dei compiti proposti dal CEO al giorno: 3 → 6']);
    }
  });

  it('fissare il proposto (da assente a 3) è una scelta del proprietario', () => {
    const fix = { kind: 'set_daily_task_proposal_cap', cap: 3 } as const;
    expect(planPolicyChange(request({ actor: agent, command: fix }))).toMatchObject({ ok: false, code: 'POLICY_LOOSENING_FORBIDDEN' });
    const plan = planPolicyChange(request({ command: fix, evidence: 'Approvato' }));
    expect(plan.ok).toBe(true);
    if (plan.ok) expect(plan.classification.loosenings).toEqual(['tetto dei compiti proposti dal CEO al giorno: 3 fissato (prima proposto)']);
  });

  it('stesso tetto ⇒ nessuna modifica; fuori dai limiti ⇒ POLICY_INVALID; gli altri tetti restano', () => {
    expect(planPolicyChange(request({ current: withLimits({ dailyTaskProposalCap: 2 }) }))).toMatchObject({ ok: false, code: 'POLICY_NO_CHANGE' });
    expect(planPolicyChange(request({ command: { kind: 'set_daily_task_proposal_cap', cap: 21 } }))).toMatchObject({ ok: false, code: 'POLICY_INVALID' });
    expect(planPolicyChange(request({ command: { kind: 'set_daily_task_proposal_cap', cap: 0 } }))).toMatchObject({ ok: false, code: 'POLICY_INVALID' });
    const plan = planPolicyChange(request({ current: withLimits({ dailyInitiativeCap: 2 }), command: { kind: 'set_daily_task_proposal_cap', cap: 1 } }));
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.document.limits).toEqual({ dailyInitiativeCap: 2, dailyTaskProposalCap: 1 });
      expect(dailyInitiativeCapOf(plan.document)).toEqual({ cap: 2, proposed: false });
    }
  });
});

describe('decisione sul tetto (T11)', () => {
  it('sotto il tetto passa, al tetto si scarta con i numeri', () => {
    expect(decideTaskProposal({ createdToday: 2, cap: 3 })).toEqual({ kind: 'allowed' });
    expect(decideTaskProposal({ createdToday: 3, cap: 3 })).toEqual({ kind: 'cap_reached', cap: 3, used: 3 });
    expect(decideTaskProposal({ createdToday: 5, cap: 3 })).toEqual({ kind: 'cap_reached', cap: 3, used: 5 });
  });

  it('tetto o conteggio non validi ⇒ errore, mai un via libera', () => {
    expect(() => decideTaskProposal({ createdToday: 0, cap: 0 })).toThrow();
    expect(() => decideTaskProposal({ createdToday: 0, cap: 21 })).toThrow();
    expect(() => decideTaskProposal({ createdToday: -1, cap: 3 })).toThrow();
    expect(() => decideTaskProposal({ createdToday: 1.5, cap: 3 })).toThrow();
  });
});
