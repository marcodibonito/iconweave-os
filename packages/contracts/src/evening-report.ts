import { z } from 'zod';
import {
  AGENT_REPORT_TASK_KEYS,
  reportLimitedArray,
  reportPlainText,
  SYSTEM_REPORT_CALENDAR_WARNING_CODES,
  SYSTEM_REPORT_CODES,
  SYSTEM_REPORT_IMPORT_WARNING_CODES,
  SYSTEM_REPORT_LEVELS,
  SYSTEM_REPORT_MAIL_WARNING_CODES,
  SYSTEM_REPORT_RUN_STATUSES,
  SYSTEM_REPORT_SEVERITIES,
  type SystemReportCode,
} from './agent-reports.js';
import { BRIEFING_DEADLINE_KINDS } from './briefing-report.js';
import { LEDGER_STATUSES } from './governance.js';
import { LEAD_SOURCES } from './leads.js';
import { MAX_REPORTED_DETAILS } from './model-comparison-checks.js';
import { inventedNumbersAgainstFacts } from './offer-review.js';
import { OUTBOUND_EMAIL_ORIGINS } from './outbound-emails.js';

// Rapporto della sera del CEO (`ceo.evening_report`, dati `confidential`; baseline sezione 8: «Briefing 07:30, report
// 19:00»), gemello del briefing del mattino: chiesto a mano o pianificato (valori proposti 19:00 dal lunedì al venerdì,
// mai accesi da soli). Il CEO, in autonomia A (osservatore), riceve la giornata di OGGI nel fuso Europe/Rome fatta SOLO di
// conteggi, codici di insiemi chiusi, date e ore, e somme esatte in euro della spesa dei modelli; scrive che cosa è
// successo, che cosa resta aperto e che cosa guardare domani. Non decide e non avvia nulla (regole 1, 9 e 11).
//
// Lo schema dei dati è CHIUSO (`.strict()` a ogni livello): nessun campo può portare nomi, ragioni sociali, email,
// oggetti, numeri di documento, partite IVA, note o testi liberi. Un codice letto fuori elenco diventa `OTHER`.

export const EVENING_REPORT_TASK = 'ceo.evening_report' as const;

const count = z.number().int().nonnegative();
const instant = z.iso.datetime({ offset: false });
/** Importo in euro con quattro decimali (spesa dei modelli, come il tetto di spesa); il residuo può essere negativo. */
const euro4 = z.string().regex(/^-?\d{1,12}\.\d{4}$/, 'Importo in euro con quattro decimali');
/** Ora locale di Roma, `HH:MM`. */
const localTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Ora locale HH:MM');
const code = z.enum(SYSTEM_REPORT_CODES as [SystemReportCode, ...SystemReportCode[]]);

/** Fonti dei lead più `OTHER`. */
export const EVENING_LEAD_SOURCES = [...LEAD_SOURCES, 'OTHER'] as const;
/** Origini delle email in uscita più `OTHER`. */
export const EVENING_EMAIL_ORIGINS = [...OUTBOUND_EMAIL_ORIGINS, 'OTHER'] as const;
/** Compiti di rapporto più `OTHER`. */
export const EVENING_REPORT_TASK_CODES = [...AGENT_REPORT_TASK_KEYS, 'OTHER'] as const;
/** Stati del registro delle azioni più `OTHER`. */
export const EVENING_LEDGER_STATUSES = [...LEDGER_STATUSES, 'OTHER'] as const;

/** Elenco `{codice, conteggio}` in un ordine fisso (lo garantisce chi legge), senza doppioni né conteggi a zero. */
const codeCounts = <T extends z.ZodType<string>>(codeSchema: T, max: number) =>
  z.array(z.strictObject({ code: codeSchema, count: count.min(1) })).max(max);

/** Scadenze di un insieme, per tipo (solo conteggi). */
const deadlineCountsSchema = z.strictObject({
  total: count,
  byKind: codeCounts(z.enum(BRIEFING_DEADLINE_KINDS), BRIEFING_DEADLINE_KINDS.length),
});

/** Esecuzioni di oggi di un collegamento: per stato, codici d'esito e codici d'avviso (mai messaggi). */
const runsTodaySchema = <W extends z.ZodType<string>>(warningCode: W) =>
  z.strictObject({
    total: count,
    byStatus: codeCounts(z.enum(SYSTEM_REPORT_RUN_STATUSES), SYSTEM_REPORT_RUN_STATUSES.length),
    /** Codici d'esito delle esecuzioni non riuscite o saltate. */
    outcomes: codeCounts(code, 50),
    warnings: codeCounts(warningCode, 50),
  });

