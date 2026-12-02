import { z } from 'zod';
import {
  reportLimitedArray,
  reportPlainText,
  SYSTEM_REPORT_CODES,
  SYSTEM_REPORT_LEVELS,
  SYSTEM_REPORT_RUN_STATUSES,
  SYSTEM_REPORT_SEVERITIES,
  type SystemReportCode,
} from './agent-reports.js';
import { DEADLINE_KINDS } from './deadlines.js';
import { FINANCE_REASON_CODES, FINANCE_SIGNAL_CODES, type FinanceAgingBucketCode, type FinanceSignalTrigger } from './finance.js';

// Briefing del mattino del CEO (`ceo.briefing`, dati `confidential`), chiesto a mano dal proprietario. Il CEO, in
// autonomia A (osservatore), riceve un riassunto della giornata dell'azienda fatto SOLO di conteggi, codici di insiemi
// chiusi, date, ore e somme esatte in euro come stringhe decimali (le altre valute solo contate), e scrive un briefing
// da leggere: priorità del giorno, punti da guardare, suggerimenti. Non decide e non avvia nulla (regole 1 e 9).
//
// Lo schema dei dati è CHIUSO (`.strict()` a ogni livello): nessun campo può portare nomi, ragioni sociali, email,
// oggetti, numeri di documento, partite IVA, note o testi liberi. Un codice letto fuori elenco diventa `OTHER`.

const count = z.number().int().nonnegative();
const instant = z.iso.datetime({ offset: false });
/** Somma esatta in euro con due decimali, anche negativa (note di credito sottratte, saldi). */
const euro = z.string().regex(/^-?\d{1,13}\.\d{2}$/, 'Importo in euro con due decimali');
/** Percentuale o punti con al più due decimali, anche negativi. */
const decimal = z.string().regex(/^-?\d{1,6}(?:\.\d{1,2})?$/, 'Numero decimale');
const code = z.enum(SYSTEM_REPORT_CODES as [SystemReportCode, ...SystemReportCode[]]);

/** Tipi di scadenza più `OTHER` (tipo letto fuori elenco). */
export const BRIEFING_DEADLINE_KINDS = [...DEADLINE_KINDS, 'OTHER'] as const;
export type BriefingDeadlineKind = (typeof BRIEFING_DEADLINE_KINDS)[number];

/** Fasce dello scaduto, nell'ordine del cruscotto. */
export const BRIEFING_AGING_BUCKETS = ['days_1_30', 'days_31_60', 'days_61_90', 'days_over_90'] as const satisfies readonly FinanceAgingBucketCode[];

/** Segnali del cruscotto, condizioni scattate e motivi del «non valutato», più `OTHER`. */
export const BRIEFING_SIGNAL_CODES = [...FINANCE_SIGNAL_CODES, 'OTHER'] as const;
export const BRIEFING_SIGNAL_SEVERITIES = ['attention', 'warning'] as const;
export const BRIEFING_SIGNAL_TRIGGERS = [
  'OVERDUE_SHARE',
  'TOP_CLIENT_SHARE',
  'GROWTH_GAP',
  'AVERAGE_DAYS',
  'WORSENING_DAYS',
  'NEGATIVE_BALANCE',
  'REVENUE_CHANGE',
  'RENEWALS_COUNT',
  'TAX_PAYMENTS_OVERDUE',
  'SUPPLIER_OVERDUE',
  'NO_PAID_INSTALLMENTS',
  'OTHER',
] as const satisfies readonly (FinanceSignalTrigger | 'OTHER')[];
export const BRIEFING_REASON_CODES = [...FINANCE_REASON_CODES, 'OTHER'] as const;

/** Codice letto ⇒ codice dell'elenco chiuso; fuori elenco (o assente) ⇒ `OTHER`. */
export function briefingCode<const T extends readonly string[]>(values: T, value: unknown): T[number] {
  return typeof value === 'string' && values.includes(value) ? (value as T[number]) : ('OTHER' as T[number]);
}

