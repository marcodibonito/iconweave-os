import { describe, expect, it } from 'vitest';
import {
  AGENT_BUDGET_AGENT_KEYS,
  AGENT_BUDGET_NOTICE_NAMES,
  agentBudgetAllows,
  agentBudgetNoticeText,
  agentBudgetNotificationKey,
  agentBudgetStatus,
  BUDGET_DENY_CODES,
  type BudgetLimits,
  checkAgentBudgetLimit,
  decideBudget,
  DEFAULT_NOTIFICATION_SETTINGS,
  HEARTBEAT_SKIP_CODES,
  isAgentBudgetAgentKey,
  messageContent,
  NOTIFICATION_KIND_GROUP,
  NOTIFICATION_LINK_PATH,
  type NotificationFacts,
  notificationText,
  parseClockTime,
  parseEurAmount,
  planNotifications,
  romeInstant,
} from '../src/index.js';

// Tetto di spesa mensile per agente (puntata 86): regole pure. Prima i tetti generali, poi quello dell'agente; il tetto
// dell'agente non allarga mai quello generale; 0 ferma l'agente anche a prezzo zero; null lascia solo il generale.

const eur = parseEurAmount;
const limits: BudgetLimits = {
  versionId: '11111111-1111-4111-8111-111111111111',
  version: 1,
  monthlyEur: eur('100.00'),
  dailyEur: eur('50.00'),
  perCallEur: eur('10.00'),
  usdEurRate: 920_000n,
  alertThresholds: [50, 80],
};
const cost = (value: string) => ({ ok: true as const, reservationEur: eur(value), inputTokens: 1, outputTokens: 1 });
const committed = { month: 0n, day: 0n };

describe('decisione con il tetto dell’agente', () => {
  it('il codice nuovo è tra i rifiuti del tetto, dopo quelli generali', () => {
    expect(BUDGET_DENY_CODES).toContain('BUDGET_AGENT_MONTH_EXCEEDED');
    expect(BUDGET_DENY_CODES.indexOf('BUDGET_AGENT_MONTH_EXCEEDED')).toBeGreaterThan(BUDGET_DENY_CODES.indexOf('BUDGET_DAY_EXCEEDED'));
  });

  it('senza tetto proprio (null o assente) decide solo il generale', () => {
    expect(decideBudget({ limits, cost: cost('9.00'), committed }).allowed).toBe(true);
    expect(decideBudget({ limits, cost: cost('9.00'), committed, agent: null }).allowed).toBe(true);
    expect(decideBudget({ limits, cost: cost('9.00'), committed, agent: { limitEur: null, committedEur: eur('1000') } }).allowed).toBe(true);
  });

  it('oltre il residuo dell’agente ⇒ BUDGET_AGENT_MONTH_EXCEEDED; uguale al residuo ⇒ ammessa', () => {
    const agent = { limitEur: eur('5.00'), committedEur: eur('3.00') };
    expect(decideBudget({ limits, cost: cost('2.00'), committed, agent })).toMatchObject({ allowed: true, reservationEur: eur('2.00') });
    expect(decideBudget({ limits, cost: cost('2.01'), committed, agent })).toMatchObject({ allowed: false, code: 'BUDGET_AGENT_MONTH_EXCEEDED' });
  });

  it('i tetti generali vengono prima: un tetto dell’agente più alto non allarga mai il generale', () => {
    const agent = { limitEur: eur('1000.00'), committedEur: 0n };
    expect(decideBudget({ limits, cost: cost('10.01'), committed, agent })).toMatchObject({ code: 'BUDGET_CALL_EXCEEDED' });
    expect(decideBudget({ limits, cost: cost('5.00'), committed: { month: eur('96.00'), day: 0n }, agent })).toMatchObject({ code: 'BUDGET_MONTH_EXCEEDED' });
    expect(decideBudget({ limits, cost: cost('5.00'), committed: { month: 0n, day: eur('46.00') }, agent })).toMatchObject({ code: 'BUDGET_DAY_EXCEEDED' });
    // agente fermo e mese generale superato: vince il generale (ordine fisso)
    expect(
      decideBudget({ limits, cost: cost('5.00'), committed: { month: eur('96.00'), day: 0n }, agent: { limitEur: 0n, committedEur: 0n } }),
    ).toMatchObject({ code: 'BUDGET_MONTH_EXCEEDED' });
  });

  it('tetto zero ferma l’agente anche con una prenotazione zero; senza tetto generale resta BUDGET_NOT_SET', () => {
    const stopped = { limitEur: 0n, committedEur: 0n };
    expect(decideBudget({ limits, cost: cost('0'), committed, agent: stopped })).toMatchObject({ allowed: false, code: 'BUDGET_AGENT_MONTH_EXCEEDED', reservationEur: 0n });
    expect(decideBudget({ limits, cost: cost('0'), committed, agent: null })).toMatchObject({ allowed: true, reservationEur: 0n });
    expect(decideBudget({ limits: null, cost: null, committed, agent: stopped })).toMatchObject({ code: 'BUDGET_NOT_SET' });
  });

  it('agentBudgetAllows: null ⇒ sì; zero ⇒ no; esatto in decimillesimi', () => {
    expect(agentBudgetAllows(null, eur('1000'))).toBe(true);
    expect(agentBudgetAllows({ limitEur: null, committedEur: 0n }, eur('1000'))).toBe(true);
    expect(agentBudgetAllows({ limitEur: 0n, committedEur: 0n }, 0n)).toBe(false);
    expect(agentBudgetAllows({ limitEur: eur('1.00'), committedEur: eur('0.9999') }, 1n)).toBe(true);
    expect(agentBudgetAllows({ limitEur: eur('1.00'), committedEur: eur('0.9999') }, 2n)).toBe(false);
  });
});

