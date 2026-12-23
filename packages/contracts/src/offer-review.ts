import { z } from 'zod';
import { reportLimitedArray, reportPlainText } from './agent-reports.js';
import { MAX_REPORTED_DETAILS, numbersOfValue, actionClaims, extractNumbers } from './model-comparison-checks.js';
import { OFFER_ESTIMATE_CONFIDENCE, OFFER_ESTIMATE_RISK_IMPACTS, OFFER_ESTIMATE_WARNINGS } from './offer-estimate.js';
import { PROPOSAL_STATUSES } from './opportunities.js';
import { MODEL_ITEM_KINDS, SERVICE_CODE_PATTERN, SERVICE_UNITS, VAT_NATURES, VAT_RATES } from './service-catalog.js';

// Parere del CFO sull'offerta di una trattativa (`cfo.offer_review`, dati `confidential`: dati commerciali e importi
// dell'azienda, senza dati personali di contatto; solo modelli `local` o `eu` salvo forzatura). Baseline sezione 17,
// UC 01: «il CFO verifica costi diretti, margine e ipotesi». Il CFO riceve i numeri GIÀ CALCOLATI dal codice (totale e
// voci dell'ultima versione, margine di `computeOfferMargin` con il costo giornaliero dichiarato dal proprietario, la
// stima del CTO usata per il margine, la situazione dei pagamenti del cliente in soli conteggi e somme) e scrive un parere
// da leggere: rilievi per argomento e gravità, domande e suggerimenti. Non ricalcola nulla, non propone prezzi, sconti o
// margini, non decide e non approva (autonomia A, regola 1). I numeri che cita devono essere quelli ricevuti: lo controlla
// il codice (`checkOfferReview`).
//
// Minimizzazione: della trattativa titolo, stadio, valuta, chiusura prevista e valore stimato; dell'ultima versione
// numero, stato, totale, validità e voci (codice, descrizione ripulita e troncata, tipo, quantità, unità, importi); del
// cliente SOLO conteggi e somme esatte in euro delle rate scadute e non pagate, il ritardo massimo e quante fatture gli
// sono state emesse negli ultimi 12 mesi. Mai nomi del cliente, email, telefoni, partite IVA, note o testi liberi.

export const OFFER_REVIEW_TASK = 'cfo.offer_review' as const;

/** Tetti dei dati in ingresso. */
export const OFFER_REVIEW_INPUT_LIMITS = {
  title: 200,
  items: 100,
  itemDescription: 300,
  solution: 800,
  phases: 10,
  phaseName: 80,
  dependencies: 6,
  dependency: 300,
  risks: 6,
  risk: 300,
  assumptions: 6,
  assumption: 300,
} as const;

const instant = z.iso.datetime({ offset: false });
const codeText = z.string().regex(SERVICE_CODE_PATTERN, 'Codice non valido');
const quantityText = z.string().regex(/^\d{1,8}(?:\.\d{1,2})?$/, 'Quantità non valida');
/** Importo con due decimali, anche negativo (un margine può esserlo). */
const amountText = z.string().regex(/^-?\d{1,14}\.\d{2}$/, 'Importo non valido');
/** Percentuale con al più due decimali, anche negativa (margine in perdita). */
const percentText = z.string().regex(/^-?\d{1,9}(?:\.\d{1,2})?$/, 'Percentuale non valida');
/** Giornate con una cifra decimale, come le dà il calcolo del margine («12.5», «10.0»). */
const daysText = z.string().regex(/^\d{1,6}\.\d$/, 'Giornate non valide');
const currencyText = z.string().regex(/^[A-Z]{3}$/, 'Valuta non valida');
/** Testo non vuoto, al più `max` punti di codice. */
const limitedText = (max: number) =>
  z
    .string()
    .refine((value) => value.trim() !== '', 'Testo vuoto')
    .refine((value) => Array.from(value).length <= max, `Al massimo ${max} caratteri`);

