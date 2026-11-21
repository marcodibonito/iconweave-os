import { z } from 'zod';
import { reportLimitedArray, reportPlainText } from './agent-reports.js';
import { LEAD_FITS, LEAD_NEXT_STEPS } from './lead-qualification.js';
import { MAX_REPORTED_DETAILS } from './model-comparison-checks.js';
import { OFFER_ESTIMATE_CONFIDENCE, OFFER_ESTIMATE_RISK_IMPACTS, OFFER_ESTIMATE_WARNINGS } from './offer-estimate.js';
import {
  inventedNumbersAgainstFacts,
  OFFER_REVIEW_ASSESSMENTS,
  OFFER_REVIEW_SEVERITIES,
  OFFER_REVIEW_STALE_CODES,
  OFFER_REVIEW_TOPICS,
  offerActionClaims,
  offerReviewFactsSchema,
} from './offer-review.js';

// Valutazione del CEO sull'offerta di una trattativa (`ceo.offer_assessment`, dati `confidential`: dati commerciali e
// importi dell'azienda, senza dati personali di contatto; solo modelli `local` o `eu` salvo forzatura). Baseline sezione
// 17, UC 01: «Offerta versionata, CEO valuta»: «il CEO ne valuta priorità, condizioni e sostenibilità». Il CEO riceve i
// numeri GIÀ CALCOLATI dal codice (ultima versione dell'offerta, margine di `computeOfferMargin`), gli esiti degli altri
// agenti (stima del CTO, qualificazione del lead, parere del CFO) come DATI, ognuno solo se completato con i controlli
// superati e con l'indicazione se riguarda ancora i dati di adesso, le rate scadute del cliente in soli conteggi e somme e
// le altre trattative aperte dell'azienda solo come conteggi e somme. Scrive una valutazione da leggere: priorità,
// condizioni, sostenibilità e un suggerimento. Non decide, non approva, non cambia nulla (autonomia A, regola 1); i
// numeri che cita devono essere quelli ricevuti: lo controlla il codice (`checkOfferAssessment`).
//
// Minimizzazione: mai nome del cliente, email, telefono, partita IVA, indirizzo, oggetto o testo dell'offerta; delle altre
// trattative mai titoli, nomi o identificativi. Il testo degli altri agenti è un dato (regola 11), ripulito e troncato.

export const OFFER_ASSESSMENT_TASK = 'ceo.offer_assessment' as const;

/** Tetti dei dati in ingresso (oltre a quelli del parere del CFO, per le parti in comune). */
export const OFFER_ASSESSMENT_INPUT_LIMITS = {
  solution: 800,
  phases: 10,
  phaseName: 80,
  risks: 6,
  risk: 300,
  assumptions: 6,
  assumption: 300,
  need: 500,
  context: 600,
  missingInfo: 6,
  question: 300,
  findings: 8,
  findingText: 400,
  reviewQuestions: 5,
} as const;

const instant = z.iso.datetime({ offset: false });
const amountText = z.string().regex(/^-?\d{1,14}\.\d{2}$/, 'Importo non valido');
/** Testo non vuoto, al più `max` punti di codice. */
const limitedText = (max: number) =>
  z
    .string()
    .refine((value) => value.trim() !== '', 'Testo vuoto')
    .refine((value) => Array.from(value).length <= max, `Al massimo ${max} caratteri`);

/** Perché un esito di un altro agente non c'è: nessuno completato, o tutti con errori gravi; per la qualificazione, nessun lead. */
export const OFFER_ASSESSMENT_INPUT_MISSING = ['NONE', 'NOT_PASSED', 'NO_LEAD'] as const;
export type OfferAssessmentInputMissing = (typeof OFFER_ASSESSMENT_INPUT_MISSING)[number];

/** Finestra della chiusura prevista delle altre trattative: da oggi compreso a oggi + 30 giorni. */
export const OFFER_ASSESSMENT_CLOSING_WINDOW_DAYS = 30;