/** Scadenze aperte di una finestra, per tipo: conteggio e somma in euro dei record d'origine con un importo in euro. */
const deadlineWindowSchema = z.strictObject({
  total: count,
  byKind: z
    .array(
      z.strictObject({
        kind: z.enum(BRIEFING_DEADLINE_KINDS),
        count: count.min(1),
        /** Somma in euro dei record d'origine con un importo in euro; null se nessuno lo ha. */
        amount: euro.nullable(),
        /** Quante hanno un importo in euro (sommate in `amount`). */
        withAmount: count,
        /** Quante hanno un importo in un'altra valuta (contate, mai sommate). */
        otherCurrency: count,
      }),
    )
    .max(BRIEFING_DEADLINE_KINDS.length),
});

const dueWindowSchema = z.strictObject({ amount: euro, installments: count });

/** Crediti (fatture emesse) o debiti (fatture ricevute): rate valide non pagate, in euro, note di credito sottratte. */
const agingSchema = z.strictObject({
  open: euro,
  openInstallments: count,
  /** Scadenza prima di oggi (il giorno della scadenza non è scaduto). */
  overdue: euro,
  overdueInstallments: count,
  overdueBuckets: z
    .array(z.strictObject({ code: z.enum(BRIEFING_AGING_BUCKETS), amount: euro, installments: count }))
    .length(BRIEFING_AGING_BUCKETS.length),
  /** Da oggi compreso a oggi + 7 e + 30 giorni compresi. */
  dueNext7Days: dueWindowSchema,
  dueNext30Days: dueWindowSchema,
  /** Rate senza scadenza. */
  undatedInstallments: count,
  /** Rate non pagate in un'altra valuta: contate, mai sommate. */
  otherCurrencyInstallments: count,
  /** Rate scadute ma nessun pagamento registrato negli ultimi 12 mesi: numeri non affidabili. */
  paymentsNotRecorded: z.boolean(),
});

const measureSchema = z.discriminatedUnion('unit', [
  z.strictObject({ unit: z.literal('percent'), value: decimal }),
  z.strictObject({ unit: z.literal('points'), value: decimal }),
  z.strictObject({ unit: z.literal('amount'), value: euro, currency: z.literal('EUR') }),
  z.strictObject({ unit: z.literal('days'), value: z.number().int() }),
  z.strictObject({ unit: z.literal('count'), value: count }),
]);

/** Ultima esecuzione di un collegamento: stato chiuso, codice d'esito chiuso, ore trascorse (intere, per difetto). */
const runSchema = z.strictObject({
  /** Un'esecuzione accodata o in corso. */
  active: z.boolean(),
  lastRun: z
    .strictObject({
      status: z.enum(SYSTEM_REPORT_RUN_STATUSES),
      outcomeCode: code.nullable(),
      hoursSinceRequested: count,
      hoursSinceFinished: count.nullable(),
    })
    .nullable(),
});

/**
 * Consensi nella versione 1 dei dati (rapporti chiesti prima della puntata 68): `pending` contava TUTTE le richieste
 * `PENDING`, anche quelle in coda per il tetto giornaliero e non ancora presentate al proprietario.
 */
export const briefingApprovalsV1Schema = z.strictObject({
  pending: count,
  /** Ore dalla richiesta più vecchia in attesa (intere, per difetto); null se nessuna. */
  oldestPendingHours: count.nullable(),
  /** Consensi dati e non usati che scadono entro 24 ore. */
  approvedExpiringWithin24h: count,
});

/**
 * Consensi dalla versione 2 dei dati (puntata 68): da decidere sono SOLO le richieste presentate al proprietario; quelle
 * in coda per il tetto giornaliero (regola 6) si contano a parte, con l'età della più vecchia e il giorno previsto per
 * l'ultima (stessa regola di `/approvazioni`). Mai identificativi, agenti od operazioni.
 */