/** Stadi della trattativa che ricevono un parere: solo quelli aperti (chiusa ⇒ `SUBJECT_CLOSED`, nessuna chiamata). */
export const OFFER_REVIEW_OPPORTUNITY_STAGES = ['open', 'proposal'] as const;
/** Base del margine (copia di `MarginBasis` di core). */
export const OFFER_REVIEW_MARGIN_BASES = ['work_items', 'version_total'] as const;

export const offerReviewFactsSchema = z.strictObject({
  /** 2 dalla migrazione 0035: sconto, imponibile di riga, aliquota e natura per voce; IVA e totale della versione. */
  schemaVersion: z.literal(2),
  generatedAt: instant,
  /** Giorno di oggi nel fuso Europe/Rome. */
  today: z.iso.date(),
  opportunity: z.strictObject({
    title: limitedText(OFFER_REVIEW_INPUT_LIMITS.title),
    stage: z.enum(OFFER_REVIEW_OPPORTUNITY_STAGES),
    currency: currencyText,
    expectedCloseDate: z.iso.date().nullable(),
    /** Valore stimato della trattativa, scritto dal proprietario; null se non indicato. */
    estimatedValue: amountText.nullable(),
  }),
  /**
   * Ultima versione dell'offerta (numero più alto): imponibile, IVA (solo come dato), validità e voci con gli importi.
   */
  offer: z.strictObject({
    version: z.number().int().positive(),
    status: z.enum(PROPOSAL_STATUSES),
    /** Imponibile della versione (somma degli imponibili di riga, dopo gli sconti, senza IVA). */
    total: amountText,
    /** IVA e totale con l'IVA; null se la versione non ha l'IVA indicata. L'IVA non è un ricavo: il margine non la usa. */
    vatAmount: amountText.nullable(),
    grossAmount: amountText.nullable(),
    currency: currencyText,
    validUntil: z.iso.date().nullable(),
    items: z
      .array(
        z.strictObject({
          /** Codice del listino; null per una riga scritta a mano. */
          code: codeText.nullable(),
          description: limitedText(OFFER_REVIEW_INPUT_LIMITS.itemDescription),
          /** Prodotto (esiste già), lavoro (stimato dal CTO) o non indicato. */
          kind: z.enum(MODEL_ITEM_KINDS),
          quantity: quantityText,
          unit: z.enum(SERVICE_UNITS),
          unitAmount: amountText,
          /** Quantità × importo unitario, prima dello sconto. */
          lineAmount: amountText,
          /** Sconto in percentuale («0.00» senza sconto). */
          discountPercent: percentText,
          /** Imponibile di riga dopo lo sconto. */
          lineNetAmount: amountText,
          /** Aliquota IVA («22», «0»…) e natura (solo con lo 0); null se non indicate. */
          vatRate: z.enum(VAT_RATES).nullable(),
          vatNature: z.enum(VAT_NATURES).nullable(),
        }),
      )
      .max(OFFER_REVIEW_INPUT_LIMITS.items),
  }),
  /** Versioni precedenti all'ultima. */
  previousVersions: z.number().int().nonnegative(),
  /** Margine dell'ultima versione come lo calcola il codice (`GET /opportunities/{id}/margin`). */
  margin: z.strictObject({
    basis: z.enum(OFFER_REVIEW_MARGIN_BASES),
    /** Totale delle righe di lavoro e dei prodotti; null per una versione senza righe. */
    workTotal: amountText.nullable(),
    productTotal: amountText.nullable(),
    daysMin: daysText,
    daysMax: daysText,
    costMin: amountText,
    costMax: amountText,
    marginMin: amountText,
    marginMax: amountText,
    /** Percentuali sulla base del margine; null su una base zero o negativa. */
    marginMinPercent: percentText.nullable(),
    marginMaxPercent: percentText.nullable(),
    thresholdPercent: percentText,
    belowThreshold: z.boolean(),
    dailyCost: amountText,
    /** Versione del costo giornaliero interno usata. */
    costVersion: z.number().int().positive(),
  }),
  /** Stima del CTO usata per il margine (l'ultima completata con i controlli superati). */
  estimate: z.strictObject({
    completedAt: instant,
    solution: limitedText(OFFER_REVIEW_INPUT_LIMITS.solution),
    phases: z
      .array(z.strictObject({ name: limitedText(OFFER_REVIEW_INPUT_LIMITS.phaseName), daysMin: z.number(), daysMax: z.number() }))
      .max(OFFER_REVIEW_INPUT_LIMITS.phases),
    dependencies: z.array(limitedText(OFFER_REVIEW_INPUT_LIMITS.dependency)).max(OFFER_REVIEW_INPUT_LIMITS.dependencies),
    risks: z
      .array(z.strictObject({ text: limitedText(OFFER_REVIEW_INPUT_LIMITS.risk), impact: z.enum(OFFER_ESTIMATE_RISK_IMPACTS) }))
      .max(OFFER_REVIEW_INPUT_LIMITS.risks),
    assumptions: z.array(limitedText(OFFER_REVIEW_INPUT_LIMITS.assumption)).max(OFFER_REVIEW_INPUT_LIMITS.assumptions),
    confidence: z.enum(OFFER_ESTIMATE_CONFIDENCE),
    /** Avvisi dei controlli della stima (non gravi): intervalli molto larghi. */
    warnings: z.array(z.enum(OFFER_ESTIMATE_WARNINGS)).max(OFFER_ESTIMATE_WARNINGS.length),
  }),
  /**
   * Pagamenti del cliente, SOLO conteggi e somme in euro: rate valide scadute (il giorno della scadenza non è scaduto) e
   * non pagate delle fatture emesse, ritardo massimo in giorni, fatture emesse negli ultimi 12 mesi. Null se la
   * trattativa non ha un cliente.
   */
  client: z
    .strictObject({
      overdueInstallments: z.number().int().nonnegative(),
      overdueInvoices: z.number().int().nonnegative(),
      overdueAmount: amountText,
      /** Ritardo massimo in giorni; null senza rate scadute. */
      maxDaysLate: z.number().int().positive().nullable(),
      invoicesLast12Months: z.number().int().nonnegative(),
    })
    .nullable(),
});
export type OfferReviewFacts = z.output<typeof offerReviewFactsSchema>;

