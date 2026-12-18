import { AGENT_BUDGET_AGENT_KEY_VALUES } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { DEMO_AGENT_BUDGETS } from '../app/anteprima-stile/agent-budget-preview-data';
import { agentBudgetLimitInput, agentBudgetSpec } from './agent-budget-forms';
import {
  aboveGeneralWarning,
  AGENT_BUDGET_AGENT_NAME,
  AGENT_BUDGET_OUTCOMES,
  agentBudgetAgentOf,
  agentBudgetConfirmText,
  agentBudgetLine,
  agentBudgetState,
  agentBudgetSummaryText,
  agentBudgetWatch,
  isAgentBudgetOutcome,
} from './agent-budget-labels';
import { HEARTBEAT_SKIP_TEXT } from './agent-task-labels';
import { blockerReason } from './commercial-chain-labels';
import { BUDGET_DENY_FIX, BUDGET_DENY_TEXT, BUDGET_DENY_TITLE } from './model-budget-labels';
import { SKIP_TEXT } from './report-schedule-labels';

// Tetto per agente (puntata 86): stati, conferma, avvisi e righe di Home e Impostazioni, solo dai dati dell'API.

const rows = DEMO_AGENT_BUDGETS.agents;
const row = (key: string) => rows.find((r) => r.agentKey === key) ?? (rows[0] as (typeof rows)[number]);