export const briefingApprovalsSchema = z.strictObject({
  /** Presentate e in attesa della decisione del proprietario. */
  pending: count,
  /** Ore dalla richiesta più vecchia tra le presentate in attesa (intere, per difetto); null se nessuna. */
  oldestPendingHours: count.nullable(),
  /** In coda per il tetto giornaliero: `PENDING` non ancora presentate. Non sono arretrato del proprietario. */
  queued: count,
  /** Ore dalla richiesta più vecchia in coda (intere, per difetto); null se la coda è vuota. */
  oldestQueuedHours: count.nullable(),
  /** Giorno previsto (Europe/Rome) per presentare l'ultima in coda; null se la coda è vuota. */
  lastQueuedExpectedDay: z.iso.date().nullable(),
  /** Consensi dati e non usati che scadono entro 24 ore. */
  approvedExpiringWithin24h: count,
});

/** Versione corrente dei dati del briefing: le richieste nuove producono solo questa. */
export const BRIEFING_FACTS_SCHEMA_VERSION = 2;

export const briefingFactsSchema = z.strictObject({
  schemaVersion: z.literal(BRIEFING_FACTS_SCHEMA_VERSION),
  generatedAt: instant,
  /** Giorno di oggi nel fuso Europe/Rome. */
  today: z.iso.date(),
  /** Valuta di tutte le somme. */
  currency: z.literal('EUR'),
  emergencyStop: z.strictObject({ active: z.boolean(), since: instant.nullable() }),
  /** Scadenze aperte: scadute, di oggi, nei prossimi 7 giorni (da domani a oggi + 7). */
  deadlines: z.strictObject({ overdue: deadlineWindowSchema, dueToday: deadlineWindowSchema, next7Days: deadlineWindowSchema }),
  receivables: agingSchema,
  payables: agingSchema,
  /** Cassa attesa del cruscotto (finestre da oggi compreso): non è un saldo di banca. */
  cashOutlook: z.strictObject({
    windows: z.array(z.strictObject({ days: count, inflows: euro, outflows: euro, balance: euro })).max(5),
    alreadyOverdue: z.strictObject({ receivables: euro, payables: euro, taxPayments: euro, taxPaymentCount: count }),
    taxPaymentsToComplete: count,
    commissionsPayable: euro,
  }),
  /** Segnali del cruscotto per l'anno in corso: scattati (misurato e soglia) e non valutati (motivo). */
  signals: z.strictObject({
    active: z
      .array(
        z.strictObject({
          code: z.enum(BRIEFING_SIGNAL_CODES),
          severity: z.enum(BRIEFING_SIGNAL_SEVERITIES),
          trigger: z.enum(BRIEFING_SIGNAL_TRIGGERS),
          measured: measureSchema,
          threshold: measureSchema,
        }),
      )
      .max(20),
    notEvaluated: z.array(z.strictObject({ code: z.enum(BRIEFING_SIGNAL_CODES), reason: z.enum(BRIEFING_REASON_CODES) })).max(20),
  }),
  sales: z.strictObject({
    leads: z.strictObject({
      new: count,
      qualifying: count,
      qualified: count,
      discarded: count,
      converted: count,
      /** Nati negli ultimi 7 giorni. */
      createdLast7Days: count,
    }),
    opportunities: z.strictObject({
      /** Aperte (fasi `open` e `proposal`), in ogni valuta. */
      open: count,
      /** Valore stimato delle aperte in euro. */
      openValue: euro,
      openWithoutValue: count,
      openOtherCurrency: count,
      /** Aperte con chiusura prevista da oggi a oggi + 30 giorni: numero (ogni valuta) e valore in euro. */
      closingWithin30Days: z.strictObject({ count, value: euro }),
      /** Aperte con la chiusura prevista già passata. */
      expectedCloseOverdue: count,
    }),
  }),
  mail: z.strictObject({ candidatesPending: count }),
  taxPayments: z.strictObject({
    /** Bozze complete (importo e scadenza): da confermare. */
    draftsToConfirm: count,
    /** Bozze senza importo o senza scadenza: da compilare. */
    draftsToComplete: count,
  }),
  commissions: z.strictObject({
    toPayNow: euro,
    payableRows: count,
    agentsToPay: count,
    toRecover: euro,
    openReviews: count,
  }),
  approvals: briefingApprovalsSchema,
  /** Azioni esterne con esito incerto (`UNKNOWN`, `RECONCILING`), e quelle aperte da oltre 24 ore. */
  actions: z.strictObject({ uncertain: count, uncertainOver24h: count }),
  outboundEmails: z.strictObject({ uncertain: count, approvedNotSent: count }),
  connections: z.strictObject({ fattureInCloud: runSchema, mailLeads: runSchema, mailF24: runSchema, calendar: runSchema }),
});
export type BriefingFacts = z.output<typeof briefingFactsSchema>;

