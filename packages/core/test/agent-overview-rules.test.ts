import { describe, expect, it } from 'vitest';
import {
  AGENT_OVERVIEW_AGENT_KEYS,
  AGENT_OVERVIEW_BUDGET_NEAR_PERCENT,
  AGENT_OVERVIEW_DEPARTMENTS,
  AGENT_OVERVIEW_MESSAGE_WAITING_HOURS,
  AGENT_OVERVIEW_QUIET_SKIP_CODES,
  AGENT_OVERVIEW_SIGNALS,
  AGENT_TASK_AGENT_KEYS,
  type AgentOverviewSignalFacts,
  agentOverviewSignals,
  HEARTBEAT_SKIP_CODES,
} from '../src/index.js';

// Segnali dell'organigramma (puntata 89): insieme chiuso, ordine fisso, nessun segnale senza un fatto che lo regga.

const EUR = 10_000n;
const calm = (over: Partial<AgentOverviewSignalFacts> = {}): AgentOverviewSignalFacts => ({
  agentKey: 'cfo',
  active: true,
  hasModel: true,
  budgetLimitEur: null,
  budgetCommittedEur: 0n,
  blockedTasks: 0,
  messagesWaitingOverThreshold: 0,
  proposalsToDecide: 0,
  closuresToDecide: 0,
  questionsToAnswer: 0,
  heartbeatSkips: [],
  delegationStates: [],
  ...over,
});