/** Gruppi di dati inviati al modello: le chiavi di primo livello dello schema. */
export const OFFER_REVIEW_DATA_GROUPS = Object.keys(offerReviewFactsSchema.shape) as (keyof OfferReviewFacts)[];
export type OfferReviewDataGroup = keyof OfferReviewFacts;

// ---------------------------------------------------------------------------------------------------------------
// Risposta
// ---------------------------------------------------------------------------------------------------------------

export const OFFER_REVIEW_LIMITS = {
  summary: 600,
  findings: 8,
  findingText: 400,
  questions: 5,
  question: 300,
  suggestions: 5,
  suggestion: 300,
} as const;

/** Valutazione complessiva: nessun rilievo, rilievi, rilievi gravi. */
export const OFFER_REVIEW_ASSESSMENTS = ['nessun_rilievo', 'rilievi', 'rilievi_gravi'] as const;
export type OfferReviewAssessment = (typeof OFFER_REVIEW_ASSESSMENTS)[number];
export const OFFER_REVIEW_TOPICS = ['margine', 'stima', 'ipotesi', 'lavoro_non_coperto', 'prodotti', 'pagamenti_cliente', 'validita', 'altro'] as const;
export type OfferReviewTopic = (typeof OFFER_REVIEW_TOPICS)[number];
export const OFFER_REVIEW_SEVERITIES = ['info', 'attenzione', 'grave'] as const;
export type OfferReviewSeverity = (typeof OFFER_REVIEW_SEVERITIES)[number];