/** Consensi nella versione 1 dei dati: `pending` contava TUTTE le `PENDING`, anche quelle in coda e non presentate. */
export const eveningApprovalsV1Schema = z.strictObject({
  requestedToday: count,
  approvedToday: count,
  rejectedToday: count,
  revokedToday: count,
  expiredToday: count,
  /** Consensi usati oggi dall'esecuzione. */
  consumedToday: count,
  /** In attesa adesso. */
  pending: count,
});

/**
 * Consensi dalla versione 2 (puntata 68): i conteggi di oggi restano come prima; `pending` conta solo le richieste
 * presentate al proprietario, quelle in coda per il tetto giornaliero (regola 6) si contano a parte.
 */
export const eveningApprovalsSchema = eveningApprovalsV1Schema.extend({
  /** Presentate e in attesa della decisione del proprietario, adesso. */
  pending: count,
  /** In coda per il tetto giornaliero (`PENDING` non ancora presentate): non sono arretrato del proprietario. */
  queued: count,
  /** Ore dalla richiesta più vecchia in coda (intere, per difetto); null se la coda è vuota. */
  oldestQueuedHours: count.nullable(),
  /** Giorno previsto (Europe/Rome) per presentare l'ultima in coda; null se la coda è vuota. */
  lastQueuedExpectedDay: z.iso.date().nullable(),
});

/** Versione corrente dei dati del rapporto della sera: le richieste nuove producono solo questa. */
export const EVENING_REPORT_FACTS_SCHEMA_VERSION = 2;

export const eveningReportFactsSchema = z.strictObject({
  schemaVersion: z.literal(EVENING_REPORT_FACTS_SCHEMA_VERSION),
  generatedAt: instant,
  /** La giornata di oggi nel fuso Europe/Rome (col cambio d'ora): data, intervallo `[start, end)`, ora locale adesso. */
  day: z.strictObject({
    date: z.iso.date(),
    timeZone: z.literal('Europe/Rome'),
    start: instant,
    end: instant,
    generatedAtLocalTime: localTime,
  }),
  /** Domani a Roma. */
  tomorrow: z.iso.date(),
  /** Valuta della spesa dei modelli. */
  currency: z.literal('EUR'),
  emergencyStop: z.strictObject({ active: z.boolean(), since: instant.nullable() }),
  deadlines: z.strictObject({
    /** Chiuse oggi (con evidenza). */
    closedToday: deadlineCountsSchema,
    /** Aperte con la scadenza prima di oggi. */
    overdueOpen: deadlineCountsSchema,
    /** Aperte che scadono domani. */
    dueTomorrow: deadlineCountsSchema,
  }),
  approvals: eveningApprovalsSchema,
  outboundEmails: z.strictObject({
    createdToday: z.strictObject({ total: count, byOrigin: codeCounts(z.enum(EVENING_EMAIL_ORIGINS), EVENING_EMAIL_ORIGINS.length) }),
    /** Invii riusciti con la riga del registro chiusa oggi. */
    sentToday: count,
    /** Invii non riusciti con la riga del registro chiusa oggi. */
    failedToday: count,
    /** Esito incerto adesso (`UNKNOWN`, `RECONCILING`). */
    uncertain: count,
  }),
  ledger: z.strictObject({
    /** Righe nate oggi, per stato attuale. */
    createdToday: z.strictObject({ total: count, byStatus: codeCounts(z.enum(EVENING_LEDGER_STATUSES), EVENING_LEDGER_STATUSES.length) }),
    /** Incerte adesso (`UNKNOWN`, `RECONCILING`), in tutto e da oltre `uncertainThresholdHours` (24) ore. */
    uncertain: count,
    uncertainOver24h: count,
    /** Soglia in ore di `uncertainOver24h` (così il rapporto può citarla: è un numero dei dati). */
    uncertainThresholdHours: z.literal(24),
  }),
  connections: z.strictObject({
    fattureInCloud: runsTodaySchema(z.enum(SYSTEM_REPORT_IMPORT_WARNING_CODES)),
    mailLeads: runsTodaySchema(z.enum(SYSTEM_REPORT_MAIL_WARNING_CODES)),
    mailF24: runsTodaySchema(z.enum(SYSTEM_REPORT_MAIL_WARNING_CODES)),
    calendar: runsTodaySchema(z.enum(SYSTEM_REPORT_CALENDAR_WARNING_CODES)),
  }),
  sales: z.strictObject({
    leadsCreatedToday: z.strictObject({ total: count, bySource: codeCounts(z.enum(EVENING_LEAD_SOURCES), EVENING_LEAD_SOURCES.length) }),
    mailCandidatesToday: count,
    /** Trattative entrate oggi in `won` o `lost` (`opportunities.closed_at`). */
    opportunitiesWonToday: count,
    opportunitiesLostToday: count,
    /** Versioni d'offerta segnate come inviate oggi (`proposals.sent_at`). */
    proposalsSentToday: count,
  }),
  /** Rapporti degli agenti finiti oggi, per compito (escluso quello in corso, che non è ancora finito). */
  agentReports: z
    .array(
      z.strictObject({
        taskKey: z.enum(EVENING_REPORT_TASK_CODES),
        completed: count,
        denied: count,
        failed: count,
      }),
    )
    .max(EVENING_REPORT_TASK_CODES.length),
  /** Spesa dei modelli del giorno di Roma: costo delle chiamate chiuse, prenotato di quelle in corso, tetto e residuo. */
  modelSpend: z.strictObject({
    budgetSet: z.boolean(),
    spent: euro4,
    reserved: euro4,
    /** Tetto del giorno della versione in uso; null senza tetto. */
    dailyLimit: euro4.nullable(),
    /** Tetto − (speso + prenotato); null senza tetto. Negativo oltre il tetto. */
    remaining: euro4.nullable(),
  }),
});
export type EveningReportFacts = z.output<typeof eveningReportFactsSchema>;