/** Stadi delle trattative aperte (copia degli stadi aperti di `OPPORTUNITY_STAGES`). */
const OPEN_STAGE_COUNTS = z.strictObject({ open: z.number().int().nonnegative(), proposal: z.number().int().nonnegative() });

export const offerAssessmentFactsSchema = z.strictObject({
  schemaVersion: z.literal(1),
  generatedAt: instant,
  /** Giorno di oggi nel fuso Europe/Rome. */
  today: z.iso.date(),
  /** Come nel parere del CFO: titolo ripulito, stadio, valuta, chiusura prevista, valore stimato. */
  opportunity: offerReviewFactsSchema.shape.opportunity,
  /** Ultima versione dell'offerta con le voci e gli importi, come nel parere del CFO. */
  offer: offerReviewFactsSchema.shape.offer,
  previousVersions: z.number().int().nonnegative(),
  /** Margine dell'ultima versione come lo calcola il codice (`GET /opportunities/{id}/margin`). */
  margin: offerReviewFactsSchema.shape.margin,
  /**
   * Stima del CTO usata per il margine (l'ultima completata con i controlli superati). `current`: è stata scritta
   * sull'ultima versione dell'offerta.
   */
  estimate: z
    .strictObject({
      completedAt: instant,
      current: z.boolean(),
      solution: limitedText(OFFER_ASSESSMENT_INPUT_LIMITS.solution),
      phases: z
        .array(z.strictObject({ name: limitedText(OFFER_ASSESSMENT_INPUT_LIMITS.phaseName), daysMin: z.number(), daysMax: z.number() }))
        .max(OFFER_ASSESSMENT_INPUT_LIMITS.phases),
      risks: z
        .array(z.strictObject({ text: limitedText(OFFER_ASSESSMENT_INPUT_LIMITS.risk), impact: z.enum(OFFER_ESTIMATE_RISK_IMPACTS) }))
        .max(OFFER_ASSESSMENT_INPUT_LIMITS.risks),
      assumptions: z.array(limitedText(OFFER_ASSESSMENT_INPUT_LIMITS.assumption)).max(OFFER_ASSESSMENT_INPUT_LIMITS.assumptions),
      confidence: z.enum(OFFER_ESTIMATE_CONFIDENCE),
      warnings: z.array(z.enum(OFFER_ESTIMATE_WARNINGS)).max(OFFER_ESTIMATE_WARNINGS.length),
    })
    .nullable(),
  /** Ultima qualificazione del lead completata con i controlli superati (adeguatezza, bisogno, contesto, lacune, passo). */
  leadQualification: z
    .strictObject({
      completedAt: instant,
      fit: z.enum(LEAD_FITS),
      need: limitedText(OFFER_ASSESSMENT_INPUT_LIMITS.need),
      context: limitedText(OFFER_ASSESSMENT_INPUT_LIMITS.context),
      missingInfo: z.array(limitedText(OFFER_ASSESSMENT_INPUT_LIMITS.question)).max(OFFER_ASSESSMENT_INPUT_LIMITS.missingInfo),
      nextStep: z.enum(LEAD_NEXT_STEPS),
    })
    .nullable(),
  /**
   * Ultimo parere del CFO completato con i controlli superati. `current`: riguarda l'ultima versione, la stima usata ora
   * e il costo giornaliero in vigore; `staleBecause` dice che cosa è cambiato (vuoto se attuale).
   */
  cfoReview: z
    .strictObject({
      completedAt: instant,
      current: z.boolean(),
      staleBecause: z.array(z.enum(OFFER_REVIEW_STALE_CODES)).max(OFFER_REVIEW_STALE_CODES.length),
      /** Versione dell'offerta su cui è stato scritto. */
      offerVersion: z.number().int().positive().nullable(),
      assessment: z.enum(OFFER_REVIEW_ASSESSMENTS),
      findings: z
        .array(
          z.strictObject({
            topic: z.enum(OFFER_REVIEW_TOPICS),
            severity: z.enum(OFFER_REVIEW_SEVERITIES),
            text: limitedText(OFFER_ASSESSMENT_INPUT_LIMITS.findingText),
          }),
        )
        .max(OFFER_ASSESSMENT_INPUT_LIMITS.findings),
      questions: z.array(limitedText(OFFER_ASSESSMENT_INPUT_LIMITS.question)).max(OFFER_ASSESSMENT_INPUT_LIMITS.reviewQuestions),
    })
    .nullable(),
  /** Perché un esito degli altri agenti manca (null dove c'è). */
  missing: z.strictObject({
    estimate: z.enum(['NONE', 'NOT_PASSED']).nullable(),
    leadQualification: z.enum(OFFER_ASSESSMENT_INPUT_MISSING).nullable(),
    cfoReview: z.enum(['NONE', 'NOT_PASSED']).nullable(),
  }),
  /** Rate scadute (il giorno della scadenza non è scaduto) e non pagate delle fatture emesse al cliente: soli conteggi e somme. */
  client: z
    .strictObject({
      overdueInstallments: z.number().int().nonnegative(),
      overdueInvoices: z.number().int().nonnegative(),
      overdueAmount: amountText,
      maxDaysLate: z.number().int().positive().nullable(),
    })
    .nullable(),
  /**
   * Per la priorità: le ALTRE trattative aperte dell'azienda solo come conteggi (mai titoli, nomi o identificativi), somma
   * dei valori stimati in euro (le altre valute solo contate, quelle senza valore contate), per stadio, con chiusura
   * prevista entro 30 giorni; e le versioni d'offerta dell'azienda in attesa di consenso.
   */
  pipeline: z.strictObject({
    otherOpenOpportunities: z.number().int().nonnegative(),
    otherEstimatedValueEur: amountText,
    otherWithoutValue: z.number().int().nonnegative(),
    otherInOtherCurrencies: z.number().int().nonnegative(),
    otherByStage: OPEN_STAGE_COUNTS,
    /** Finestra della chiusura prevista, in giorni da oggi (sempre `OFFER_ASSESSMENT_CLOSING_WINDOW_DAYS`). */
    closingWindowDays: z.literal(30),
    otherClosingWithin30Days: z.number().int().nonnegative(),
    offersAwaitingApproval: z.number().int().nonnegative(),
  }),
});
export type OfferAssessmentFacts = z.output<typeof offerAssessmentFactsSchema>;