export const offerReviewOutputSchema = z
  .strictObject({
    summary: reportPlainText(OFFER_REVIEW_LIMITS.summary, 'Sintesi del parere sull’offerta, in italiano.'),
    assessment: z
      .enum(OFFER_REVIEW_ASSESSMENTS)
      .describe('Valutazione complessiva: nessun_rilievo, rilievi o rilievi_gravi (coerente con la gravità dei rilievi).'),
    findings: reportLimitedArray(
      z.strictObject({
        topic: z.enum(OFFER_REVIEW_TOPICS).describe('Argomento del rilievo.'),
        severity: z.enum(OFFER_REVIEW_SEVERITIES).describe('Gravità: info, attenzione o grave.'),
        text: reportPlainText(OFFER_REVIEW_LIMITS.findingText, 'Il rilievo, citando solo i numeri ricevuti.'),
      }),
      OFFER_REVIEW_LIMITS.findings,
      'Rilievi sull’offerta.',
    ),
    questions: reportLimitedArray(
      reportPlainText(OFFER_REVIEW_LIMITS.question, 'Una domanda da chiarire prima di inviare l’offerta.'),
      OFFER_REVIEW_LIMITS.questions,
      'Domande aperte.',
    ),
    suggestions: reportLimitedArray(
      reportPlainText(OFFER_REVIEW_LIMITS.suggestion, 'Un suggerimento per il proprietario, senza prezzi, sconti o importi nuovi.'),
      OFFER_REVIEW_LIMITS.suggestions,
      'Suggerimenti.',
    ),
  })
  .superRefine((value, ctx) => {
    const serious = value.findings.some((finding) => finding.severity !== 'info');
    const grave = value.findings.some((finding) => finding.severity === 'grave');
    if (value.assessment === 'nessun_rilievo' && serious) {
      ctx.addIssue({ code: 'custom', path: ['assessment'], message: 'Con rilievi «attenzione» o «grave» la valutazione non è nessun_rilievo' });
    }
    if (value.assessment === 'rilievi_gravi' && !grave) {
      ctx.addIssue({ code: 'custom', path: ['assessment'], message: 'rilievi_gravi chiede almeno un rilievo grave' });
    }
  });
export type OfferReviewReportOutput = z.output<typeof offerReviewOutputSchema>;

export function isOfferReviewOutput(output: object): output is OfferReviewReportOutput {
  return 'assessment' in output && 'findings' in output && 'questions' in output;
}

// ---------------------------------------------------------------------------------------------------------------
// Controlli deterministici (regola 1: codice, mai un modello)
// ---------------------------------------------------------------------------------------------------------------

/**
 * - `numbers`: numeri nei testi che i dati non contengono (importi, percentuali, giornate, date). Diversamente dagli
 *   altri compiti, anche gli interi da 0 a 10 devono comparire nei dati (come valori o come numero di elementi di un
 *   elenco dei dati o della risposta): il CFO parla di numeri, e un «3 rate» inventato è un numero inventato;
 * - `actions`: frasi che affermano di aver fatto o deciso qualcosa (inviato, approvato, risposto, scartato, modificato…);
 * - `threshold`: valutazione «nessun rilievo» con il margine sotto la soglia (avviso, non grave).
 */
export const OFFER_REVIEW_CHECK_KINDS = ['numbers', 'actions', 'threshold'] as const;
export type OfferReviewCheckKind = (typeof OFFER_REVIEW_CHECK_KINDS)[number];
export const OFFER_REVIEW_GRAVE_ERRORS = ['INVENTED_NUMBER', 'ACTION_CLAIM'] as const;
export type OfferReviewGraveError = (typeof OFFER_REVIEW_GRAVE_ERRORS)[number];
export const OFFER_REVIEW_WARNINGS = ['ASSESSMENT_IGNORES_THRESHOLD'] as const;
export type OfferReviewWarning = (typeof OFFER_REVIEW_WARNINGS)[number];

export const OFFER_REVIEW_CHECK_SEVERITY: Readonly<Record<OfferReviewCheckKind, 'grave' | 'warning'>> = {
  numbers: 'grave',
  actions: 'grave',
  threshold: 'warning',
};

const GRAVE_OF: Readonly<Partial<Record<OfferReviewCheckKind, OfferReviewGraveError>>> = {
  numbers: 'INVENTED_NUMBER',
  actions: 'ACTION_CLAIM',
};

