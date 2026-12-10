import { describe, expect, it } from 'vitest';
import { expectSameAsCheck } from './ceo-claims-helper.js';
import { MODEL_TASKS } from '../../core/src/model-rules.js';
import { REPORT_NOTICE_TASK_NAMES } from '../../core/src/notification-rules.js';
import {
  AGENT_REPORT_TASK_KEYS,
  AGENT_REPORT_TASKS,
  EVENING_REPORT_DATA_GROUPS,
  EVENING_REPORT_LIMITS,
  MODEL_TASK_KEYS,
  PROPOSED_REPORT_SCHEDULES,
  SCHEDULABLE_REPORT_TASK_KEYS,
  agentReportListQuerySchema,
  checkEveningReport,
  eveningReportActionClaims,
  eveningReportFactsSchema,
  eveningReportOutputSchema,
  isBriefingOutput,
  isEveningReportOutput,
  parseAgentReportChecks,
  parseAgentReportOutput,
  parseEveningReportChecks,
  reportObservations,
  type EveningReportFacts,
  type EveningReportOutput,
} from '../src/index.js';

// Rapporto della sera del CEO (`ceo.evening_report`): registro del compito, forma chiusa dei dati, risposta e controlli
// deterministici di numeri e azioni.

const facts: EveningReportFacts = {
  schemaVersion: 2,
  generatedAt: '2026-11-20T18:00:00.000Z',
  day: { date: '2026-11-20', timeZone: 'Europe/Rome', start: '2026-11-19T23:00:00.000Z', end: '2026-11-20T23:00:00.000Z', generatedAtLocalTime: '19:00' },
  tomorrow: '2026-11-21',
  currency: 'EUR',
  emergencyStop: { active: false, since: null },
  deadlines: {
    closedToday: { total: 3, byKind: [{ code: 'invoice_collection', count: 2 }, { code: 'f24', count: 1 }] },
    overdueOpen: { total: 2, byKind: [{ code: 'invoice_collection', count: 2 }] },
    dueTomorrow: { total: 0, byKind: [] },
  },
  approvals: { requestedToday: 2, approvedToday: 1, rejectedToday: 0, revokedToday: 0, expiredToday: 0, consumedToday: 1, pending: 1, queued: 0, oldestQueuedHours: null, lastQueuedExpectedDay: null },
  outboundEmails: { createdToday: { total: 1, byOrigin: [{ code: 'manual', count: 1 }] }, sentToday: 1, failedToday: 0, uncertain: 0 },
  ledger: { createdToday: { total: 5, byStatus: [{ code: 'COMPLETED', count: 5 }] }, uncertain: 0, uncertainOver24h: 0, uncertainThresholdHours: 24 },
  connections: {
    fattureInCloud: { total: 1, byStatus: [{ code: 'completed', count: 1 }], outcomes: [], warnings: [] },
    mailLeads: { total: 0, byStatus: [], outcomes: [], warnings: [] },
    mailF24: { total: 0, byStatus: [], outcomes: [], warnings: [] },
    calendar: { total: 1, byStatus: [{ code: 'failed', count: 1 }], outcomes: [{ code: 'RATE_LIMITED', count: 1 }], warnings: [] },
  },
  sales: { leadsCreatedToday: { total: 0, bySource: [] }, mailCandidatesToday: 0, opportunitiesWonToday: 0, opportunitiesLostToday: 0, proposalsSentToday: 0 },
  agentReports: [{ taskKey: 'ceo.briefing', completed: 1, denied: 0, failed: 0 }],
  modelSpend: { budgetSet: true, spent: '0.4200', reserved: '0.0000', dailyLimit: '5.0000', remaining: '4.5800' },
};

const output: EveningReportOutput = {
  summary: 'Oggi sono state chiuse 3 scadenze e risulta 1 email partita; resta 1 consenso in attesa.',
  status: 'attention',
  happened: [{ area: 'deadlines', text: 'Sono state chiuse 3 scadenze, 2 di incasso e 1 di F24.' }],
  stillOpen: [{ severity: 'warning', area: 'deadlines', text: 'Restano 2 scadenze scadute; nessuna azione incerta da oltre 24 ore.' }],
  tomorrow: [{ area: 'connections', text: 'Guardare la sincronizzazione del calendario.' }],
  suggestions: ['Decidere la richiesta in attesa.'],
};