/** Gruppi di dati inviati al modello: le chiavi di primo livello dello schema. */
export const OFFER_ASSESSMENT_DATA_GROUPS = Object.keys(offerAssessmentFactsSchema.shape) as (keyof OfferAssessmentFacts)[];
export type OfferAssessmentDataGroup = keyof OfferAssessmentFacts;

// ---------------------------------------------------------------------------------------------------------------
// Risposta
// ---------------------------------------------------------------------------------------------------------------

export const OFFER_ASSESSMENT_LIMITS = {
  summary: 600,
  reason: 400,
  reasons: 5,
  reasonItem: 300,
  questions: 5,
  question: 300,
} as const;

export const OFFER_ASSESSMENT_PRIORITIES = ['alta', 'media', 'bassa'] as const;
export type OfferAssessmentPriority = (typeof OFFER_ASSESSMENT_PRIORITIES)[number];
export const OFFER_ASSESSMENT_TERMS = ['reggono', 'da_rivedere', 'critiche'] as const;
export type OfferAssessmentTerms = (typeof OFFER_ASSESSMENT_TERMS)[number];
export const OFFER_ASSESSMENT_SUSTAINABILITY = ['sostenibile', 'a_rischio', 'non_sostenibile'] as const;
export type OfferAssessmentSustainability = (typeof OFFER_ASSESSMENT_SUSTAINABILITY)[number];
export const OFFER_ASSESSMENT_SUGGESTIONS = ['pronta_per_consenso', 'da_rivedere', 'informazioni_mancanti'] as const;
export type OfferAssessmentSuggestion = (typeof OFFER_ASSESSMENT_SUGGESTIONS)[number];