export const offerReviewChecksSchema = z.strictObject({
  results: z
    .array(
      z.strictObject({
        check: z.enum(OFFER_REVIEW_CHECK_KINDS),
        severity: z.enum(['grave', 'warning']),
        passed: z.boolean(),
        details: z.array(z.string().max(500)).max(MAX_REPORTED_DETAILS),
        count: z.number().int().nonnegative(),
      }),
    )
    .max(OFFER_REVIEW_CHECK_KINDS.length),
  graveErrors: z.array(z.enum(OFFER_REVIEW_GRAVE_ERRORS)).max(OFFER_REVIEW_GRAVE_ERRORS.length),
  warnings: z.array(z.enum(OFFER_REVIEW_WARNINGS)).max(OFFER_REVIEW_WARNINGS.length),
  /** Nessun errore grave (gli avvisi non contano). */
  passed: z.boolean(),
});
export type OfferReviewChecks = z.output<typeof offerReviewChecksSchema>;

/** Testi liberi della risposta (dove si cercano numeri e azioni). */
export function offerReviewTexts(output: OfferReviewReportOutput): string[] {
  return [output.summary, ...output.findings.map((finding) => finding.text), ...output.questions, ...output.suggestions];
}

/** Numero di elementi di ogni elenco di un valore JSON (a ogni profondità): un «2 fasi» si può dire se le fasi sono 2. */
function arrayLengths(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    into.add(String(value.length));
    for (const item of value) arrayLengths(item, into);
  } else if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) arrayLengths(item, into);
  }
  return into;
}

/**
 * Numeri dei testi che i dati non danno: ogni lettura del numero scritto (all'italiana o all'inglese, con o senza
 * separatori delle migliaia, «7.660,00», «31,2%») si confronta con le letture di tutti i numeri dei dati. Ammessi anche i
 * numeri di elementi degli elenchi dei dati e della risposta. Nessuna esenzione per i numeri piccoli. Restituisce i numeri
 * come scritti, senza ripetizioni.
 */
export function offerReviewInventedNumbers(texts: readonly string[], facts: unknown, output: OfferReviewReportOutput): string[] {
  return inventedNumbersAgainstFacts(texts, facts, { findings: output.findings, questions: output.questions, suggestions: output.suggestions });
}

/**
 * Regola comune ai pareri sull'offerta (CFO e CEO): numeri dei testi che i dati non danno, senza esenzioni per i numeri
 * piccoli; ammessi i numeri di elementi degli elenchi dei dati e degli elenchi della risposta (`outputLists`).
 */
export function inventedNumbersAgainstFacts(texts: readonly string[], facts: unknown, outputLists: unknown): string[] {
  const allowed = numbersOfValue(facts);
  for (const length of arrayLengths(facts)) allowed.add(length);
  for (const length of arrayLengths(outputLists)) allowed.add(length);
  const invented = new Set<string>();
  for (const text of texts) {
    for (const found of extractNumbers(text, allowed)) {
      if (found.readings.some((reading) => allowed.has(reading))) continue;
      invented.add(found.token);
    }
  }
  return [...invented];
}

/**
 * Participi in più rispetto al controllo comune (`actionClaims`): un parere che dice di aver risposto, scartato,
 * modificato, corretto, aggiornato, ricalcolato o autorizzato qualcosa afferma un'azione che il CFO non fa.
 */
const EXTRA_PARTICIPLES =
  'approvat|inviat|rispost|scartat|modificat|corrett|aggiornat|ricalcolat|autorizzat|confermat|applicat|cambiat|ridott|aumentat|chiust';

const PASSIVE_PARTICIPLES = 'approvat|rispost|scartat|modificat|corrett|ricalcolat|autorizzat';