describe('valori e stato del tetto dell’agente', () => {
  it('importo con al più due decimali, tra 0 e un milione; null = nessun tetto proprio', () => {
    expect(checkAgentBudgetLimit(null)).toEqual({ ok: true, limitEur: null });
    expect(checkAgentBudgetLimit('0')).toEqual({ ok: true, limitEur: 0n });
    expect(checkAgentBudgetLimit(' 30.5 ')).toEqual({ ok: true, limitEur: eur('30.50') });
    expect(checkAgentBudgetLimit('1000000.00')).toMatchObject({ ok: true });
    for (const bad of ['1000000.01', '1.234', '-1', 'abc', '', '1,5']) expect(checkAgentBudgetLimit(bad).ok, bad).toBe(false);
  });

  it('stato: residuo, percentuale per difetto, soglie 80 e 100, fermo', () => {
    expect(agentBudgetStatus({ limitEur: null, committedEur: eur('5') })).toEqual({ remainingEur: null, percent: null, crossed: [], blocked: false });
    expect(agentBudgetStatus({ limitEur: 0n, committedEur: 0n })).toMatchObject({ percent: null, crossed: [], blocked: true });
    expect(agentBudgetStatus({ limitEur: eur('20.00'), committedEur: eur('15.99') })).toMatchObject({ percent: 79, crossed: [], blocked: false });
    expect(agentBudgetStatus({ limitEur: eur('20.00'), committedEur: eur('16.00') })).toMatchObject({ percent: 80, crossed: [80], blocked: false });
    expect(agentBudgetStatus({ limitEur: eur('20.00'), committedEur: eur('20.00') })).toMatchObject({
      remainingEur: 0n,
      percent: 100,
      crossed: [80, 100],
      blocked: true,
    });
  });

  it('chiavi degli agenti, chiave dell’avviso e motivo di salto del battito', () => {
    expect(AGENT_BUDGET_AGENT_KEYS).toEqual(['ceo', 'cfo', 'cmo', 'cto', 'rnd']);
    expect(isAgentBudgetAgentKey('cfo')).toBe(true);
    expect(isAgentBudgetAgentKey('benchmark')).toBe(false);
    expect(isAgentBudgetAgentKey(undefined)).toBe(false);
    expect(agentBudgetNotificationKey('2026-12', 'cfo', 80, 'v1')).toBe('agent-budget:2026-12:cfo:80:v1');
    expect(HEARTBEAT_SKIP_CODES).toContain('AGENT_BUDGET_REACHED');
    expect(Object.keys(AGENT_BUDGET_NOTICE_NAMES).sort()).toEqual([...AGENT_BUDGET_AGENT_KEYS].sort());
  });
});

