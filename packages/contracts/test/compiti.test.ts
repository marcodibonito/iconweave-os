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
  agentTaskAcceptSchema,
  agentTaskUpdateFactsV1Schema,
  agentTaskUpdateStoredFactsSchema,
  agentTaskUpdateStoredOutputSchema,
  type AgentTaskUpdateOutput,
} from '../src/index.js';

const id = '7d4f0c1e-1111-4222-8333-944455556666';
const other = '7d4f0c1e-1111-4222-8333-944455557777';

const noteId = '7d4f0c1e-1111-4222-8333-944455558888';
const facts: AgentTaskUpdateFacts = {
  schemaVersion: 5,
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
    mayProposeEmail: false,
  },
  spending: { maxCostEur: '5.0000', chargedEur: '0.4200', reservedEur: '0.0000', reached: false },
  messages: {
    total: 1,
    waiting: 0,
    items: [
      { ref: 'M1', noteId, at: '2026-11-26T09:00:00.000Z', text: 'Partire dalle commissioni', replyTo: null, repliesToOlderUpdate: false, expectsAnswer: false, answered: false, declinesClosure: false },
    ],
  },
  updates: { total: 0, items: [] },
  link: null,
  emailRecipients: { fingerprint: null, items: [] },
  subtasks: { canPropose: false, proposalsRemainingToday: null, parent: null, children: { total: 0, items: [] } },
};

