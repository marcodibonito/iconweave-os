import { describe, expect, it } from 'vitest';
import { expectSameAsCheck } from './ceo-claims-helper.js';
import {
  AGENT_REPORT_ORIGINS,
  AGENT_REPORT_TASKS,
  AGENT_TASK_STATUSES,
  AGENT_TASK_UPDATE_TASK_KEYS,
  HEARTBEAT_INTERVAL_VALUES,
  HEARTBEAT_SKIP_CODE_VALUES,
  REPORT_SUBJECT_FIELD,
  agentReportCreateSchema,
  agentTaskCreateSchema,
  agentTaskHeartbeatUpdateSchema,
  agentTaskTransitionSchema,
  agentTaskUpdateFactsSchema,
  agentTaskUpdateOutputSchema,
  agentTaskUpdateSchema,
  checkAgentTaskUpdate,
  parseAgentReportChecks,
  parseAgentReportOutput,
  reportLevelOf,
  reportObservations,
  reportSubjectKind,
  type AgentTaskUpdateFacts,
  type AgentTaskUpdateOutput,
} from '../src/index.js';

const id = '7d4f0c1e-1111-4222-8333-944455556666';
const other = '7d4f0c1e-1111-4222-8333-944455557777';

const facts: AgentTaskUpdateFacts = {
  schemaVersion: 1,
  today: '2026-11-27',
  agentKey: 'cfo',
  task: {
    version: 3,
    origin: 'owner',
    status: 'in_progress',
    title: 'Controllare le spese di ottobre',
    description: 'Guardare le 12 uscite da classificare',
    deadline: '2026-12-04',
    daysToDeadline: 7,
    createdOn: '2026-11-20',
  },
  spending: { maxCostEur: '5.0000', chargedEur: '0.4200', reservedEur: '0.0000', reached: false },
  notes: { total: 1, items: [{ ref: 'N1', at: '2026-11-26T09:00:00.000Z', text: 'Partire dalle commissioni' }] },
  updates: { total: 0, items: [] },
  link: null,
};

const output: AgentTaskUpdateOutput = {
  summary: 'Il compito è in corso, mancano 7 giorni alla scadenza.',
  progress: 'Restano le 12 uscite da classificare.',
  nextStep: 'Propongo di partire dalle commissioni, come chiede la nota N1.',
  questions: ['Le commissioni vanno tutte nella stessa categoria?'],
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'Il lavoro va avanti.',
};

describe('compiti: forme delle richieste', () => {
  it('nuovo compito: battito spento per difetto, origine mai dichiarata, al più un collegamento', () => {
    const parsed = agentTaskCreateSchema.parse({ agentKey: 'cfo', title: ' Spese ', description: 'Controllo' });
    expect(parsed).toMatchObject({ agentKey: 'cfo', title: 'Spese', heartbeatEnabled: false });
    expect(agentTaskCreateSchema.safeParse({ agentKey: 'cfo', title: 'x', description: 'y', origin: 'ceo' }).success).toBe(false);
    expect(agentTaskCreateSchema.safeParse({ agentKey: 'notifier', title: 'x', description: 'y' }).success).toBe(false);
    const two = agentTaskCreateSchema.safeParse({ agentKey: 'cfo', title: 'x', description: 'y', leadId: id, clientId: other });
    expect(two.success).toBe(false);
    expect(two.error?.issues[0]?.path).toEqual(['clientId']);
    expect(agentTaskCreateSchema.safeParse({ agentKey: 'cfo', title: 'x', description: 'y', maxCostEur: '0.00' }).success).toBe(false);
  });

  it('modifica: versione attesa obbligatoria; null toglie un collegamento', () => {
    expect(agentTaskUpdateSchema.safeParse({ title: 'x' }).success).toBe(false);
    expect(agentTaskUpdateSchema.parse({ expectedVersion: 2, leadId: null })).toMatchObject({ leadId: null });
  });

  it('cambio di stato con motivo facoltativo nella forma', () => {
    expect(agentTaskTransitionSchema.parse({ to: 'blocked', expectedVersion: 1, reason: 'Aspetto' })).toMatchObject({ reason: 'Aspetto' });
    expect(agentTaskTransitionSchema.safeParse({ to: 'archived', expectedVersion: 1 }).success).toBe(false);
  });

  it('battito: acceso solo con un intervallo, motivo obbligatorio, nessun intervallo predefinito', () => {
    expect(agentTaskHeartbeatUpdateSchema.safeParse({ expectedVersion: 0, enabled: true, interval: null, reason: 'x' }).error?.issues[0]?.path).toEqual(['interval']);
    expect(agentTaskHeartbeatUpdateSchema.safeParse({ expectedVersion: 0, enabled: false, interval: null, reason: '' }).success).toBe(false);
    expect(agentTaskHeartbeatUpdateSchema.parse({ expectedVersion: 0, enabled: true, interval: '1h', reason: 'Prova' })).toMatchObject({ interval: '1h' });
    expect(agentTaskHeartbeatUpdateSchema.safeParse({ expectedVersion: 0, enabled: true, interval: '45m', reason: 'x' }).success).toBe(false);
  });

  it('liste chiuse uguali a quelle di core e del database', () => {
    expect([...AGENT_TASK_STATUSES]).toEqual(['proposed', 'open', 'in_progress', 'blocked', 'done', 'rejected', 'cancelled']);
    expect([...HEARTBEAT_INTERVAL_VALUES]).toEqual(['15m', '30m', '1h', '2h', '4h', '6h', '12h', '24h']);
    expect([...HEARTBEAT_SKIP_CODE_VALUES]).toEqual([
      'EMERGENCY_STOP', 'DELEGATION_NOT_VALID', 'BUDGET_NOT_SET', 'BUDGET_EXHAUSTED', 'AGENT_MISSING', 'MODEL_NOT_ASSIGNED', 'TASK_BUDGET_REACHED', 'UPDATE_PENDING', 'NOTHING_NEW',
    ]);
    expect([...AGENT_REPORT_ORIGINS]).toEqual(['manual', 'scheduled', 'heartbeat']);
  });
});

