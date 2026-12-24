import { describe, expect, it } from 'vitest';
import {
  type BudgetLimits,
  decideReportSpending,
  findModelTask,
  maxCallCostEur,
  type ModelCallDecision,
  type ModelCandidate,
  type ModelTask,
  reportSpendingCostEur,
} from '../src/index.js';

// Spesa di un rapporto prima di chiederlo (puntate 95 e 111): voci nell'ordine della porta, principale e poi riserva,
// basta una che ci sta; nessuna ⇒ il motivo della prima; tetto del compito delegato sulla voce che ci sta; tetto
// dell'agente a zero ⇒ sempre fermo; nessuna voce ammessa ⇒ non è un motivo di spesa.

const REQUEST = { inputBytes: 40_000, messageCount: 1, maxOutputTokens: 4096 };
const RATE = 920_000n;
const PRIMARY = { id: 'cara', route: 'anthropic_bedrock', inputPricePerMTok: '5', outputPricePerMTok: '25', priceCurrency: 'USD' };
const FALLBACK = { id: 'economica', route: 'anthropic_bedrock', inputPricePerMTok: '0.1', outputPricePerMTok: '0.5', priceCurrency: 'USD' };
const costOf = (entry: typeof PRIMARY): bigint => {
  const cost = maxCallCostEur(entry, REQUEST, RATE);
  if (!cost.ok) throw new Error('costo non calcolato');
  return cost.reservationEur;
};
const P = costOf(PRIMARY);
const F = costOf(FALLBACK);

const limits = (perCallEur: bigint, fields: Partial<BudgetLimits> = {}): BudgetLimits => ({
  versionId: 'v',
  version: 1,
  monthlyEur: 1_000_000n,
  dailyEur: 1_000_000n,
  perCallEur,
  usdEurRate: RATE,
  alertThresholds: [],
  ...fields,
});

const candidate = (entryId: string, attempt: 1 | 2): ModelCandidate => ({
  role: attempt === 1 ? 'primary' : 'fallback',
  attempt,
  entryId,
  route: 'anthropic_bedrock',
  modelId: 'eu.anthropic.claude-opus-5-5',
  routeConfig: { awsRegion: 'eu-west-1' },
  region: 'eu',
  forcedBy: null,
});
const allowed = (withFallback: boolean): ModelCallDecision => ({
  allowed: true,
  task: findModelTask('cto.task_update') as ModelTask,
  assignmentId: 'a',
  effort: 'medium',
  candidates: withFallback ? [candidate('cara', 1), candidate('economica', 2)] : [candidate('cara', 1)],
  rejected: [],
});
const spending = (input: Partial<Parameters<typeof decideReportSpending>[0]> = {}) =>
  decideReportSpending({
    decision: allowed(true),
    entries: [PRIMARY, FALLBACK],
    request: REQUEST,
    limits: limits(1_000_000n),
    committed: { month: 0n, day: 0n },
    agent: null,
    ...input,
  });

describe('spesa di un rapporto: principale e poi riserva', () => {
  it('le due voci hanno costi diversi (premessa delle prove)', () => {
    expect(P).toBeGreaterThan(F);
  });

  it('entrambe ci stanno ⇒ la principale', () => {
    expect(spending()).toEqual({ status: 'fits', entryId: 'cara', attempt: 1, reservationEur: P });
  });

  it('principale oltre il tetto per chiamata e riserva dentro ⇒ la riserva', () => {
    expect(spending({ limits: limits(P - 1n) })).toEqual({ status: 'fits', entryId: 'economica', attempt: 2, reservationEur: F });
  });

  it('entrambe oltre ⇒ il motivo della principale, con il suo costo per la stima', () => {
    const result = spending({ limits: limits(F - 1n) });
    expect(result).toEqual({ status: 'blocked', code: 'CALL_BUDGET_EXCEEDED', reservationEur: P });
    expect(reportSpendingCostEur(result)).toBe(P);
  });

  it('il motivo è della prima anche se la seconda ha un motivo diverso', () => {
    // La principale non regge il giorno, la riserva non regge il tetto dell'agente.
    const result = spending({
      limits: limits(1_000_000n, { dailyEur: P + F }),
      committed: { month: 0n, day: F + 1n },
      agent: { limitEur: F * 10n, committedEur: F * 10n - F + 1n },
    });
    expect(result).toMatchObject({ status: 'blocked', code: 'BUDGET_EXHAUSTED' });
  });

  it('senza riserva tutto come prima: la sola principale', () => {
    expect(spending({ decision: allowed(false), limits: limits(P - 1n) })).toMatchObject({ status: 'blocked', code: 'CALL_BUDGET_EXCEEDED' });
    expect(spending({ decision: allowed(false) })).toMatchObject({ status: 'fits', entryId: 'cara' });
  });

  it('compito delegato: il tetto del compito si guarda sulla voce che ci sta', () => {
    expect(spending({ taskCap: { capEur: F, committedEur: 0n } })).toEqual({ status: 'fits', entryId: 'economica', attempt: 2, reservationEur: F });
    expect(spending({ taskCap: { capEur: F - 1n, committedEur: 0n } })).toEqual({ status: 'blocked', code: 'TASK_BUDGET_REACHED', reservationEur: P });
    // Prima i tetti generali: principale oltre per chiamata, riserva oltre il tetto del compito ⇒ il motivo della principale.
    expect(spending({ limits: limits(P - 1n), taskCap: { capEur: F - 1n, committedEur: 0n } })).toMatchObject({ code: 'CALL_BUDGET_EXCEEDED' });
  });

  it('tetto dell’agente a zero ⇒ sempre AGENT_BUDGET_REACHED, anche se una voce costa zero', () => {
    const zero = { limitEur: 0n, committedEur: 0n };
    expect(spending({ agent: zero })).toEqual({ status: 'blocked', code: 'AGENT_BUDGET_REACHED', reservationEur: P });
    const free = { ...FALLBACK, inputPricePerMTok: '0', outputPricePerMTok: '0' };
    expect(spending({ agent: zero, entries: [PRIMARY, free], limits: limits(P - 1n) })).toMatchObject({ code: 'AGENT_BUDGET_REACHED' });
    expect(spending({ agent: zero, decision: { allowed: false, code: 'MODEL_DATA_CLASS_DENIED', task: null, rejected: [] } })).toEqual({
      status: 'blocked',
      code: 'AGENT_BUDGET_REACHED',
      reservationEur: null,
    });
  });

  it('nessuna voce ammessa ⇒ non è un motivo di spesa, con l’agente fermo detto a parte', () => {
    const denied: ModelCallDecision = { allowed: false, code: 'MODEL_NOT_ASSIGNED', task: null, rejected: [] };
    expect(spending({ decision: denied })).toEqual({ status: 'not_admitted', code: 'MODEL_NOT_ASSIGNED', agentStopped: false });
    expect(spending({ decision: denied, agent: { limitEur: 100n, committedEur: 101n } })).toEqual({
      status: 'not_admitted',
      code: 'MODEL_NOT_ASSIGNED',
      agentStopped: true,
    });
    expect(reportSpendingCostEur(spending({ decision: denied }))).toBeNull();
  });
});