describe('segnali dell’organigramma', () => {
  it('agenti e reparti sono quelli del registro, il CEO in cima', () => {
    expect(AGENT_OVERVIEW_AGENT_KEYS).toEqual(AGENT_TASK_AGENT_KEYS);
    expect(AGENT_OVERVIEW_AGENT_KEYS[0]).toBe('ceo');
    expect(AGENT_OVERVIEW_DEPARTMENTS).toEqual(['cfo', 'cmo', 'cto', 'rnd']);
  });

  it('soglie proposte: 24 ore per i messaggi, 80% per il tetto', () => {
    expect(AGENT_OVERVIEW_MESSAGE_WAITING_HOURS).toBe(24);
    expect(AGENT_OVERVIEW_BUDGET_NEAR_PERCENT).toBe(80);
  });

  it('nessun fatto ⇒ nessun segnale', () => {
    expect(agentOverviewSignals(calm())).toEqual([]);
    expect(agentOverviewSignals(calm({ agentKey: 'ceo' }))).toEqual([]);
  });

  it('tutti i fatti insieme ⇒ i segnali nell’ordine fisso, senza ripetizioni', () => {
    const signals = agentOverviewSignals(
      calm({
        agentKey: 'ceo',
        active: false,
        hasModel: false,
        budgetLimitEur: 10n * EUR,
        budgetCommittedEur: 10n * EUR,
        blockedTasks: 2,
        messagesWaitingOverThreshold: 1,
        proposalsToDecide: 3,
        closuresToDecide: 1,
        questionsToAnswer: 2,
        heartbeatSkips: [{ code: 'MODEL_NOT_ASSIGNED', count: 2 }],
        delegationStates: ['DELEGATION_EXPIRED', 'DELEGATION_SUSPENDED', 'DELEGATION_SUSPENDED'],
      }),
    );
    expect(signals).toEqual([
      'AGENT_INACTIVE',
      'NO_MODEL',
      'BUDGET_STOPPED',
      'TASKS_BLOCKED',
      'MESSAGES_WAITING_24H',
      'PROPOSALS_TO_DECIDE',
      'CLOSURES_TO_DECIDE',
      'QUESTIONS_TO_ANSWER',
      'HEARTBEAT_SKIPPING',
      'DELEGATION_SUSPENDED',
      'DELEGATION_EXPIRED',
    ]);
    expect(signals.every((signal) => AGENT_OVERVIEW_SIGNALS.includes(signal))).toBe(true);
  });

  it('tetto: fermo al 100% o con tetto zero, vicino dall’80%, nulla sotto o senza tetto proprio', () => {
    expect(agentOverviewSignals(calm({ budgetLimitEur: 0n }))).toEqual(['BUDGET_STOPPED']);
    expect(agentOverviewSignals(calm({ budgetLimitEur: 10n * EUR, budgetCommittedEur: 10n * EUR }))).toEqual(['BUDGET_STOPPED']);
    expect(agentOverviewSignals(calm({ budgetLimitEur: 10n * EUR, budgetCommittedEur: 8n * EUR }))).toEqual(['BUDGET_NEAR']);
    expect(agentOverviewSignals(calm({ budgetLimitEur: 10n * EUR, budgetCommittedEur: 8n * EUR - 1n }))).toEqual([]);
    expect(agentOverviewSignals(calm({ budgetLimitEur: null, budgetCommittedEur: 999n * EUR }))).toEqual([]);
  });

  it('le proposte da decidere contano solo per il CEO', () => {
    expect(agentOverviewSignals(calm({ proposalsToDecide: 2 }))).toEqual([]);
    expect(agentOverviewSignals(calm({ agentKey: 'ceo', proposalsToDecide: 2 }))).toEqual(['PROPOSALS_TO_DECIDE']);
  });

  it('le chiusure proposte contano per ogni agente', () => {
    for (const agentKey of AGENT_OVERVIEW_AGENT_KEYS) expect(agentOverviewSignals(calm({ agentKey, closuresToDecide: 1 }))).toEqual(['CLOSURES_TO_DECIDE']);
  });

  it('le domande a cui rispondere contano per ogni agente', () => {
    for (const agentKey of AGENT_OVERVIEW_AGENT_KEYS) expect(agentOverviewSignals(calm({ agentKey, questionsToAnswer: 1 }))).toEqual(['QUESTIONS_TO_ANSWER']);
  });

  it('battito: «nulla di nuovo», «aggiornamento in corso», «chiusura proposta in attesa» e «domande senza risposta» non sono un segnale, gli altri motivi sì', () => {
    expect(AGENT_OVERVIEW_QUIET_SKIP_CODES.every((code) => (HEARTBEAT_SKIP_CODES as readonly string[]).includes(code))).toBe(true);
    expect(agentOverviewSignals(calm({ heartbeatSkips: [{ code: 'NOTHING_NEW', count: 4 }, { code: 'UPDATE_PENDING', count: 1 }, { code: 'CLOSURE_PENDING', count: 1 }, { code: 'QUESTIONS_PENDING', count: 1 }] }))).toEqual([]);
    for (const code of HEARTBEAT_SKIP_CODES.filter((c) => !AGENT_OVERVIEW_QUIET_SKIP_CODES.includes(c))) {
      expect(agentOverviewSignals(calm({ heartbeatSkips: [{ code, count: 1 }] }))).toEqual(['HEARTBEAT_SKIPPING']);
    }
    expect(agentOverviewSignals(calm({ heartbeatSkips: [{ code: 'AGENT_BUDGET_REACHED', count: 0 }] }))).toEqual([]);
  });

  it('deleghe: solo sospesa e scaduta sono segnali; in regola o altri motivi no', () => {
    expect(agentOverviewSignals(calm({ delegationStates: [null, 'GATE_MISSING', 'STOP_RULE_REACHED'] }))).toEqual([]);
    expect(agentOverviewSignals(calm({ delegationStates: ['DELEGATION_SUSPENDED'] }))).toEqual(['DELEGATION_SUSPENDED']);
    expect(agentOverviewSignals(calm({ delegationStates: ['DELEGATION_EXPIRED'] }))).toEqual(['DELEGATION_EXPIRED']);
  });

  it('i codici non contengono parole di giudizio', () => {
    for (const signal of AGENT_OVERVIEW_SIGNALS) expect(signal).not.toMatch(/GOOD|BAD|POOR|SLOW|LAZY|PASS|FAIL/);
  });
});