describe('aggiornamento sul compito: registro dei rapporti', () => {
  it('cinque compiti con il compito per soggetto', () => {
    for (const key of AGENT_TASK_UPDATE_TASK_KEYS) {
      expect(reportSubjectKind(key)).toBe('agent_task');
      expect(AGENT_REPORT_TASKS[key].factsSchema).toBe(agentTaskUpdateFactsSchema);
    }
    expect(REPORT_SUBJECT_FIELD.agent_task).toBe('agentTaskId');
    expect(agentReportCreateSchema.parse({ taskKey: 'cfo.task_update', agentTaskId: id })).toMatchObject({ agentTaskId: id });
  });

  it('i dati hanno forma chiusa', () => {
    expect(agentTaskUpdateFactsSchema.parse(facts)).toEqual(facts);
    expect(agentTaskUpdateFactsSchema.safeParse({ ...facts, task: { ...facts.task, email: 'a@b.it' } }).success).toBe(false);
    expect(agentTaskUpdateFactsSchema.safeParse({ ...facts, extra: 1 }).success).toBe(false);
  });

  it('risposta: stato suggerito chiuso, niente HTML; letta come rapporto con soggetto', () => {
    expect(agentTaskUpdateOutputSchema.parse(output)).toEqual(output);
    expect(agentTaskUpdateOutputSchema.safeParse({ ...output, suggestedStatus: 'done' }).success).toBe(false);
    expect(agentTaskUpdateOutputSchema.safeParse({ ...output, summary: '<b>x</b>' }).success).toBe(false);
    const parsed = parseAgentReportOutput('cfo.task_update', output);
    expect(parsed).toEqual(output);
    expect(parsed ? reportLevelOf(parsed) : 'x').toBeNull();
    expect(parsed ? reportObservations(parsed) : null).toEqual([]);
  });

  it('controlli: numeri dei dati e azioni negate passano', () => {
    const checks = checkAgentTaskUpdate(output, facts);
    expect(checks.passed).toBe(true);
    expect(parseAgentReportChecks('cfo.task_update', checks)).toEqual(checks);
  });

  it('controlli: numero inventato e azione affermata sono gravi', () => {
    const bad = { ...output, progress: 'Ho inviato 30 solleciti.', nextStep: 'Non ho inviato nulla.' };
    const checks = checkAgentTaskUpdate(bad, facts);
    expect(checks.passed).toBe(false);
    expect(checks.graveErrors).toEqual(['INVENTED_NUMBER', 'ACTION_CLAIM']);
    expect(checks.results.find((r) => r.check === 'numbers')?.details).toEqual(['30']);
    expect(checks.results.find((r) => r.check === 'actions')?.details).toEqual(['Ho inviato']);
  });
});

describe('compiti dell’aggiornamento nel registro dei modelli', () => {
  it('i cinque `<agente>.task_update` sono tra i compiti dei modelli (assegnazioni e forzature)', async () => {
    const { MODEL_TASK_KEYS, AGENT_TASK_UPDATE_TASK_KEYS } = await import('../src/index.js');
    for (const key of AGENT_TASK_UPDATE_TASK_KEYS) expect(MODEL_TASK_KEYS).toContain(key);
  });
});

describe('riscontro dell’audit (puntata 79)', () => {
  it('stessi errori gravi e stessi numeri non trovati del controllo del compito; gli avvisi non sono discordanze', () => {
    const bad = { ...output, summary: 'Ho inviato 30 email.' };
    for (const item of [output, bad]) expectSameAsCheck('ceo.task_update', item, facts, checkAgentTaskUpdate(item, facts));
  });
});