describe('parole del tetto per agente', () => {
  it('un nome per ogni agente; preposizione giusta per l’R&D', () => {
    expect(Object.keys(AGENT_BUDGET_AGENT_NAME)).toEqual([...AGENT_BUDGET_AGENT_KEY_VALUES]);
    expect(agentBudgetAgentOf('cfo')).toBe('del CFO');
    expect(agentBudgetAgentOf('rnd')).toBe('dell’R&D');
  });

  it('stato in parole: entro, oltre l’80%, tetto raggiunto, fermo a zero, nessun tetto proprio', () => {
    expect(agentBudgetState(row('ceo'))).toEqual({ label: 'Entro il tetto', tone: 'success' });
    expect(agentBudgetState(row('cfo'))).toEqual({ label: 'Oltre l’80%', tone: 'warning' });
    expect(agentBudgetState(row('cmo'))).toEqual({ label: 'Tetto raggiunto: chiamate ferme', tone: 'danger' });
    expect(agentBudgetState(row('cto'))).toEqual({ label: 'Fermo: tetto zero', tone: 'danger' });
    expect(agentBudgetState(row('rnd'))).toEqual({ label: 'Nessun tetto proprio', tone: 'neutral' });
    expect(agentBudgetLine(row('cfo'))).toBe('16,50 € su 20,00 € (82%)');
    expect(agentBudgetLine(row('rnd'))).toBe('2,50 € impegnati');
  });

  it('conferma: sale, scende, nasce, si toglie, resta; zero ferma; oltre il generale è un avviso', () => {
    expect(agentBudgetConfirmText('cfo', '20.00', '25', '120.00')).toMatch(/^Alzi il tetto del CFO da 20,00 € a 25,00 € al mese: è un allentamento\. Confermi\?$/);
    expect(agentBudgetConfirmText('cfo', '20.00', '10', '120.00')).toMatch(/^Abbassi il tetto del CFO/);
    expect(agentBudgetConfirmText('rnd', null, '10', '120.00')).toMatch(/^Dai all’R&D un tetto proprio di 10,00 €/);
    expect(agentBudgetConfirmText('cfo', '20.00', null, '120.00')).toMatch(/^Togli il tetto proprio del CFO \(era 20,00 €\)/);
    expect(agentBudgetConfirmText('cfo', '20.00', '20', '120.00')).toMatch(/resta 20,00 €/);
    expect(agentBudgetConfirmText('cfo', '20.00', '0', '120.00')).toMatch(/Con 0 il CFO si ferma/);
    expect(agentBudgetConfirmText('cfo', null, '500', '120.00')).toMatch(/supera quello generale del mese \(120,00 €\)/);
    expect(agentBudgetConfirmText('cfo', null, 'abc', '120.00')).toBeNull();
    expect(aboveGeneralWarning('100', '120.00')).toBeNull();
    expect(aboveGeneralWarning('100', null)).toBeNull();
  });

  it('Home: agenti dall’80% o fermi; nessuno ⇒ nessuna riga. Impostazioni: quanti con un tetto e quanti fermi', () => {
    expect(agentBudgetWatch(DEMO_AGENT_BUDGETS)).toEqual({
      title: 'Modelli: alcuni agenti hanno raggiunto il loro tetto',
      detail: 'CFO all’82%, CMO fermo, CTO fermo',
      tone: 'danger',
      meta: 'Le loro chiamate a pagamento sono ferme, gli altri agenti continuano',
    });
    expect(agentBudgetWatch({ agents: [row('ceo'), row('rnd')] })).toBeNull();
    expect(agentBudgetWatch({ agents: [row('cfo')] })).toMatchObject({ tone: 'warning', title: 'Modelli: un agente vicino al suo tetto' });
    const at = (percent: number) => agentBudgetWatch({ agents: [{ ...row('cfo'), blocked: false, percent }] })?.detail;
    expect([at(80), at(90), at(81), at(99)]).toEqual(['CFO all’80%', 'CFO al 90%', 'CFO all’81%', 'CFO al 99%']);
    expect(agentBudgetWatch({ agents: [{ ...row('cfo'), blocked: false, percent: 85 }, { ...row('ceo'), blocked: false, percent: 90 }] }))
      .toMatchObject({ title: 'Modelli: alcuni agenti vicini al loro tetto', meta: 'Al tetto le loro chiamate si fermano' });
    expect(agentBudgetSummaryText(DEMO_AGENT_BUDGETS)).toBe('4 agenti con un tetto proprio, 2 fermi');
    expect(agentBudgetSummaryText({ agents: [row('rnd')] })).toBeNull();
  });

  it('esiti noti soltanto', () => {
    expect(isAgentBudgetOutcome('tetto-agente-salvato')).toBe(true);
    expect(isAgentBudgetOutcome('<script>')).toBe(false);
    expect(Object.keys(AGENT_BUDGET_OUTCOMES)).toEqual(['tetto-agente-salvato', 'tetto-agente-in-conflitto']);
  });

  it('il codice nuovo e i salti sono detti in parole ovunque, con il rimando alla sezione', () => {
    expect(BUDGET_DENY_TEXT.BUDGET_AGENT_MONTH_EXCEEDED).toMatch(/tetto del mese dell’agente/);
    expect(BUDGET_DENY_TITLE.BUDGET_AGENT_MONTH_EXCEEDED).toBe('Tetto dell’agente raggiunto');
    expect(BUDGET_DENY_FIX.BUDGET_AGENT_MONTH_EXCEEDED).toMatch(/Gli altri agenti continuano/);
    expect(HEARTBEAT_SKIP_TEXT.AGENT_BUDGET_REACHED).toMatchObject({ links: [{ href: '/impostazioni/modelli/spesa#tetto-agenti' }] });
    expect(SKIP_TEXT.AGENT_BUDGET_REACHED.reason).toMatch(/tetto del mese dell’agente/);
    const reason = blockerReason('BUDGET_AGENT_MONTH_EXCEEDED', { steps: [], runningChainId: null, agentsOverBudget: ['cfo', 'rnd'] });
    expect(reason.text).toMatch(/CFO, R&D/);
    expect(reason.links[0]?.href).toBe('/impostazioni/modelli/spesa#tetto-agenti');
  });
});

describe('modulo del tetto per agente', () => {
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [name, value] of Object.entries(fields)) data.set(name, value);
    return data;
  };

  it('importo in formato italiano o col punto; la casella «nessun tetto proprio» manda null', () => {
    expect(agentBudgetSpec.read(form({ expectedVersion: '2', monthlyLimitEur: '1.234,50', reason: 'Motivo' }))).toEqual({
      expectedVersion: 2,
      monthlyLimitEur: '1234.50',
      reason: 'Motivo',
    });
    expect(agentBudgetLimitInput(form({ noLimit: 'on', monthlyLimitEur: '30' }))).toBeNull();
    expect(agentBudgetSpec.schema.safeParse(agentBudgetSpec.read(form({ expectedVersion: 'x', monthlyLimitEur: '30', reason: 'M' }))).success).toBe(false);
    expect(agentBudgetSpec.schema.safeParse(agentBudgetSpec.read(form({ expectedVersion: '0', monthlyLimitEur: '', reason: 'M' }))).success).toBe(false);
    expect(agentBudgetSpec.schema.safeParse(agentBudgetSpec.read(form({ expectedVersion: '0', noLimit: 'on', reason: 'M' }))).success).toBe(true);
  });
});