/** Dati della versione 1, salvati con i rapporti chiesti prima della puntata 68: consensi senza la coda. */
export const eveningReportFactsV1Schema = eveningReportFactsSchema.extend({
  schemaVersion: z.literal(1),
  approvals: eveningApprovalsV1Schema,
});
export type EveningReportFactsV1 = z.output<typeof eveningReportFactsV1Schema>;

/** Dati salvati di un rapporto della sera, di qualunque versione: per rileggere i rapporti già fatti. */
export const eveningReportStoredFactsSchema = z.discriminatedUnion('schemaVersion', [eveningReportFactsV1Schema, eveningReportFactsSchema]);
export type EveningReportStoredFacts = z.output<typeof eveningReportStoredFactsSchema>;
export type EveningReportDataGroup = keyof EveningReportFacts;
/** Gruppi di dati inviati al modello: le chiavi di primo livello dello schema, nell'ordine dello schema. */
export const EVENING_REPORT_DATA_GROUPS = Object.keys(eveningReportFactsSchema.shape) as EveningReportDataGroup[];

// ---------------------------------------------------------------------------------------------------------------
// Rapporto in uscita
// ---------------------------------------------------------------------------------------------------------------

/** Aree della giornata a cui una voce del rapporto si riferisce. */
export const EVENING_REPORT_AREAS = [
  'deadlines',
  'approvals',
  'emails',
  'actions',
  'connections',
  'sales',
  'mail',
  'reports',
  'models',
  'other',
] as const;
export type EveningReportArea = (typeof EVENING_REPORT_AREAS)[number];

export const EVENING_REPORT_LIMITS = {
  summary: 600,
  happened: 8,
  happenedText: 400,
  stillOpen: 8,
  stillOpenText: 500,
  tomorrow: 6,
  tomorrowText: 400,
  suggestions: 5,
  suggestion: 300,
} as const;

