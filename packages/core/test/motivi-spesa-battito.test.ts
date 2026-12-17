import { describe, expect, it } from 'vitest';
import {
  BUDGET_DENY_CODES,
  type BudgetDenyCode,
  type BudgetLimits,
  decideBudget,
  HEARTBEAT_SKIP_RESOLVER,
  heartbeatBudgetSkipCode,
  type HeartbeatSkipCode,
  maxCallCostEur,
  type MaxCostResult,
  parseEurAmount,
} from '../src/index.js';

// Motivi della spesa nei salti del battito (puntata 94): il rifiuto di `decideBudget` tradotto nel motivo, distinguendo
// ciò che si scioglie da solo da ciò che chiede il proprietario. `decideBudget` non cambia: qui lo si usa com'è.

const eur = parseEurAmount;
const limits: BudgetLimits = {
  versionId: '11111111-1111-4111-8111-111111111111',
  version: 1,
  monthlyEur: eur('100.00'),
  dailyEur: eur('50.00'),
  perCallEur: eur('10.00'),
  usdEurRate: 920_000n,
  alertThresholds: [],
};
const cost = (value: string): MaxCostResult => ({ ok: true, reservationEur: eur(value), inputTokens: 1, outputTokens: 1 });
const none = { month: 0n, day: 0n };
type Agent = { limitEur: bigint | null; committedEur: bigint } | null;

/** Decisione vera e poi motivo, come fa il giro del battito; null se la chiamata è ammessa. */
function skipOf(input: { cost: MaxCostResult; committed?: { month: bigint; day: bigint }; agent?: Agent; limits?: BudgetLimits | null }): HeartbeatSkipCode | null {
  const agent = input.agent ?? null;
  const decision = decideBudget({ limits: input.limits === undefined ? limits : input.limits, cost: input.cost, committed: input.committed ?? none, agent });
  return decision.allowed ? null : heartbeatBudgetSkipCode({ code: decision.code, reservationEur: decision.reservationEur, agentLimitEur: agent?.limitEur ?? null });
}

describe('dal rifiuto del tetto al motivo del salto', () => {
  it('ogni codice di rifiuto ha il suo motivo', () => {
    const expected: Record<BudgetDenyCode, HeartbeatSkipCode> = {
      BUDGET_NOT_SET: 'BUDGET_NOT_SET',
      BUDGET_CURRENCY_UNSUPPORTED: 'COST_NOT_COMPUTABLE',
      BUDGET_COST_UNBOUNDED: 'COST_NOT_COMPUTABLE',
      BUDGET_CALL_EXCEEDED: 'CALL_BUDGET_EXCEEDED',
      BUDGET_MONTH_EXCEEDED: 'BUDGET_EXHAUSTED',
      BUDGET_DAY_EXCEEDED: 'BUDGET_EXHAUSTED',
      BUDGET_AGENT_MONTH_EXCEEDED: 'AGENT_BUDGET_REACHED',
    };
    for (const code of BUDGET_DENY_CODES) expect(heartbeatBudgetSkipCode({ code, reservationEur: null, agentLimitEur: null }), code).toBe(expected[code]);
  });

  it('per chiamata: uguale al tetto ci sta, un centesimo in più no', () => {
    expect(skipOf({ cost: cost('10.00') })).toBeNull();
    expect(skipOf({ cost: cost('10.01') })).toBe('CALL_BUDGET_EXCEEDED');
    // Anche con il mese già pieno resta il motivo che aspettando non passa.
    expect(skipOf({ cost: cost('10.01'), committed: { month: eur('100'), day: eur('50') } })).toBe('CALL_BUDGET_EXCEEDED');
  });

  it('mese e giorno consumati: si sciolgono da soli', () => {
    expect(skipOf({ cost: cost('1.00'), committed: { month: eur('99.50'), day: 0n } })).toBe('BUDGET_EXHAUSTED');
    expect(skipOf({ cost: cost('1.00'), committed: { month: eur('49.50'), day: eur('49.50') } })).toBe('BUDGET_EXHAUSTED');
    expect(skipOf({ cost: cost('1.00'), limits: null })).toBe('BUDGET_NOT_SET');
  });

  it('tetto dell’agente: troppo basso solo se la sola prenotazione lo supera e il tetto è maggiore di zero', () => {
    const agent = (limit: string, committed = '0') => ({ limitEur: eur(limit), committedEur: eur(committed) });
    expect(skipOf({ cost: cost('2.00'), agent: agent('2.00') })).toBeNull();
    // Prenotazione uguale al tetto: a inizio mese ci starebbe, quindi il tetto è solo consumato.
    expect(skipOf({ cost: cost('2.00'), agent: agent('2.00', '0.0001') })).toBe('AGENT_BUDGET_REACHED');
    expect(skipOf({ cost: cost('2.00'), agent: agent('1.99') })).toBe('AGENT_BUDGET_TOO_LOW');
    expect(skipOf({ cost: cost('2.00'), agent: agent('1.99', '1.99') })).toBe('AGENT_BUDGET_TOO_LOW');
    // A zero è una scelta del proprietario: nessun avviso.
    expect(skipOf({ cost: cost('2.00'), agent: agent('0') })).toBe('AGENT_BUDGET_REACHED');
    // I tetti generali restano prima di quello dell'agente.
    expect(skipOf({ cost: cost('2.00'), committed: { month: eur('99'), day: 0n }, agent: agent('1.99') })).toBe('BUDGET_EXHAUSTED');
  });

  it('voce a prezzo zero: ammessa, salvo il tetto dell’agente a zero o già superato, mai «troppo basso»', () => {
    expect(skipOf({ cost: cost('0'), agent: { limitEur: eur('0.01'), committedEur: 0n } })).toBeNull();
    expect(skipOf({ cost: cost('0'), agent: { limitEur: 0n, committedEur: 0n } })).toBe('AGENT_BUDGET_REACHED');
    expect(skipOf({ cost: cost('0'), agent: { limitEur: eur('1.00'), committedEur: eur('2.00') } })).toBe('AGENT_BUDGET_REACHED');
  });

  it('costo non calcolabile dalle voci vere: strada senza tetto d’uscita, valuta senza cambio', () => {
    const request = { inputBytes: 1000, messageCount: 1, maxOutputTokens: 1000 };
    const priced = (route: string, output: string, currency: string) =>
      maxCallCostEur({ route, inputPricePerMTok: '1', outputPricePerMTok: output, priceCurrency: currency }, request, limits.usdEurRate);
    expect(skipOf({ cost: priced('openai_chatgpt', '10', 'USD') })).toBe('COST_NOT_COMPUTABLE');
    expect(skipOf({ cost: priced('openai_chatgpt', '0', 'USD') })).toBeNull();
    expect(skipOf({ cost: priced('openai', '10', 'GBP') })).toBe('COST_NOT_COMPUTABLE');
  });

  it('avvisano i tre motivi che aspettando non passano, gli altri della spesa no', () => {
    for (const code of ['COST_NOT_COMPUTABLE', 'CALL_BUDGET_EXCEEDED', 'AGENT_BUDGET_TOO_LOW'] as const) expect(HEARTBEAT_SKIP_RESOLVER[code], code).toBe('owner');
    for (const code of ['BUDGET_EXHAUSTED', 'AGENT_BUDGET_REACHED'] as const) expect(HEARTBEAT_SKIP_RESOLVER[code], code).toBe('other');
  });
});
