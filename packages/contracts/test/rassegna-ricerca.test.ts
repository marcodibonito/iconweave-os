import { describe, expect, it } from 'vitest';
import { MODEL_TASKS } from '../../core/src/model-rules.js';
import { REPORT_NOTICE_TASK_NAMES } from '../../core/src/notification-rules.js';
import {
  AGENT_REPORT_BLOCKERS,
  AGENT_REPORT_OUTCOME_CODES,
  AGENT_REPORT_REQUEST_ERRORS,
  AGENT_REPORT_SKIP_CODES,
  AGENT_REPORT_TASK_KEYS,
  AGENT_REPORT_TASKS,
  EVENING_REPORT_TASK_CODES,
  MODEL_TASK_KEYS,
  PROPOSED_REPORT_SCHEDULES,
  SCHEDULABLE_REPORT_TASK_KEYS,
  WEEKLY_REVIEW_DATA_GROUPS,
  WEEKLY_REVIEW_LIMITS,
  checkWeeklyReview,
  isBriefingOutput,
  isCfoCommentaryOutput,
  isEveningReportOutput,
  isOfferReviewOutput,
  isWeeklyReviewOutput,
  parseAgentReportChecks,
  parseAgentReportOutput,
  reportLevelOf,
  reportObservations,
  weeklyReviewActionClaims,
  weeklyReviewFactsSchema,
  weeklyReviewHypothesesAsFacts,
  weeklyReviewNormalize,
  weeklyReviewOutputSchema,
  weeklyReviewSentInitiatives,
  weeklyReviewUnknownRefs,
  type WeeklyReviewFacts,
  type WeeklyReviewOutput,
} from '../src/index.js';

// Rassegna settimanale della ricerca (`rnd.weekly_review`): registro del compito, forma chiusa dei dati, risposta e
// controlli deterministici.

const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';

const facts: WeeklyReviewFacts = {
  schemaVersion: 1,
  generatedAt: '2026-11-23T08:00:00.000Z',
  week: { from: '2026-11-17', to: '2026-11-23', timeZone: 'Europe/Rome' },
  currency: 'EUR',
  initiatives: [
    {
      ref: 'I1',
      initiativeId: ID1,
      kind: 'research',
      status: 'IN_PROGRESS',
      origin: 'owner',
      title: 'Prova di un modello locale',
      objective: 'Capire se un modello locale basta per lo smistamento della posta.',
      completionCriterion: 'Venti messaggi smistati come a mano.',
      stopRule: 'Fermarsi se il costo supera il massimo.',
      redacted: false,
      deadline: '2026-11-20',
      daysToDeadline: -3,
      overdue: true,
      closedOn: null,
      lastActivityOn: '2026-11-22',
      spending: { maxCostEur: '100.00', spentEur: '120.00', remainingEur: '-20.00', overMaxCost: true },
      journal: {
        entries: [
          {
            kind: 'finding',
            createdOn: '2026-11-22',
            text: 'Il modello locale regge il carico di una giornata',
            source: 'prova sul Mac',
            certainty: 'hypothesis',
            amountEur: null,
            spentOn: null,
          },
          { kind: 'expense', createdOn: '2026-11-21', text: 'Noleggio scheda video', source: null, certainty: null, amountEur: '120.00', spentOn: '2026-11-21' },
        ],
        omitted: 0,
      },
    },
    {
      ref: 'I2',
      initiativeId: ID2,
      kind: 'strategic',
      status: 'COMPLETED',
      origin: 'owner',
      title: 'Listino nuovo',
      objective: 'Scrivere il listino dei servizi.',
      completionCriterion: null,
      stopRule: null,
      redacted: true,
      deadline: null,
      daysToDeadline: null,
      overdue: false,
      closedOn: '2026-11-19',
      lastActivityOn: '2026-11-19',
      spending: { maxCostEur: null, spentEur: '0.00', remainingEur: null, overMaxCost: false },
      journal: { entries: [], omitted: 0 },
    },
  ],
  omittedInitiatives: 0,
  otherInitiatives: { total: 1, byStatus: [{ code: 'DRAFT', count: 1 }] },
  caps: {
    dailyInitiativeCap: { limit: 3, proposed: true, usedToday: 0 },
    concurrentResearchCap: { limit: 2, proposed: true, active: 1 },
  },
};

const output: WeeklyReviewOutput = {
  summary: 'Settimana con 2 iniziative: I1 è oltre il costo massimo, I2 è conclusa.',
  status: 'attention',
  initiatives: [
    {
      ref: 'I1',
      progress: 'Registrata una spesa di 120.00 euro; la scadenza è passata da 3 giorni.',
      settled: ['La spesa supera il costo massimo di 20.00 euro.'],
      openHypotheses: ['Il modello locale regge il carico di una giornata.'],
      risks: [
        { kind: 'cost', severity: 'grave', text: 'Speso 120.00 su 100.00: la regola di arresto chiede di fermarsi.' },
        { kind: 'deadline', severity: 'attenzione', text: 'Scadenza passata.' },
      ],
    },
    { ref: 'I2', progress: 'Conclusa il 2026-11-19.', settled: [], openHypotheses: [], risks: [] },
  ],
  questions: ['La prova su I1 va avanti oltre la scadenza?'],
  suggestions: [{ kind: 'fermarsi', ref: 'I1', text: 'Valutare di fermare I1 secondo la regola di arresto.' }],
};

