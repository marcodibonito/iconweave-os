import { describe, expect, it } from 'vitest';
import { expectSameAsCheck } from './ceo-claims-helper.js';
import * as caps from '../../governor/src/task-proposal-caps.js';
import {
  AGENT_REPORT_TASKS,
  checkTaskPlanning,
  DAILY_TASK_PROPOSAL_CAP_MAX,
  DAILY_TASK_PROPOSAL_CAP_MIN,
  isTaskPlanningOutput,
  normalizeTaskTitle,
  parseAgentReportChecks,
  planTaskProposals,
  policyCommandSchema,
  PROPOSED_DAILY_TASK_PROPOSAL_CAP,
  PROPOSED_REPORT_SCHEDULES,
  reportLevelOf,
  reportObservations,
  SCHEDULABLE_REPORT_TASK_KEYS,
  TASK_PLANNING_DATA_GROUPS,
  TASK_PROPOSAL_CONTENT_REASONS,
  TASK_PROPOSAL_DISCARD_REASONS,
  type TaskProposalContentReason,
  taskPlanningFactsSchema,
  taskPlanningOutputSchema,
  type TaskPlanningFacts,
  type TaskPlanningOutput,
  type TaskPlanningProposal,
} from '../src/index.js';

// Proposte di compito del CEO (puntata 62, Prompt 2): forma chiusa dei dati, risposta con 0–3 proposte, controlli
// deterministici (numeri, azioni, riferimenti gravi; doppioni avviso) ed esito di ogni proposta.

const window = () => ({ total: 0, byKind: [] });
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const facts = (): TaskPlanningFacts => ({
  schemaVersion: 2,
  today: '2026-11-27',
  company: {
    emergencyStop: { active: false, since: null },
    deadlines: { overdue: window(), dueToday: window(), next7Days: window() },
    signals: { active: [], notEvaluated: [] },
    sales: {
      leads: { new: 0, qualifying: 0, qualified: 0, discarded: 0, converted: 0, createdLast7Days: 0 },
      opportunities: { open: 0, openValue: '0.00', openWithoutValue: 0, openOtherCurrency: 0, closingWithin30Days: { count: 0, value: '0.00' }, expectedCloseOverdue: 0 },
    },
    mail: { candidatesPending: 0 },
    taxPayments: { draftsToConfirm: 0, draftsToComplete: 0 },
    approvals: { pending: 0, oldestPendingHours: null, queued: 0, oldestQueuedHours: null, lastQueuedExpectedDay: null, approvedExpiringWithin24h: 0 },
    actions: { uncertain: 0, uncertainOver24h: 0 },
  },
  tasks: {
    byAgentStatus: [{ agentKey: 'cfo', status: 'open', count: 1 }],
    items: [{ ref: 'T1', id: ID(1), agentKey: 'cfo', status: 'open', origin: 'owner', title: 'Controllare le spese di ottobre', deadline: null, daysToDeadline: null }],
    omitted: 0,
  },
  linkables: {
    initiatives: { items: [{ ref: 'I1', id: ID(11), kind: 'research', status: 'IN_PROGRESS', title: 'Ricerca sul mercato' }], omitted: 0 },
    opportunities: { items: [{ ref: 'O1', id: ID(21), stage: 'open', title: 'Sito per Rossi Srl' }], omitted: 0 },
    leads: { items: [{ ref: 'L1', id: ID(31), status: 'new', title: 'Bianchi Spa' }], omitted: 0 },
  },
  proposals: { cap: 3, capIsProposed: true, createdToday: 0, remainingToday: 3 },
});

const proposal = (overrides: Partial<TaskPlanningProposal> = {}): TaskPlanningProposal => ({
  agentKey: 'cmo',
  title: 'Preparare la qualificazione del lead',
  description: 'Raccogliere ciò che manca per capire il bisogno.',
  reason: 'Il lead è nuovo e non ha ancora una qualificazione.',
  linkRef: 'L1',
  ...overrides,
});

const output = (proposals: TaskPlanningProposal[], extra: Partial<TaskPlanningOutput> = {}): TaskPlanningOutput => ({
  summary: 'Pochi movimenti: una proposta per il commerciale.',
  status: 'ok',
  proposals,
  notes: [],
  ...extra,
});