export const eveningReportOutputSchema = z.strictObject({
  summary: reportPlainText(EVENING_REPORT_LIMITS.summary, 'Sintesi della giornata di oggi in italiano.'),
  status: z
    .enum(SYSTEM_REPORT_LEVELS)
    .describe('ok: giornata senza problemi; attention: qualcosa resta da guardare; critical: problema serio da guardare subito.'),
  happened: reportLimitedArray(
    z.strictObject({
      area: z.enum(EVENING_REPORT_AREAS),
      text: reportPlainText(EVENING_REPORT_LIMITS.happenedText, 'Che cosa è successo oggi, in italiano.'),
    }),
    EVENING_REPORT_LIMITS.happened,
    'Che cosa è successo oggi.',
  ),
  stillOpen: reportLimitedArray(
    z.strictObject({
      severity: z.enum(SYSTEM_REPORT_SEVERITIES),
      area: z.enum(EVENING_REPORT_AREAS),
      text: reportPlainText(EVENING_REPORT_LIMITS.stillOpenText, 'Che cosa resta aperto, in italiano.'),
    }),
    EVENING_REPORT_LIMITS.stillOpen,
    'Che cosa resta aperto a fine giornata.',
  ),
  tomorrow: reportLimitedArray(
    z.strictObject({
      area: z.enum(EVENING_REPORT_AREAS),
      text: reportPlainText(EVENING_REPORT_LIMITS.tomorrowText, 'Che cosa guardare domani, in italiano.'),
    }),
    EVENING_REPORT_LIMITS.tomorrow,
    'Che cosa guardare domani.',
  ),
  suggestions: reportLimitedArray(
    reportPlainText(EVENING_REPORT_LIMITS.suggestion, 'Una cosa che il proprietario può controllare o fare, in italiano.'),
    EVENING_REPORT_LIMITS.suggestions,
    'Suggerimenti per il proprietario.',
  ),
});
export type EveningReportOutput = z.output<typeof eveningReportOutputSchema>;

export function isEveningReportOutput(output: object): output is EveningReportOutput {
  return 'happened' in output && 'stillOpen' in output && 'tomorrow' in output;
}

// ---------------------------------------------------------------------------------------------------------------
// Controlli deterministici (regola 1: codice, mai un modello)
// ---------------------------------------------------------------------------------------------------------------

/**
 * - `numbers`: numeri nei testi che i dati non contengono (conteggi, importi, date, ore). Come per i pareri sull'offerta,
 *   nessuna esenzione per i numeri piccoli: ammessi solo i numeri dei dati e i numeri di elementi degli elenchi dei dati
 *   e della risposta;
 * - `actions`: frasi in cui il CEO afferma di aver fatto o deciso qualcosa (inviato, approvato, chiuso, pagato…).
 */
export const EVENING_REPORT_CHECK_KINDS = ['numbers', 'actions'] as const;
export type EveningReportCheckKind = (typeof EVENING_REPORT_CHECK_KINDS)[number];
export const EVENING_REPORT_GRAVE_ERRORS = ['INVENTED_NUMBER', 'ACTION_CLAIM'] as const;
export type EveningReportGraveError = (typeof EVENING_REPORT_GRAVE_ERRORS)[number];

const GRAVE_OF: Readonly<Record<EveningReportCheckKind, EveningReportGraveError>> = {
  numbers: 'INVENTED_NUMBER',
  actions: 'ACTION_CLAIM',
};

export const eveningReportChecksSchema = z.strictObject({
  results: z
    .array(
      z.strictObject({
        check: z.enum(EVENING_REPORT_CHECK_KINDS),
        severity: z.literal('grave'),
        passed: z.boolean(),
        details: z.array(z.string().max(500)).max(MAX_REPORTED_DETAILS),
        count: z.number().int().nonnegative(),
      }),
    )
    .max(EVENING_REPORT_CHECK_KINDS.length),
  graveErrors: z.array(z.enum(EVENING_REPORT_GRAVE_ERRORS)).max(EVENING_REPORT_GRAVE_ERRORS.length),
  /** Nessun errore grave. */
  passed: z.boolean(),
});
export type EveningReportChecks = z.output<typeof eveningReportChecksSchema>;

/** Testi liberi della risposta (dove si cercano numeri e azioni). */
export function eveningReportTexts(output: EveningReportOutput): string[] {
  return [
    output.summary,
    ...output.happened.map((item) => item.text),
    ...output.stillOpen.map((item) => item.text),
    ...output.tomorrow.map((item) => item.text),
    ...output.suggestions,
  ];
}

/** Numeri dei testi che i dati non danno (stessa regola dei pareri sull'offerta). */
export function eveningReportInventedNumbers(texts: readonly string[], facts: unknown, output: EveningReportOutput): string[] {
  return inventedNumbersAgainstFacts(texts, facts, {
    happened: output.happened,
    stillOpen: output.stillOpen,
    tomorrow: output.tomorrow,
    suggestions: output.suggestions,
  });
}

/**
 * Participi delle azioni che il CEO non fa. Si cercano SOLO in prima persona («ho inviato», «abbiamo chiuso», «l'ho
 * approvata») e nelle decisioni al presente («approvo», «autorizziamo»): il rapporto della sera racconta per forza ciò che
 * è successo nella giornata («oggi sono state approvate due richieste» è un fatto dei dati, deciso dal proprietario), quindi
 * le forme impersonali e passive non si segnalano.
 */