describe('rassegna della ricerca: registro del compito', () => {
  it('compito di rapporto, pianificabile, agente rnd, dati riservati, valori proposti lunedì alle 09:00', () => {
    expect(AGENT_REPORT_TASK_KEYS).toContain('rnd.weekly_review');
    expect(SCHEDULABLE_REPORT_TASK_KEYS).toContain('rnd.weekly_review');
    expect(MODEL_TASK_KEYS).toContain('rnd.weekly_review');
    expect(MODEL_TASKS['rnd.weekly_review']).toMatchObject({ agentKey: 'rnd', dataClass: 'confidential', needs: { structuredOutput: true } });
    expect(REPORT_NOTICE_TASK_NAMES['rnd.weekly_review']).toBe('Rassegna settimanale della ricerca');
    expect(AGENT_REPORT_TASKS['rnd.weekly_review'].dataGroups).toEqual(WEEKLY_REVIEW_DATA_GROUPS);
    expect(WEEKLY_REVIEW_DATA_GROUPS).toEqual(['schemaVersion', 'generatedAt', 'week', 'currency', 'initiatives', 'omittedInitiatives', 'otherInitiatives', 'caps']);
    expect(PROPOSED_REPORT_SCHEDULES['rnd.weekly_review']).toEqual({ enabled: true, time: '09:00', weekdays: [1] });
    expect(EVENING_REPORT_TASK_CODES).toContain('rnd.weekly_review');
  });

  it('nessuna iniziativa: blocco, esito, errore della richiesta e salto del turno', () => {
    expect(AGENT_REPORT_BLOCKERS).toContain('NOTHING_TO_REVIEW');
    expect(AGENT_REPORT_OUTCOME_CODES).toContain('NOTHING_TO_REVIEW');
    expect(AGENT_REPORT_REQUEST_ERRORS).toContain('AGENT_REPORT_NOTHING_TO_REVIEW');
    expect(AGENT_REPORT_SKIP_CODES).toContain('NOTHING_TO_REVIEW');
  });
});

describe('rassegna della ricerca: dati chiusi', () => {
  it('accetta i dati ben formati e rifiuta campi in più, riferimenti fuori forma e insiemi vuoti', () => {
    expect(weeklyReviewFactsSchema.parse(facts)).toEqual(facts);
    expect(weeklyReviewFactsSchema.safeParse({ ...facts, ownerEmail: 'x@example.com' }).success).toBe(false);
    const [first] = facts.initiatives;
    expect(weeklyReviewFactsSchema.safeParse({ ...facts, initiatives: [{ ...first, ref: 'I21' }] }).success).toBe(false);
    expect(weeklyReviewFactsSchema.safeParse({ ...facts, initiatives: [{ ...first, createdBy: ID2 }] }).success).toBe(false);
    expect(weeklyReviewFactsSchema.safeParse({ ...facts, initiatives: [] }).success).toBe(false);
    expect(weeklyReviewFactsSchema.safeParse({ ...facts, initiatives: [{ ...first, title: 'x'.repeat(201) }] }).success).toBe(false);
    const entry = first!.journal.entries[0]!;
    expect(
      weeklyReviewFactsSchema.safeParse({ ...facts, initiatives: [{ ...first, journal: { entries: Array(11).fill(entry), omitted: 0 } }] }).success,
    ).toBe(false);
    expect(weeklyReviewSentInitiatives(facts).map((item) => item.initiativeId)).toEqual([ID1, ID2]);
    expect(weeklyReviewSentInitiatives({ nope: true })).toEqual([]);
  });
});

describe('rassegna della ricerca: risposta', () => {
  it('schema chiuso con i tetti; riconoscimento e osservazioni per gravità', () => {
    expect(weeklyReviewOutputSchema.parse(output)).toEqual(output);
    expect(weeklyReviewOutputSchema.safeParse({ ...output, extra: 1 }).success).toBe(false);
    expect(weeklyReviewOutputSchema.safeParse({ ...output, summary: 'x'.repeat(WEEKLY_REVIEW_LIMITS.summary + 1) }).success).toBe(false);
    expect(weeklyReviewOutputSchema.safeParse({ ...output, questions: Array(6).fill('Domanda?') }).success).toBe(false);
    expect(weeklyReviewOutputSchema.safeParse({ ...output, suggestions: [{ kind: 'decidere', ref: null, text: 'x' }] }).success).toBe(false);
    expect(weeklyReviewOutputSchema.safeParse({ ...output, summary: '<b>ciao</b>' }).success).toBe(false);
    const parsed = parseAgentReportOutput('rnd.weekly_review', output);
    expect(parsed).not.toBeNull();
    expect(isWeeklyReviewOutput(parsed!)).toBe(true);
    expect(isEveningReportOutput(parsed!)).toBe(false);
    expect(isCfoCommentaryOutput(parsed!)).toBe(false);
    expect(isOfferReviewOutput(parsed!)).toBe(false);
    expect(isBriefingOutput(parsed!)).toBe(false);
    expect(reportLevelOf(parsed!)).toBe('attention');
    expect(reportObservations(parsed!)).toEqual([{ severity: 'critical' }, { severity: 'warning' }]);
  });
});