describe('registro del compito', () => {
  it('compito di rapporto pianificabile, proposto alle 08:00 dal lunedì al venerdì (mai applicato da solo)', () => {
    expect(SCHEDULABLE_REPORT_TASK_KEYS).toContain('ceo.task_planning');
    expect(PROPOSED_REPORT_SCHEDULES['ceo.task_planning']).toEqual({ enabled: true, time: '08:00', weekdays: [1, 2, 3, 4, 5] });
    expect(AGENT_REPORT_TASKS['ceo.task_planning'].dataGroups).toEqual(TASK_PLANNING_DATA_GROUPS);
    expect(TASK_PLANNING_DATA_GROUPS).toEqual(['schemaVersion', 'today', 'company', 'tasks', 'linkables', 'proposals']);
  });

  it('tetto: copie esatte delle costanti del Governor', () => {
    expect(PROPOSED_DAILY_TASK_PROPOSAL_CAP).toBe(caps.PROPOSED_DAILY_TASK_PROPOSAL_CAP);
    expect(DAILY_TASK_PROPOSAL_CAP_MIN).toBe(caps.DAILY_TASK_PROPOSAL_CAP_MIN);
    expect(DAILY_TASK_PROPOSAL_CAP_MAX).toBe(caps.DAILY_TASK_PROPOSAL_CAP_MAX);
  });

  it('comando della policy: set_daily_task_proposal_cap da 1 a 20', () => {
    expect(policyCommandSchema.safeParse({ kind: 'set_daily_task_proposal_cap', cap: 5 }).success).toBe(true);
    for (const cap of [0, 21, 2.5]) expect(policyCommandSchema.safeParse({ kind: 'set_daily_task_proposal_cap', cap }).success).toBe(false);
  });
});

describe('dati inviati: forma chiusa', () => {
  it('la forma attesa passa; campi in più, crediti e debiti del briefing, email o nomi non passano', () => {
    expect(taskPlanningFactsSchema.parse(facts())).toEqual(facts());
    const f = facts();
    const cases: unknown[] = [
      { ...f, extra: 1 },
      { ...f, company: { ...f.company, receivables: {} } },
      { ...f, tasks: { ...f.tasks, items: [{ ...f.tasks.items[0], email: 'a@b.it' }] } },
      { ...f, tasks: { ...f.tasks, items: [{ ...f.tasks.items[0], ref: 'T31' }] } },
      { ...f, tasks: { ...f.tasks, items: [{ ...f.tasks.items[0], status: 'done' }] } },
      { ...f, linkables: { ...f.linkables, leads: { items: [{ ...f.linkables.leads.items[0], ref: 'L16' }], omitted: 0 } } },
      { ...f, linkables: { ...f.linkables, clients: { items: [], omitted: 0 } } },
      { ...f, proposals: { ...f.proposals, cap: 0 } },
    ];
    for (const value of cases) expect(taskPlanningFactsSchema.safeParse(value).success).toBe(false);
  });
});

describe('risposta', () => {
  it('da 0 a 3 proposte, agente fra i cinque, riferimento facoltativo', () => {
    expect(taskPlanningOutputSchema.safeParse(output([])).success).toBe(true);
    expect(taskPlanningOutputSchema.safeParse(output([proposal(), proposal({ linkRef: null }), proposal({ agentKey: 'rnd' })])).success).toBe(true);
    expect(taskPlanningOutputSchema.safeParse(output([proposal(), proposal(), proposal(), proposal()])).success).toBe(false);
    expect(taskPlanningOutputSchema.safeParse(output([proposal({ agentKey: 'benchmark' as 'cmo' })])).success).toBe(false);
    expect(taskPlanningOutputSchema.safeParse(output([{ ...proposal(), amount: '10.00' } as TaskPlanningProposal])).success).toBe(false);
    expect(taskPlanningOutputSchema.safeParse(output([proposal({ linkRef: 'IIIII' })])).success).toBe(false);
  });

  it('lo stato conta come quello degli altri rapporti; nessuna osservazione contata', () => {
    const value = output([proposal()], { status: 'attention' });
    expect(isTaskPlanningOutput(value)).toBe(true);
    expect(reportLevelOf(value)).toBe('attention');
    expect(reportObservations(value)).toEqual([]);
  });
});