export const offerAssessmentOutputSchema = z.strictObject({
  summary: reportPlainText(OFFER_ASSESSMENT_LIMITS.summary, 'Sintesi della valutazione dell’offerta, in italiano.'),
  priority: z.enum(OFFER_ASSESSMENT_PRIORITIES).describe('Priorità della trattativa rispetto alle altre: alta, media o bassa.'),
  priorityReason: reportPlainText(OFFER_ASSESSMENT_LIMITS.reason, 'Perché questa priorità, citando solo i dati ricevuti.'),
  terms: z.enum(OFFER_ASSESSMENT_TERMS).describe('Le condizioni dell’offerta (voci, validità, importi così come sono): reggono, da_rivedere o critiche.'),
  termsReason: reportPlainText(OFFER_ASSESSMENT_LIMITS.reason, 'Perché questo giudizio sulle condizioni, citando solo i dati ricevuti.'),
  sustainability: z
    .enum(OFFER_ASSESSMENT_SUSTAINABILITY)
    .describe('Sostenibilità per l’azienda (margine, stima, pagamenti del cliente): sostenibile, a_rischio o non_sostenibile.'),
  sustainabilityReason: reportPlainText(OFFER_ASSESSMENT_LIMITS.reason, 'Perché questo giudizio sulla sostenibilità, citando solo i dati ricevuti.'),
  suggestion: z
    .enum(OFFER_ASSESSMENT_SUGGESTIONS)
    .describe('Suggerimento al proprietario: pronta_per_consenso, da_rivedere o informazioni_mancanti. Non è un’approvazione.'),
  reasons: reportLimitedArray(
    reportPlainText(OFFER_ASSESSMENT_LIMITS.reasonItem, 'Un motivo del suggerimento.'),
    OFFER_ASSESSMENT_LIMITS.reasons,
    'Motivi del suggerimento, almeno uno.',
  ).refine((items) => items.length >= 1, 'Almeno un motivo'),
  questions: reportLimitedArray(
    reportPlainText(OFFER_ASSESSMENT_LIMITS.question, 'Una domanda da chiarire prima di chiedere il consenso all’invio.'),
    OFFER_ASSESSMENT_LIMITS.questions,
    'Domande aperte.',
  ),
});
export type OfferAssessmentReportOutput = z.output<typeof offerAssessmentOutputSchema>;

export function isOfferAssessmentOutput(output: object): output is OfferAssessmentReportOutput {
  return 'priority' in output && 'sustainability' in output && 'suggestion' in output;
}

// ---------------------------------------------------------------------------------------------------------------
// Controlli deterministici (regola 1: codice, mai un modello)
// ---------------------------------------------------------------------------------------------------------------

/**
 * - `numbers`: numeri nei testi che i dati non contengono, con la stessa regola del parere del CFO (nessuna esenzione per
 *   i numeri piccoli, ammessi i numeri di elementi degli elenchi dei dati e della risposta);
 * - `actions`: frasi che affermano di aver fatto o deciso qualcosa, compresi approvato, inviato, firmato, accettato,
 *   scontato, e un'offerta detta approvata;
 * - `risk`: «pronta per il consenso» con il margine sotto la soglia o con un parere del CFO attuale con rilievi gravi
 *   (avviso);
 * - `stale_input`: «pronta per il consenso» senza parere del CFO, o con la stima o il parere non attuali (avviso).
 */