describe('rassegna della ricerca: controlli', () => {
  it('risposta coerente con i dati ⇒ superata, senza avvisi', () => {
    const checks = checkWeeklyReview(output, facts);
    expect(checks).toMatchObject({ passed: true, graveErrors: [], warnings: [] });
    expect(parseAgentReportChecks('rnd.weekly_review', checks)).toEqual(checks);
    expect(parseAgentReportChecks('rnd.weekly_review', { results: 'x' })).toBeNull();
  });

  it('numero inventato e riferimento sconosciuto ⇒ errori gravi; «I1» non è un numero', () => {
    const bad: WeeklyReviewOutput = {
      ...output,
      summary: 'Settimana con 7 iniziative.',
      initiatives: [...output.initiatives, { ref: 'I9', progress: 'Vedi I3.', settled: [], openHypotheses: [], risks: [] }],
    };
    const checks = checkWeeklyReview(bad, facts);
    expect(checks.passed).toBe(false);
    expect(checks.graveErrors).toEqual(['INVENTED_NUMBER', 'UNKNOWN_REF']);
    expect(checks.results.find((r) => r.check === 'numbers')?.details).toEqual(['7']);
    expect(weeklyReviewUnknownRefs(bad, new Set(['I1', 'I2']))).toEqual(['I9', 'I3']);
    expect(weeklyReviewUnknownRefs({ ...output, suggestions: [{ kind: 'altro', ref: 'X', text: 'x' }] }, new Set(['I1', 'I2']))).toEqual(['X']);
  });

  it('azioni affermate in prima persona ⇒ errore grave; passivo e negazioni no', () => {
    expect(weeklyReviewActionClaims(['Ho fermato la prova.', 'Ho creato una nuova iniziativa.', 'Fermo l’iniziativa I1.'], '{}')).toEqual([
      'Ho fermato',
      'Ho creato',
      'Fermo l’',
    ]);
    expect(weeklyReviewActionClaims(['L’iniziativa è stata bloccata dal proprietario.', 'Non ho fermato nulla.'], '{}')).toEqual([]);
    const checks = checkWeeklyReview({ ...output, summary: 'Ho chiuso I2 e ho fermato I1.' }, facts);
    expect(checks.graveErrors).toEqual(['ACTION_CLAIM']);
  });

  it('costo oltre il massimo o scadenza passata senza rischio almeno «attenzione» ⇒ avviso', () => {
    const quiet: WeeklyReviewOutput = {
      ...output,
      initiatives: [{ ...output.initiatives[0]!, risks: [{ kind: 'cost', severity: 'info', text: 'Speso un po’ di più.' }] }, output.initiatives[1]!],
    };
    const checks = checkWeeklyReview(quiet, facts);
    expect(checks.passed).toBe(true);
    expect(checks.warnings).toEqual(['RISK_NOT_MENTIONED']);
    expect(checks.results.find((r) => r.check === 'risks')?.count).toBe(2);
  });

  it('ipotesi data per accertata ⇒ avviso (testo del diario «hypothesis» o parola d’ipotesi)', () => {
    expect(weeklyReviewNormalize('  È  già, "così"! ')).toBe('e gia cosi');
    const asFact: WeeklyReviewOutput = {
      ...output,
      initiatives: [{ ...output.initiatives[0]!, settled: ['Accertato: il modello locale regge il carico di una giornata.'] }, output.initiatives[1]!],
    };
    expect(weeklyReviewHypothesesAsFacts(asFact, facts.initiatives)).toHaveLength(1);
    expect(checkWeeklyReview(asFact, facts).warnings).toEqual(['HYPOTHESIS_AS_FACT']);
    const hedged: WeeklyReviewOutput = {
      ...output,
      initiatives: [{ ...output.initiatives[0]!, settled: ['Probabilmente basta un modello piccolo.'] }, output.initiatives[1]!],
    };
    expect(weeklyReviewHypothesesAsFacts(hedged, facts.initiatives)).toEqual(['I1: Probabilmente basta un modello piccolo.']);
    // Un'ipotesi tra le ipotesi aperte non è un problema.
    expect(weeklyReviewHypothesesAsFacts(output, facts.initiatives)).toEqual([]);
  });

  it('dati illeggibili ⇒ nessun riferimento noto', () => {
    expect(checkWeeklyReview(output, { broken: true }).graveErrors).toContain('UNKNOWN_REF');
  });
});