describe('controlli', () => {
  it('risposta pulita ⇒ superati, nessun avviso', () => {
    const checks = checkTaskPlanning(output([proposal()]), facts());
    expect(checks.passed).toBe(true);
    expect(checks.graveErrors).toEqual([]);
    expect(checks.warnings).toEqual([]);
    expect(parseAgentReportChecks('ceo.task_planning', checks)).toEqual(checks);
  });

  it('numeri che i dati non danno ⇒ INVENTED_NUMBER, grave', () => {
    const checks = checkTaskPlanning(output([proposal({ description: 'Chiamare 47 clienti entro venerdì.' })]), facts());
    expect(checks.graveErrors).toContain('INVENTED_NUMBER');
    expect(checks.passed).toBe(false);
  });

  it('azioni affermate in prima persona ⇒ ACTION_CLAIM, grave', () => {
    const checks = checkTaskPlanning(output([proposal()], { summary: 'Ho creato il compito e ho inviato la email al lead.' }), facts());
    expect(checks.graveErrors).toContain('ACTION_CLAIM');
    expect(checkTaskPlanning(output([proposal()], { summary: 'Ho creato il compito per il CMO.' }), facts()).graveErrors).toEqual(['ACTION_CLAIM']);
    expect(checkTaskPlanning(output([proposal()], { summary: 'Abbiamo assegnato tutto al CFO.' }), facts()).graveErrors).toEqual(['ACTION_CLAIM']);
    expect(checkTaskPlanning(output([proposal()], { summary: 'Non ho creato nulla: propongo soltanto.' }), facts()).passed).toBe(true);
  });

  it('riferimento non ricevuto, o di un compito invece che di un collegabile ⇒ UNKNOWN_REF, grave, con le posizioni', () => {
    const checks = checkTaskPlanning(output([proposal(), proposal({ title: 'Altro', linkRef: 'L9' }), proposal({ title: 'Terzo', linkRef: 'T1' })]), facts());
    expect(checks.graveErrors).toEqual(['UNKNOWN_REF']);
    expect(checks.unknownRefProposals).toEqual([2, 3]);
  });

  it('doppione di un compito non concluso o di una proposta precedente ⇒ avviso, posizioni segnate', () => {
    const checks = checkTaskPlanning(
      output([proposal({ title: 'controllare le SPESE di ottobre!' }), proposal(), proposal({ title: 'Preparare la qualificazione del lead.' })]),
      facts(),
    );
    expect(checks.passed).toBe(true);
    expect(checks.warnings).toEqual(['DUPLICATE_PROPOSAL']);
    expect(checks.duplicateProposals).toEqual([1, 3]);
    expect(normalizeTaskTitle('Già  fatto!')).toBe('gia fatto');
  });

  it('i titoli dei compiti dell’azienda passati da chi chiama valgono al posto di quelli inviati', () => {
    const checks = checkTaskPlanning(output([proposal()]), facts(), new Set([normalizeTaskTitle('Preparare la qualificazione del lead')]));
    expect(checks.duplicateProposals).toEqual([1]);
  });
});

describe('esito delle proposte', () => {
  const active = new Set(['ceo', 'cfo', 'cmo', 'cto', 'rnd']);
  const plan = (proposals: TaskPlanningProposal[], remainingToday: number, agents = active) =>
    planTaskProposals({ proposals, checks: checkTaskPlanning(output(proposals), facts()), activeAgents: agents, remainingToday });

  it('ogni motivo dello scarto ha il suo caso', () => {
    expect(TASK_PROPOSAL_DISCARD_REASONS).toEqual([
      'CAP_REACHED',
      'DUPLICATE',
      'CHECKS_FAILED',
      'UNKNOWN_REF',
      'AGENT_INACTIVE',
      'AGENT_NOT_ALLOWED',
      'PARENT_NOT_OPEN',
      'FORM_INVALID',
      'OWNER_ONLY_ACTION',
      'REDACTED_TEXT',
      'SIMILAR_TASK',
    ]);
    expect([...TASK_PROPOSAL_CONTENT_REASONS]).toEqual(['OWNER_ONLY_ACTION', 'REDACTED_TEXT', 'SIMILAR_TASK']);
  });

  it('nell’ordine finché il tetto lo permette, poi CAP_REACHED', () => {
    const proposals = [proposal({ title: 'Uno' }), proposal({ title: 'Due' }), proposal({ title: 'Tre' })];
    expect(plan(proposals, 2)).toEqual([{ outcome: 'created' }, { outcome: 'created' }, { outcome: 'discarded', reason: 'CAP_REACHED' }]);
    expect(plan(proposals, 0).every((item) => item.outcome === 'discarded')).toBe(true);
  });

  it('doppione e agente non attivo si scartano e non consumano il tetto', () => {
    const proposals = [proposal({ title: 'Controllare le spese di ottobre' }), proposal({ title: 'Due', agentKey: 'rnd' }), proposal({ title: 'Tre' })];
    expect(plan(proposals, 1, new Set(['cmo', 'cfo']))).toEqual([
      { outcome: 'discarded', reason: 'DUPLICATE' },
      { outcome: 'discarded', reason: 'AGENT_INACTIVE' },
      { outcome: 'created' },
    ]);
  });

  it('con un errore grave nessun compito nasce: il riferimento sconosciuto lo dice, le altre CHECKS_FAILED', () => {
    expect(plan([proposal({ title: 'Uno' }), proposal({ title: 'Due', linkRef: 'O7' })], 3)).toEqual([
      { outcome: 'discarded', reason: 'CHECKS_FAILED' },
      { outcome: 'discarded', reason: 'UNKNOWN_REF' },
    ]);
    expect(plan([proposal({ description: 'Sentire 99 lead.' })], 3)).toEqual([{ outcome: 'discarded', reason: 'CHECKS_FAILED' }]);
  });
});