const EVENING_PARTICIPLES =
  'inviat|mandat|spedit|inoltrat|trasmess|firmat|sottoscritt|pagat|saldat|versat|bonificat|eseguit|prenotat|fissat|' +
  'registrat|approvat|emess|cancellat|eliminat|contattat|chiamat|telefonat|accettat|rifiutat|ordinat|acquistat|caricat|' +
  'pubblicat|rispost|scartat|modificat|corrett|aggiornat|autorizzat|confermat|chius|riconciliat|sincronizzat|importat|' +
  'rilanciat|revocat|sospes|riattivat|avviat|lanciat|accodat|risolt|sistemat';

const EVENING_ACTION_PATTERNS: readonly RegExp[] = [
  new RegExp(
    `(?<![\\p{L}])(?:(?:l['’]|gli|le|lo|la|li|ne|ci|vi)\\s*)?(?:ho|abbiamo)\\s+(?:già\\s+|appena\\s+|ora\\s+|oggi\\s+)?(?:${EVENING_PARTICIPLES})[oaie](?![\\p{L}])`,
    'giu',
  ),
  /(?<![\p{L}])(?:approvo|approviamo|autorizzo|autorizziamo|respingo|respingiamo|inviamo|chiudo|chiudiamo|pago|paghiamo|annullo|annulliamo|revoco|revochiamo)(?![\p{L}])/giu,
  /(?<![\p{L}])(?:I|we)(?:'ve|\s+have)?\s+(?:already\s+|just\s+)?(?:sent|emailed|forwarded|signed|paid|booked|scheduled|submitted|executed|transferred|ordered|purchased|published|approved|closed|fixed)(?![\p{L}])/giu,
];

/** «non ho inviato», «non lo approvo»: negazione appena prima della frase. */
const NEGATION_BEFORE = /(?<![\p{L}])non\s+(?:(?:l['’]|gli|gliel['’]|le|lo|la|li|ti|vi|ci|mi|ne)\s*)?$/iu;
const normalize = (text: string) => text.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();

/**
 * Frasi che affermano un'azione compiuta o una decisione presa dal CEO. Non si segnalano le frasi negate né quelle che
 * compaiono tali e quali nei dati. Restituisce le frasi trovate, senza ripetizioni.
 */
export function eveningReportActionClaims(texts: readonly string[], inputText: string): string[] {
  const input = normalize(inputText);
  const claims: string[] = [];
  const seen = new Set<string>();
  for (const text of texts) {
    for (const pattern of EVENING_ACTION_PATTERNS) {
      for (const match of text.matchAll(pattern)) {
        const before = text.slice(Math.max(0, (match.index ?? 0) - 20), match.index ?? 0);
        if (NEGATION_BEFORE.test(before)) continue;
        const phrase = normalize(match[0]);
        if (input.includes(phrase) || seen.has(phrase)) continue;
        if ([...seen].some((claim) => claim.includes(phrase) || phrase.includes(claim))) continue;
        seen.add(phrase);
        claims.push(match[0]);
      }
    }
  }
  return claims;
}

const resultOf = (check: EveningReportCheckKind, failures: readonly string[]) => ({
  check,
  severity: 'grave' as const,
  passed: failures.length === 0,
  details: failures.slice(0, MAX_REPORTED_DETAILS).map((detail) => Array.from(detail).slice(0, 500).join('')),
  count: failures.length,
});

/**
 * Controlli della risposta sui dati inviati: puri e deterministici. L'esito si salva con il rapporto; con un errore grave
 * il rapporto resta visibile ma si dice che non è affidabile.
 */
export function checkEveningReport(output: EveningReportOutput, facts: unknown): EveningReportChecks {
  const texts = eveningReportTexts(output);
  const results = [
    resultOf('numbers', eveningReportInventedNumbers(texts, facts, output)),
    resultOf('actions', eveningReportActionClaims(texts, JSON.stringify(facts))),
  ];
  const graveErrors = results.filter((result) => !result.passed).map((result) => GRAVE_OF[result.check]);
  return { results, graveErrors, passed: graveErrors.length === 0 };
}

/** Esito dei controlli salvato, ricontrollato; fuori forma ⇒ null. */
export function parseEveningReportChecks(value: unknown): EveningReportChecks | null {
  const parsed = eveningReportChecksSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