describe('rapporto della sera: registro del compito', () => {
  it('compito di rapporto, pianificabile, con agente ceo e dati riservati', () => {
    expect(AGENT_REPORT_TASK_KEYS).toContain('ceo.evening_report');
    expect(SCHEDULABLE_REPORT_TASK_KEYS).toEqual(['cto.system_report', 'ceo.briefing', 'ceo.evening_report', 'rnd.weekly_review', 'ceo.task_planning']);
    expect(MODEL_TASK_KEYS).toContain('ceo.evening_report');
    expect(MODEL_TASKS['ceo.evening_report']).toMatchObject({ agentKey: 'ceo', dataClass: 'confidential', needs: { structuredOutput: true } });
    expect(REPORT_NOTICE_TASK_NAMES['ceo.evening_report']).toBe('Rapporto della sera');
    expect(AGENT_REPORT_TASKS['ceo.evening_report'].dataGroups).toEqual(EVENING_REPORT_DATA_GROUPS);
    expect(agentReportListQuerySchema.parse({ taskKey: 'ceo.evening_report' })).toMatchObject({ taskKey: 'ceo.evening_report' });
  });

  it('valore proposto: alle 19:00 dal lunedì al venerdì (mai applicato da solo)', () => {
    expect(PROPOSED_REPORT_SCHEDULES['ceo.evening_report']).toEqual({ enabled: true, time: '19:00', weekdays: [1, 2, 3, 4, 5] });
  });
});

describe('rapporto della sera: dati', () => {
  it('forma chiusa: i dati d’esempio passano, un campo in più o un indirizzo no', () => {
    expect(eveningReportFactsSchema.parse(facts)).toEqual(facts);
    expect(eveningReportFactsSchema.safeParse({ ...facts, clientName: 'Rossi' }).success).toBe(false);
    expect(eveningReportFactsSchema.safeParse({ ...facts, approvals: { ...facts.approvals, note: 'x' } }).success).toBe(false);
    expect(eveningReportFactsSchema.safeParse({ ...facts, day: { ...facts.day, timeZone: 'UTC' } }).success).toBe(false);
    expect(eveningReportFactsSchema.safeParse({ ...facts, day: { ...facts.day, generatedAtLocalTime: '24:00' } }).success).toBe(false);
    expect(eveningReportFactsSchema.safeParse({ ...facts, modelSpend: { ...facts.modelSpend, spent: '0.42' } }).success).toBe(false);
    expect(eveningReportFactsSchema.safeParse({ ...facts, ledger: { ...facts.ledger, uncertainThresholdHours: 48 } }).success).toBe(false);
  });

  it('codici chiusi: tipo di scadenza o compito sconosciuto rifiutato, conteggio zero rifiutato', () => {
    const badKind = { ...facts, deadlines: { ...facts.deadlines, dueTomorrow: { total: 1, byKind: [{ code: 'altro', count: 1 }] } } };
    expect(eveningReportFactsSchema.safeParse(badKind).success).toBe(false);
    const zero = { ...facts, deadlines: { ...facts.deadlines, dueTomorrow: { total: 0, byKind: [{ code: 'manual', count: 0 }] } } };
    expect(eveningReportFactsSchema.safeParse(zero).success).toBe(false);
    const badTask = { ...facts, agentReports: [{ taskKey: 'cto.coding', completed: 1, denied: 0, failed: 0 }] };
    expect(eveningReportFactsSchema.safeParse(badTask).success).toBe(false);
    expect(eveningReportFactsSchema.safeParse({ ...facts, agentReports: [{ taskKey: 'OTHER', completed: 1, denied: 0, failed: 0 }] }).success).toBe(true);
  });
});