const output: AgentTaskUpdateOutput = {
  summary: 'Il compito è in corso, mancano 7 giorni alla scadenza.',
  progress: 'Restano le 12 uscite da classificare.',
  nextStep: 'Propongo di partire dalle commissioni, come chiede la nota N1.',
  questions: ['Le commissioni vanno tutte nella stessa categoria?'],
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'Il lavoro va avanti.',
  closure: null,
  proposedEmail: null,
  replies: [],
  proposedSubtasks: [],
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
      'EMERGENCY_STOP', 'DELEGATION_NOT_VALID', 'BUDGET_NOT_SET', 'COST_NOT_COMPUTABLE', 'CALL_BUDGET_EXCEEDED', 'BUDGET_EXHAUSTED', 'AGENT_BUDGET_TOO_LOW', 'AGENT_BUDGET_REACHED',
      'AGENT_MISSING', 'MODEL_NOT_ASSIGNED', 'TASK_BUDGET_REACHED', 'UPDATE_PENDING', 'CLOSURE_PENDING', 'QUESTIONS_PENDING', 'UPDATES_FAILING', 'NOTHING_NEW',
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

const V2_NOTES = { total: 1, items: [{ ref: 'N1', at: '2026-11-26T09:00:00.000Z', text: 'Partire dalle commissioni' }] };

describe('email proposta dall’agente (puntata 85)', () => {
  const fingerprint = 'a'.repeat(64);
  const withRecipients: AgentTaskUpdateFacts = {
    ...facts,
    task: { ...facts.task, mayProposeEmail: true },
    link: { kind: 'lead', title: 'Lead' },
    emailRecipients: { fingerprint, items: [{ ref: 'R1', role: 'email del lead' }] },
  };
  const email = {
    recipientRef: 'R1',
    subject: 'Qualche informazione in più',
    body: 'Buongiorno,\nci può dire quando è disponibile per una breve chiamata?\n\nIl team commerciale',
    reason: 'Servono informazioni per andare avanti.',
  };

  it('permesso spento per difetto; si sceglie alla creazione, alla modifica e accettando', () => {
    expect(agentTaskCreateSchema.parse({ agentKey: 'cmo', title: 'x', description: 'y' })).toMatchObject({ mayProposeEmail: false });
    expect(agentTaskCreateSchema.parse({ agentKey: 'cmo', title: 'x', description: 'y', mayProposeEmail: true })).toMatchObject({ mayProposeEmail: true });
    expect(agentTaskUpdateSchema.parse({ expectedVersion: 2, mayProposeEmail: true })).toMatchObject({ mayProposeEmail: true });
    expect(agentTaskAcceptSchema.parse({ to: 'open', expectedVersion: 1, heartbeatEnabled: false })).toMatchObject({ mayProposeEmail: false });
    expect(agentTaskTransitionSchema.parse({ to: 'open', expectedVersion: 1, mayProposeEmail: true })).toMatchObject({ mayProposeEmail: true });
  });

  it('dati v2: destinatari solo col permesso, riferimenti in fila, impronta solo con i destinatari; i v1 si rileggono', () => {
    expect(agentTaskUpdateFactsSchema.parse(withRecipients)).toEqual(withRecipients);
    expect(agentTaskUpdateFactsSchema.safeParse({ ...withRecipients, task: { ...withRecipients.task, mayProposeEmail: false } }).success).toBe(false);
    expect(agentTaskUpdateFactsSchema.safeParse({ ...withRecipients, emailRecipients: { fingerprint: null, items: withRecipients.emailRecipients.items } }).success).toBe(false);
    expect(
      agentTaskUpdateFactsSchema.safeParse({ ...withRecipients, emailRecipients: { fingerprint, items: [{ ref: 'R2', role: 'email del lead' }] } }).success,
    ).toBe(false);
    // mai un indirizzo: il ruolo è un insieme chiuso
    expect(
      agentTaskUpdateFactsSchema.safeParse({ ...withRecipients, emailRecipients: { fingerprint, items: [{ ref: 'R1', role: 'mario@example.it' }] } }).success,
    ).toBe(false);
    // v1 e v2 (con le note «N1»…, prima della puntata 87) si rileggono; un misto di note e messaggi no.
    const { messages: _m, emailRecipients: _e, subtasks: _s, ...base } = facts;
    const v1Task: Record<string, unknown> = { ...base.task };
    delete v1Task.mayProposeEmail;
    const v1Facts = { ...base, schemaVersion: 1, task: v1Task, notes: V2_NOTES };
    expect(agentTaskUpdateFactsV1Schema.safeParse(v1Facts).success).toBe(true);
    expect(agentTaskUpdateStoredFactsSchema.safeParse(v1Facts).success).toBe(true);
    const v2Facts = { ...base, schemaVersion: 2, notes: V2_NOTES, emailRecipients: facts.emailRecipients };
    expect(agentTaskUpdateStoredFactsSchema.safeParse(v2Facts).success).toBe(true);
    expect(agentTaskUpdateFactsSchema.safeParse(v2Facts).success).toBe(false);
    expect(agentTaskUpdateStoredFactsSchema.safeParse({ ...v2Facts, messages: facts.messages }).success).toBe(false);
    expect(agentTaskUpdateStoredFactsSchema.safeParse(withRecipients).success).toBe(true);
  });

  it('risposta: email facoltativa ma il campo c’è sempre; le risposte salvate prima si leggono con null', () => {
    expect(agentTaskUpdateOutputSchema.safeParse({ ...output, proposedEmail: email }).success).toBe(true);
    const { proposedEmail: _none, ...old } = output;
    expect(agentTaskUpdateOutputSchema.safeParse(old).success).toBe(false);
    expect(agentTaskUpdateStoredOutputSchema.parse(old)).toEqual({ ...old, proposedEmail: null });
    expect(parseAgentReportOutput('cmo.task_update', old)).toEqual({ ...old, proposedEmail: null });
    expect(agentTaskUpdateOutputSchema.safeParse({ ...output, proposedEmail: { ...email, subject: 'Due\nrighe' } }).success).toBe(false);
    expect(agentTaskUpdateOutputSchema.safeParse({ ...output, proposedEmail: { ...email, body: '<a href="x">qui</a>' } }).success).toBe(false);
    expect(agentTaskUpdateOutputSchema.safeParse({ ...output, proposedEmail: { ...email, cc: 'x@y.it' } }).success).toBe(false);
  });

  it('controlli dell’email: condizioni commerciali, impegni, rifiuti e dati di contatto sono gravi', () => {
    const ok = checkAgentTaskUpdate({ ...output, proposedEmail: email }, withRecipients);
    expect(ok.passed).toBe(true);
    expect(ok.results.map((r) => r.check)).toEqual(['numbers', 'actions', 'email_terms', 'email_contacts', 'reply_refs', 'questions_answered', 'subtasks_allowed', 'closure_refs', 'closure_subtasks', 'closure_messages']);
    const price = checkAgentTaskUpdate({ ...output, proposedEmail: { ...email, body: 'Il prezzo è basso, con uno sconto speciale.' } }, withRecipients);
    expect(price.graveErrors).toEqual(['COMMERCIAL_TERMS']);
    const promise = checkAgentTaskUpdate({ ...output, proposedEmail: { ...email, body: 'Le garantiamo la consegna entro venerdì.' } }, withRecipients);
    expect(promise.graveErrors).toEqual(['COMMERCIAL_TERMS']);
    const refusal = checkAgentTaskUpdate({ ...output, proposedEmail: { ...email, body: 'Non siamo interessati alla sua richiesta.' } }, withRecipients);
    expect(refusal.graveErrors).toEqual(['COMMERCIAL_TERMS']);
    const address = checkAgentTaskUpdate({ ...output, proposedEmail: { ...email, body: 'Scriva a altro@example.org oppure visiti www.example.org' } }, withRecipients);
    expect(address.graveErrors).toEqual(['CONTACT_DATA']);
    expect(address.results.find((r) => r.check === 'email_contacts')?.details).toEqual(['altro@example.org', 'www.example.org']);
    const iban = checkAgentTaskUpdate({ ...output, proposedEmail: { ...email, body: 'Coordinate: IT60 X054 2811 1010 0000 0123 456' } }, withRecipients);
    expect(iban.graveErrors).toContain('CONTACT_DATA');
    const sent = checkAgentTaskUpdate({ ...output, proposedEmail: { ...email, body: 'Le ho già inviato il materiale.' } }, withRecipients);
    expect(sent.graveErrors).toEqual(['ACTION_CLAIM']);
    // una data non è un telefono
    const date = checkAgentTaskUpdate({ ...output, proposedEmail: { ...email, body: 'Il compito scade il 2026-12-04.' } }, withRecipients);
    expect(date.results.find((r) => r.check === 'email_contacts')?.passed).toBe(true);
  });

  it('i controlli salvati prima (due voci) si leggono ancora', () => {
    const old = { results: checkAgentTaskUpdate(output, facts).results.slice(0, 2), graveErrors: [], passed: true };
    expect(parseAgentReportChecks('cfo.task_update', old)).toEqual({ ...old, warnings: [] });
  });
});