describe('avvisi del tetto dell’agente', () => {
  const V = '22222222-2222-4222-8222-222222222222';
  const noFacts: NotificationFacts = { pendingApprovalIds: [], uncertainActions: [], failedRuns: [], emergencyStopEvents: [], digest: null };
  const noon = romeInstant('2026-12-10', parseClockTime('12:00') as number);
  const agent = (agentKey: string, crossed: number[]) => ({ agentKey, versionId: V, month: '2026-12', committedEur: '16.5000', limitEur: '20.00', crossed });

  it('gruppo della spesa dei modelli, link alla pagina della spesa', () => {
    expect(NOTIFICATION_KIND_GROUP.agent_budget_threshold).toBe('model_budget');
    expect(NOTIFICATION_LINK_PATH.agent_budget_threshold).toBe('/impostazioni/modelli/spesa');
  });

  it('uno per mese, agente, soglia e versione; ripetibile; spento con il gruppo; agenti fuori elenco ignorati', () => {
    const facts = { ...noFacts, agentBudgets: [agent('cfo', [80, 100]), agent('benchmark', [80])] };
    const drafts = planNotifications({ facts, existingKeys: new Set(), settings: DEFAULT_NOTIFICATION_SETTINGS, now: noon });
    expect(drafts.map((d) => [d.kind, d.key, d.subjectId, d.status, d.agentBudget?.threshold, d.agentBudget?.agentKey])).toEqual([
      ['agent_budget_threshold', `agent-budget:2026-12:cfo:80:${V}`, V, 'pending', 80, 'cfo'],
      ['agent_budget_threshold', `agent-budget:2026-12:cfo:100:${V}`, V, 'pending', 100, 'cfo'],
    ]);
    expect(planNotifications({ facts, existingKeys: new Set(drafts.map((d) => d.key)), settings: DEFAULT_NOTIFICATION_SETTINGS, now: noon })).toEqual([]);
    const off = { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: { ...DEFAULT_NOTIFICATION_SETTINGS.enabled, model_budget: false } };
    expect(planNotifications({ facts, existingKeys: new Set(), settings: off, now: noon }).every((d) => d.status === 'skipped')).toBe(true);
    // di notte aspetta la fine del silenzio
    const night = romeInstant('2026-12-10', parseClockTime('23:00') as number);
    const [late] = planNotifications({ facts, existingKeys: new Set(), settings: DEFAULT_NOTIFICATION_SETTINGS, now: night });
    expect(late?.dueAt.toISOString()).toBe(romeInstant('2026-12-11', parseClockTime('07:00') as number).toISOString());
  });

  it('messaggio: una riga per agente con la soglia più alta, nome fisso, importi, link; mai testo del modello', () => {
    const numbers = (agentKey: string, threshold: number) => ({ month: '2026-12', agentKey, threshold, committedEur: '16.5012', limitEur: '20.00' });
    const content = messageContent([
      { kind: 'agent_budget_threshold', subjectId: V, digest: null, agentBudget: numbers('rnd', 80) },
      { kind: 'agent_budget_threshold', subjectId: V, digest: null, agentBudget: numbers('cfo', 80) },
      { kind: 'agent_budget_threshold', subjectId: V, digest: null, agentBudget: numbers('cfo', 100) },
      { kind: 'agent_budget_threshold', subjectId: V, digest: null, agentBudget: null },
    ]);
    expect(content.lines).toEqual([]);
    expect(notificationText(content, 'https://os.example.it')).toBe(
      'Iconweave OS\n' +
        'Spesa dei modelli del CFO: tetto del mese 2026-12 raggiunto (16,51 € su 20,00 €). Le sue nuove chiamate a pagamento sono ferme, gli altri agenti continuano. https://os.example.it/impostazioni/modelli/spesa\n' +
        "Spesa dei modelli dell'R&D: superato l'80% del suo tetto del mese 2026-12 (16,51 € su 20,00 €). https://os.example.it/impostazioni/modelli/spesa",
    );
    expect(agentBudgetNoticeText(numbers('ceo', 80))).toBe("Spesa dei modelli del CEO: superato l'80% del suo tetto del mese 2026-12 (16,51 € su 20,00 €).");
  });
});