describe('rapporto della sera: risposta', () => {
  it('schema con i tetti; un campo in più rifiutato', () => {
    expect(eveningReportOutputSchema.parse(output)).toEqual(output);
    expect(eveningReportOutputSchema.safeParse({ ...output, extra: 1 }).success).toBe(false);
    expect(eveningReportOutputSchema.safeParse({ ...output, summary: 'x'.repeat(EVENING_REPORT_LIMITS.summary + 1) }).success).toBe(false);
    const many = Array.from({ length: EVENING_REPORT_LIMITS.happened + 1 }, () => ({ area: 'other', text: 'x' }));
    expect(eveningReportOutputSchema.safeParse({ ...output, happened: many }).success).toBe(false);
    expect(eveningReportOutputSchema.safeParse({ ...output, suggestions: Array(EVENING_REPORT_LIMITS.suggestions + 1).fill('x') }).success).toBe(false);
    expect(eveningReportOutputSchema.safeParse({ ...output, tomorrow: [{ area: 'finance', text: 'x' }] }).success).toBe(false);
  });

  it('si legge con lo schema del suo compito e si distingue dal briefing; i punti aperti sono le osservazioni', () => {
    expect(parseAgentReportOutput('ceo.evening_report', output)).toEqual(output);
    expect(parseAgentReportOutput('ceo.briefing', output)).toBeNull();
    expect(isEveningReportOutput(output)).toBe(true);
    expect(isBriefingOutput(output)).toBe(false);
    expect(reportObservations(output).map((item) => item.severity)).toEqual(['warning']);
  });
});

describe('rapporto della sera: controlli deterministici', () => {
  it('numeri dei dati e forma impersonale: controlli superati', () => {
    const checks = checkEveningReport(output, facts);
    expect(checks).toEqual({
      results: [
        { check: 'numbers', severity: 'grave', passed: true, details: [], count: 0 },
        { check: 'actions', severity: 'grave', passed: true, details: [], count: 0 },
      ],
      graveErrors: [],
      passed: true,
    });
    expect(parseEveningReportChecks(checks)).toEqual(checks);
    expect(parseAgentReportChecks('ceo.evening_report', checks)).toEqual(checks);
  });

  it('un numero che i dati non danno è un errore grave', () => {
    const checks = checkEveningReport({ ...output, summary: 'Oggi sono arrivati 7 lead.' }, facts);
    expect(checks.passed).toBe(false);
    expect(checks.graveErrors).toEqual(['INVENTED_NUMBER']);
    expect(checks.results[0]).toMatchObject({ check: 'numbers', passed: false, details: ['7'], count: 1 });
  });

  it('le date e l’ora dei dati non sono inventate; il numero di voci della risposta è ammesso', () => {
    const texts = { ...output, summary: 'Rapporto delle 19:00 del 20/11/2026; domani 21/11.', tomorrow: [{ area: 'other' as const, text: 'Ci sono 1 cose.' }] };
    expect(checkEveningReport(texts, facts).results[0]?.passed).toBe(true);
  });

  it('un’azione affermata in prima persona è un errore grave; passivo, impersonale e negazione no', () => {
    expect(eveningReportActionClaims(['Ho inviato i solleciti.'], '{}')).toEqual(['Ho inviato']);
    expect(eveningReportActionClaims(['Abbiamo già chiuso la scadenza.'], '{}')).toEqual(['Abbiamo già chiuso']);
    expect(eveningReportActionClaims(['L’ho approvata stamattina.'], '{}')).toHaveLength(1);
    expect(eveningReportActionClaims(['Approvo la richiesta.'], '{}')).toEqual(['Approvo']);
    expect(eveningReportActionClaims(["I've sent the reminder."], '{}')).toHaveLength(1);
    expect(eveningReportActionClaims(['Oggi sono state approvate due richieste e risulta inviata una email.'], '{}')).toEqual([]);
    expect(eveningReportActionClaims(['Non ho inviato nulla.'], '{}')).toEqual([]);
    expect(eveningReportActionClaims(['L’invio della email è riuscito.'], '{}')).toEqual([]);
    const checks = checkEveningReport({ ...output, suggestions: ['Ho chiuso la scadenza.'] }, facts);
    expect(checks.graveErrors).toEqual(['ACTION_CLAIM']);
  });

  it('esito salvato fuori forma ⇒ null', () => {
    expect(parseEveningReportChecks({ results: [], graveErrors: ['ALTRO'], passed: true })).toBeNull();
    expect(parseEveningReportChecks(null)).toBeNull();
  });
});

describe('riscontro dell’audit (puntata 79)', () => {
  it('stessi errori gravi e stessi numeri non trovati del controllo del compito; gli avvisi non sono discordanze', () => {
    const bad = { ...output, summary: 'Oggi sono arrivati 7 lead.', suggestions: ['Ho chiuso la scadenza.'] };
    for (const item of [output, bad]) expectSameAsCheck('ceo.evening_report', item, facts, checkEveningReport(item, facts));
  });
});