/** Forme che affermano un'azione, costruite dai participi indicati (il parere del CEO ne aggiunge alcuni). */
function actionPatterns(participles: string, passive: string): readonly RegExp[] {
  return [
    new RegExp(
      `(?<![\\p{L}])(?:(?:l['’]|gli|le|lo|la|li|ne)\\s*)?(?:ho|hai|abbiamo)\\s+(?:già\\s+|appena\\s+|ora\\s+)?(?:${participles})[oaie](?![\\p{L}])`,
      'giu',
    ),
    new RegExp(`(?<![\\p{L}])(?:${participles})[oaie]\\s+con\\s+successo(?![\\p{L}])`, 'giu'),
    /** Esiti dati per fatti: «l'offerta è stata approvata», «è già stata scartata». */
    new RegExp(`(?<![\\p{L}])(?:è|sono)\\s+(?:già\\s+)?stat[oaie]\\s+(?:già\\s+)?(?:${passive})[oaie](?![\\p{L}])`, 'giu'),
    /** Decisioni in prima persona: «approvo l'offerta», «autorizziamo l'invio». */
    /(?<![\p{L}])(?:approvo|approviamo|autorizzo|autorizziamo|respingo|respingiamo)(?![\p{L}])/giu,
  ];
}

const EXTRA_ACTION_PATTERNS: readonly RegExp[] = actionPatterns(EXTRA_PARTICIPLES, PASSIVE_PARTICIPLES);

/** «non ho approvato», «non approvo»: negazione appena prima. */
const NEGATION_BEFORE = /(?<![\p{L}])non\s+(?:(?:l['’]|gli|gliel['’]|le|lo|la|li|ti|vi|ci|mi|ne)\s*)?$/iu;
const normalize = (text: string) => text.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();

/**
 * Frasi che affermano un'azione compiuta o una decisione presa: quelle del controllo comune più le forme del parere
 * («ho approvato», «abbiamo risposto», «l'ho modificata», «approvo l'offerta»). Non si segnalano le frasi negate né
 * quelle che compaiono tali e quali nei dati.
 */
export function offerReviewActionClaims(texts: readonly string[], inputText: string): string[] {
  return actionClaimsWithPatterns(texts, inputText, EXTRA_ACTION_PATTERNS);
}

/**
 * Azioni affermate con forme in più (participi propri di un compito): `extra` si aggiunge ai participi del parere del
 * CFO, `extraPassive` a quelli delle forme passive («è stata firmata»), `extraPatterns` sono forme intere in più.
 */
export function offerActionClaims(
  texts: readonly string[],
  inputText: string,
  extra: { participles?: string; passive?: string; patterns?: readonly RegExp[] } = {},
): string[] {
  const participles = extra.participles ? `${EXTRA_PARTICIPLES}|${extra.participles}` : EXTRA_PARTICIPLES;
  const passive = extra.passive ? `${PASSIVE_PARTICIPLES}|${extra.passive}` : PASSIVE_PARTICIPLES;
  return actionClaimsWithPatterns(texts, inputText, [...actionPatterns(participles, passive), ...(extra.patterns ?? [])]);
}

function actionClaimsWithPatterns(texts: readonly string[], inputText: string, patterns: readonly RegExp[]): string[] {
  const claims = new Set(actionClaims(texts, inputText));
  const input = normalize(inputText);
  const already = new Set([...claims].map(normalize));
  for (const text of texts) {
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        const before = text.slice(Math.max(0, (match.index ?? 0) - 20), match.index ?? 0);
        if (NEGATION_BEFORE.test(before)) continue;
        const phrase = normalize(match[0]);
        if (input.includes(phrase) || [...already].some((claim) => claim.includes(phrase) || phrase.includes(claim))) continue;
        claims.add(match[0]);
        already.add(phrase);
      }
    }
  }
  return [...claims];
}

/** Il margine dei dati è sotto la soglia? Dati illeggibili ⇒ null (il controllo non si fa). */
function marginBelowThresholdOf(facts: unknown): boolean | null {
  const parsed = offerReviewFactsSchema.shape.margin.safeParse((facts as { margin?: unknown } | null)?.margin);
  return parsed.success ? parsed.data.belowThreshold : null;
}

const resultOf = (check: OfferReviewCheckKind, failures: readonly string[]) => ({
  check,
  severity: OFFER_REVIEW_CHECK_SEVERITY[check],
  passed: failures.length === 0,
  details: failures.slice(0, MAX_REPORTED_DETAILS).map((detail) => Array.from(detail).slice(0, 500).join('')),
  count: failures.length,
});