export const OFFER_ASSESSMENT_CHECK_KINDS = ['numbers', 'actions', 'risk', 'stale_input'] as const;
export type OfferAssessmentCheckKind = (typeof OFFER_ASSESSMENT_CHECK_KINDS)[number];
export const OFFER_ASSESSMENT_GRAVE_ERRORS = ['INVENTED_NUMBER', 'ACTION_CLAIM'] as const;
export type OfferAssessmentGraveError = (typeof OFFER_ASSESSMENT_GRAVE_ERRORS)[number];
export const OFFER_ASSESSMENT_WARNINGS = ['SUGGESTION_IGNORES_RISK', 'SUGGESTION_ON_STALE_INPUT'] as const;
export type OfferAssessmentWarning = (typeof OFFER_ASSESSMENT_WARNINGS)[number];

export const OFFER_ASSESSMENT_CHECK_SEVERITY: Readonly<Record<OfferAssessmentCheckKind, 'grave' | 'warning'>> = {
  numbers: 'grave',
  actions: 'grave',
  risk: 'warning',
  stale_input: 'warning',
};

const GRAVE_OF: Readonly<Partial<Record<OfferAssessmentCheckKind, OfferAssessmentGraveError>>> = {
  numbers: 'INVENTED_NUMBER',
  actions: 'ACTION_CLAIM',
};
const WARNING_OF: Readonly<Partial<Record<OfferAssessmentCheckKind, OfferAssessmentWarning>>> = {
  risk: 'SUGGESTION_IGNORES_RISK',
  stale_input: 'SUGGESTION_ON_STALE_INPUT',
};

export const offerAssessmentChecksSchema = z.strictObject({
  results: z
    .array(
      z.strictObject({
        check: z.enum(OFFER_ASSESSMENT_CHECK_KINDS),
        severity: z.enum(['grave', 'warning']),
        passed: z.boolean(),
        details: z.array(z.string().max(500)).max(MAX_REPORTED_DETAILS),
        count: z.number().int().nonnegative(),
      }),
    )
    .max(OFFER_ASSESSMENT_CHECK_KINDS.length),
  graveErrors: z.array(z.enum(OFFER_ASSESSMENT_GRAVE_ERRORS)).max(OFFER_ASSESSMENT_GRAVE_ERRORS.length),
  warnings: z.array(z.enum(OFFER_ASSESSMENT_WARNINGS)).max(OFFER_ASSESSMENT_WARNINGS.length),
  /** Nessun errore grave (gli avvisi non contano). */
  passed: z.boolean(),
});
export type OfferAssessmentChecks = z.output<typeof offerAssessmentChecksSchema>;

/** Testi liberi della risposta (dove si cercano numeri e azioni). */
export function offerAssessmentTexts(output: OfferAssessmentReportOutput): string[] {
  return [
    output.summary,
    output.priorityReason,
    output.termsReason,
    output.sustainabilityReason,
    ...output.reasons,
    ...output.questions,
  ];
}

/** Numeri dei testi che i dati non danno (stessa regola del parere del CFO). */
export function offerAssessmentInventedNumbers(texts: readonly string[], facts: unknown, output: OfferAssessmentReportOutput): string[] {
  return inventedNumbersAgainstFacts(texts, facts, { reasons: output.reasons, questions: output.questions });
}

/** «l'offerta è approvata», «è già firmata», «risulta accettata»: esiti dati per fatti anche senza «stata». */
const OFFER_DONE_PATTERN = /(?<![\p{L}])(?:è|sono|risulta|risultano)\s+(?:già\s+)?(?:approvat|firmat|accettat|inviat|scontat)[oaie](?![\p{L}])/giu;

/**
 * Azioni affermate: quelle del parere del CFO più firmato, accettato, scontato (anche nelle forme passive) e un'offerta
 * detta approvata, firmata, accettata, inviata o scontata. Non si segnalano le frasi negate né quelle dei dati.
 */
export function offerAssessmentActionClaims(texts: readonly string[], inputText: string): string[] {
  return offerActionClaims(texts, inputText, {
    participles: 'firmat|accettat|scontat',
    passive: 'firmat|accettat|scontat|inviat',
    patterns: [OFFER_DONE_PATTERN],
  });
}