/** Dati della versione 1, salvati con i rapporti chiesti prima della puntata 68: stessa forma, consensi senza la coda. */
export const briefingFactsV1Schema = briefingFactsSchema.extend({
  schemaVersion: z.literal(1),
  approvals: briefingApprovalsV1Schema,
});
export type BriefingFactsV1 = z.output<typeof briefingFactsV1Schema>;

/** Dati salvati di un briefing, di qualunque versione: per rileggere i rapporti già fatti. */
export const briefingStoredFactsSchema = z.discriminatedUnion('schemaVersion', [briefingFactsV1Schema, briefingFactsSchema]);
export type BriefingStoredFacts = z.output<typeof briefingStoredFactsSchema>;
export type BriefingDataGroup = keyof BriefingFacts;
/** Gruppi di dati inviati al modello: le chiavi di primo livello dello schema, nell'ordine dello schema. */
export const BRIEFING_DATA_GROUPS = Object.keys(briefingFactsSchema.shape) as BriefingDataGroup[];

// ---------------------------------------------------------------------------------------------------------------
// Briefing in uscita
// ---------------------------------------------------------------------------------------------------------------

/** Aree della giornata a cui una voce del briefing si riferisce. */
export const BRIEFING_AREAS = [
  'deadlines',
  'receivables',
  'payables',
  'cash',
  'tax',
  'sales',
  'mail',
  'commissions',
  'approvals',
  'actions',
  'connections',
  'other',
] as const;
export type BriefingArea = (typeof BRIEFING_AREAS)[number];

export const BRIEFING_LIMITS = {
  summary: 1200,
  priorities: 5,
  priorityText: 400,
  watchItems: 8,
  watchText: 500,
  suggestions: 6,
  suggestion: 300,
} as const;

export const briefingReportSchema = z.strictObject({
  summary: reportPlainText(BRIEFING_LIMITS.summary, 'Sintesi della giornata in italiano.'),
  status: z
    .enum(SYSTEM_REPORT_LEVELS)
    .describe('ok: niente di urgente; attention: qualcosa da guardare oggi; critical: problema serio da guardare subito.'),
  priorities: reportLimitedArray(
    z.strictObject({
      area: z.enum(BRIEFING_AREAS),
      text: reportPlainText(BRIEFING_LIMITS.priorityText, 'Una priorità del giorno, in italiano.'),
    }),
    BRIEFING_LIMITS.priorities,
    'Priorità del giorno, dalla più importante.',
  ),
  watchItems: reportLimitedArray(
    z.strictObject({
      severity: z.enum(SYSTEM_REPORT_SEVERITIES),
      area: z.enum(BRIEFING_AREAS),
      text: reportPlainText(BRIEFING_LIMITS.watchText, 'Che cosa si osserva nei dati, in italiano.'),
    }),
    BRIEFING_LIMITS.watchItems,
    'Punti da guardare.',
  ),
  suggestions: reportLimitedArray(
    reportPlainText(BRIEFING_LIMITS.suggestion, 'Una cosa che il proprietario può controllare o fare, in italiano.'),
    BRIEFING_LIMITS.suggestions,
    'Suggerimenti per il proprietario.',
  ),
});
export type BriefingReportOutput = z.output<typeof briefingReportSchema>;