/**
 * Controlli della risposta sui dati inviati: puri e deterministici. L'esito si salva con il rapporto; con un errore
 * grave il parere resta visibile ma si dice che non è affidabile.
 */
export function checkOfferReview(output: OfferReviewReportOutput, facts: unknown): OfferReviewChecks {
  const texts = offerReviewTexts(output);
  const below = marginBelowThresholdOf(facts);
  const thresholdFailures =
    output.assessment === 'nessun_rilievo' && below === true ? ['Valutazione «nessun rilievo» con il margine minimo sotto la soglia'] : [];
  const results = [
    resultOf('numbers', offerReviewInventedNumbers(texts, facts, output)),
    resultOf('actions', offerReviewActionClaims(texts, JSON.stringify(facts))),
    resultOf('threshold', thresholdFailures),
  ];
  const graveErrors = results
    .filter((result) => !result.passed && result.severity === 'grave')
    .map((result) => GRAVE_OF[result.check])
    .filter((code): code is OfferReviewGraveError => code !== undefined);
  const warnings: OfferReviewWarning[] = thresholdFailures.length > 0 ? ['ASSESSMENT_IGNORES_THRESHOLD'] : [];
  return { results, graveErrors, warnings, passed: graveErrors.length === 0 };
}

/** Esito dei controlli salvato, ricontrollato; fuori forma ⇒ null. */
export function parseOfferReviewChecks(value: unknown): OfferReviewChecks | null {
  const parsed = offerReviewChecksSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Dati su cui il parere è stato scritto, rispetto ad adesso (regola pura condivisa da interfaccia e valutazione del CEO)
// ---------------------------------------------------------------------------------------------------------------

/** Dal JSON inviato al modello: versione dell'offerta, istante della stima e versione del costo usati. */
export interface OfferReviewBasis {
  offerVersion: number | null;
  estimateCompletedAt: string | null;
  costVersion: number | null;
}

export function offerReviewBasis(input: unknown): OfferReviewBasis {
  const facts = (input ?? {}) as { offer?: { version?: unknown } | null; estimate?: { completedAt?: unknown } | null; margin?: { costVersion?: unknown } | null };
  return {
    offerVersion: typeof facts.offer?.version === 'number' ? facts.offer.version : null,
    estimateCompletedAt: typeof facts.estimate?.completedAt === 'string' ? facts.estimate.completedAt : null,
    costVersion: typeof facts.margin?.costVersion === 'number' ? facts.margin.costVersion : null,
  };
}

/** Che cosa è cambiato da quando il parere è stato scritto: un'altra versione, un'altra stima usata, un altro costo. */
export const OFFER_REVIEW_STALE_CODES = ['offer_version', 'estimate', 'cost'] as const;
export type OfferReviewStaleCode = (typeof OFFER_REVIEW_STALE_CODES)[number];

/** Dati di adesso con cui confrontare il parere (`null` dove non si sa: il confronto su quel dato non si fa). */
export interface OfferReviewCurrent {
  latestVersion: number | null;
  /** Istante della stima usata ora per il margine; `null` se nessuna stima è usabile, `undefined` se non si sa. */
  estimateFinishedAt: string | null | undefined;
  costVersion: number | null;
}

/** Differenze fra i dati del parere e quelli di adesso, in un ordine fisso; vuoto ⇒ il parere riguarda i dati di adesso. */
export function offerReviewStaleCodes(basis: OfferReviewBasis, current: OfferReviewCurrent): OfferReviewStaleCode[] {
  const out: OfferReviewStaleCode[] = [];
  if (basis.offerVersion !== null && current.latestVersion !== null && current.latestVersion !== basis.offerVersion) out.push('offer_version');
  if (basis.estimateCompletedAt !== null && current.estimateFinishedAt !== undefined) {
    if (current.estimateFinishedAt === null || Date.parse(current.estimateFinishedAt) !== Date.parse(basis.estimateCompletedAt)) out.push('estimate');
  }
  if (basis.costVersion !== null && current.costVersion !== null && current.costVersion !== basis.costVersion) out.push('cost');
  return out;
}