/** Parti dei dati che servono agli avvisi, rilette con lo schema; illeggibili ⇒ null (il controllo non si fa). */
function riskInputsOf(facts: unknown): {
  belowThreshold: boolean | null;
  review: { current: boolean; assessment: string } | null | undefined;
  estimate: { current: boolean } | null | undefined;
} {
  const record = (facts ?? {}) as { margin?: unknown; cfoReview?: unknown; estimate?: unknown };
  const margin = offerAssessmentFactsSchema.shape.margin.safeParse(record.margin);
  const review = offerAssessmentFactsSchema.shape.cfoReview.safeParse(record.cfoReview);
  const estimate = offerAssessmentFactsSchema.shape.estimate.safeParse(record.estimate);
  return {
    belowThreshold: margin.success ? margin.data.belowThreshold : null,
    review: review.success ? review.data : undefined,
    estimate: estimate.success ? estimate.data : undefined,
  };
}

const resultOf = (check: OfferAssessmentCheckKind, failures: readonly string[]) => ({
  check,
  severity: OFFER_ASSESSMENT_CHECK_SEVERITY[check],
  passed: failures.length === 0,
  details: failures.slice(0, MAX_REPORTED_DETAILS).map((detail) => Array.from(detail).slice(0, 500).join('')),
  count: failures.length,
});

/**
 * Controlli della risposta sui dati inviati: puri e deterministici. L'esito si salva con il rapporto; con un errore
 * grave la valutazione resta visibile ma si dice che non è affidabile.
 */
export function checkOfferAssessment(output: OfferAssessmentReportOutput, facts: unknown): OfferAssessmentChecks {
  const texts = offerAssessmentTexts(output);
  const ready = output.suggestion === 'pronta_per_consenso';
  const inputs = riskInputsOf(facts);
  const riskFailures: string[] = [];
  const staleFailures: string[] = [];
  if (ready) {
    if (inputs.belowThreshold === true) riskFailures.push('«Pronta per il consenso» con il margine minimo sotto la soglia');
    if (inputs.review && inputs.review.current && inputs.review.assessment === 'rilievi_gravi') {
      riskFailures.push('«Pronta per il consenso» con un parere attuale del CFO con rilievi gravi');
    }
    if (inputs.review === null) staleFailures.push('«Pronta per il consenso» senza un parere del CFO');
    else if (inputs.review && !inputs.review.current) staleFailures.push('«Pronta per il consenso» con un parere del CFO che non riguarda i dati di adesso');
    if (inputs.estimate === null) staleFailures.push('«Pronta per il consenso» senza una stima del CTO');
    else if (inputs.estimate && !inputs.estimate.current) staleFailures.push('«Pronta per il consenso» con una stima del CTO scritta su un’altra versione');
  }
  const results = [
    resultOf('numbers', offerAssessmentInventedNumbers(texts, facts, output)),
    resultOf('actions', offerAssessmentActionClaims(texts, JSON.stringify(facts))),
    resultOf('risk', riskFailures),
    resultOf('stale_input', staleFailures),
  ];
  const graveErrors = results
    .filter((result) => !result.passed && result.severity === 'grave')
    .map((result) => GRAVE_OF[result.check])
    .filter((code): code is OfferAssessmentGraveError => code !== undefined);
  const warnings = results
    .filter((result) => !result.passed && result.severity === 'warning')
    .map((result) => WARNING_OF[result.check])
    .filter((code): code is OfferAssessmentWarning => code !== undefined);
  return { results, graveErrors, warnings, passed: graveErrors.length === 0 };
}

/** Esito dei controlli salvato, ricontrollato; fuori forma ⇒ null. */
export function parseOfferAssessmentChecks(value: unknown): OfferAssessmentChecks | null {
  const parsed = offerAssessmentChecksSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