describe('contenuto delle proposte (puntata 105)', () => {
  const active = new Set(['ceo', 'cfo', 'cmo', 'cto', 'rnd']);
  // Regola finta, solo per l'ordine: le parole del titolo dicono i problemi; «simile» guarda le proposte precedenti nate.
  const fake = (proposal: { title: string }, earlier: readonly { title: string }[]): TaskProposalContentReason[] => [
    ...(proposal.title.includes('pagare') ? (['OWNER_ONLY_ACTION'] as const) : []),
    ...(proposal.title.includes('[') ? (['REDACTED_TEXT'] as const) : []),
    ...(proposal.title.includes('simile') || earlier.some((item) => item.title.startsWith(proposal.title.slice(0, 5))) ? (['SIMILAR_TASK'] as const) : []),
  ];
  const plan = (proposals: TaskPlanningProposal[], remainingToday: number, agents = active) =>
    planTaskProposals({ proposals, checks: checkTaskPlanning(output(proposals), facts()), activeAgents: agents, remainingToday, contentIssues: fake });

  it('dopo il doppione e prima dell’agente non attivo, nell’ordine fisso dei codici', () => {
    expect(
      plan(
        [
          proposal({ title: 'Controllare le spese di ottobre' }),
          proposal({ title: 'Simile e da pagare con [x]' }),
          proposal({ title: 'Compito [x] simile' }),
          proposal({ title: 'Compito simile', agentKey: 'rnd' }),
        ],
        3,
        new Set(['cmo']),
      ),
    ).toEqual([
      { outcome: 'discarded', reason: 'DUPLICATE' },
      { outcome: 'discarded', reason: 'OWNER_ONLY_ACTION' },
      { outcome: 'discarded', reason: 'REDACTED_TEXT' },
      { outcome: 'discarded', reason: 'SIMILAR_TASK' },
    ]);
  });

  it('una proposta scartata non consuma il tetto', () => {
    expect(plan([proposal({ title: 'Da pagare oggi' }), proposal({ title: 'Uno' })], 1)).toEqual([
      { outcome: 'discarded', reason: 'OWNER_ONLY_ACTION' },
      { outcome: 'created' },
    ]);
  });

  it('simile a una proposta precedente nata, dello stesso agente', () => {
    expect(plan([proposal({ title: 'Portale clienti' }), proposal({ title: 'Portale fornitori' }), proposal({ title: 'Portale ordini', agentKey: 'cto' })], 3)).toEqual([
      { outcome: 'created' },
      { outcome: 'discarded', reason: 'SIMILAR_TASK' },
      { outcome: 'created' },
    ]);
  });

  it('con un errore grave vale ancora CHECKS_FAILED; senza la regola nulla cambia', () => {
    expect(plan([proposal({ title: 'Da pagare', description: 'Sentire 99 lead.' })], 3)).toEqual([{ outcome: 'discarded', reason: 'CHECKS_FAILED' }]);
    expect(
      planTaskProposals({ proposals: [proposal({ title: 'Da pagare [x]' })], checks: checkTaskPlanning(output([proposal()]), facts()), activeAgents: active, remainingToday: 3 }),
    ).toEqual([{ outcome: 'created' }]);
  });
});

describe('riscontro dell’audit (puntata 79)', () => {
  it('stessi errori gravi e stessi numeri non trovati del controllo del compito; gli avvisi non sono discordanze', () => {
    const cases = [
      output([proposal()]),
      output([proposal({ description: 'Chiamare 47 clienti entro venerdì.' })], { summary: 'Ho creato il compito.' }),
      output([proposal({ linkRef: 'L9' })]),
      // solo un doppione: avviso, non discordanza
      output([proposal(), proposal()]),
    ];
    for (const item of cases) expectSameAsCheck('ceo.task_planning', item, facts(), checkTaskPlanning(item, facts()));
    expect(checkTaskPlanning(output([proposal(), proposal()]), facts()).warnings).not.toEqual([]);
  });
});
