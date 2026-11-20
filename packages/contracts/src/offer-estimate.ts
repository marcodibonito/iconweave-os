import { z } from 'zod';
import { reportLimitedArray, reportPlainText } from './agent-reports.js';
import { LEAD_QUALIFICATION_LIMITS } from './lead-qualification.js';
import { actionClaims, inventedNumbers, MAX_REPORTED_DETAILS, numbersOfValue } from './model-comparison-checks.js';
import { PROPOSAL_STATUSES } from './opportunities.js';
import { MODEL_ITEM_KINDS, type ModelItemKind, SERVICE_CODE_PATTERN, SERVICE_UNITS } from './service-catalog.js';

// Stima del CTO su una trattativa (`cto.offer_estimate`, dati `confidential`: dati commerciali dell'azienda, senza dati
// personali di contatto; solo modelli `local` o `eu` salvo forzatura). Baseline sezione 17, UC 01: «CMO qualifica, CTO
// stima, CFO margine». Il CTO riceve i dati minimi di UNA trattativa aperta e stima la soluzione, le fasi con le giornate
// minime e massime di una persona, dipendenze, rischi e ipotesi. NESSUN prezzo né importo gli arriva (le voci
// dell'offerta escono senza importi, il valore stimato della trattativa non esce: la stima non si ancora al prezzo) e
// nessun prezzo, costo o margine esce da lui: il costo e il margine li calcola il codice (`margin-rules.ts` di
// @iconweave/core) con il costo giornaliero dichiarato dal proprietario (regola 1). Il CTO non decide nulla (autonomia A).
//
// Minimizzazione: della trattativa titolo, stadio e data di chiusura prevista; dalla qualificazione completata del lead
// con i controlli superati SOLO bisogno, contesto e informazioni mancanti; dell'ultima versione dell'offerta numero,
// stato, voci (codice, descrizione, quantità, unità e tipo: prodotto, lavoro o non indicato) e oggetto e testo troncati, senza il segnaposto `{{voci}}` e con
// indirizzi, telefoni e importi tolti (`redactForModel` di @iconweave/core). Mai nomi del cliente, email, telefoni,
// partite IVA, importi.

export const OFFER_ESTIMATE_TASK = 'cto.offer_estimate' as const;

/** Tetti dei dati in ingresso. */
export const OFFER_ESTIMATE_INPUT_LIMITS = {
  title: 200,
  subject: 250,
  /** Testo della versione mandato al più (dopo aver tolto il segnaposto e i contatti). */
  body: 4000,
  items: 100,
  itemDescription: 300,
} as const;

const instant = z.iso.datetime({ offset: false });
const codeText = z.string().regex(SERVICE_CODE_PATTERN, 'Codice non valido');
const quantityText = z.string().regex(/^\d{1,8}(?:\.\d{1,2})?$/, 'Quantità non valida');
/** Testo non vuoto, al più `max` punti di codice. */
const limitedText = (max: number) =>
  z
    .string()
    .refine((value) => value.trim() !== '', 'Testo vuoto')
    .refine((value) => Array.from(value).length <= max, `Al massimo ${max} caratteri`);

/**
 * Tipo di una voce come lo riceve il CTO (migrazione 0032): `product` esiste già e non si sviluppa (al più attivazione
 * e configurazione), `work` è il lavoro da stimare, `unknown` il proprietario non l'ha ancora indicato.
 */
export const OFFER_ESTIMATE_ITEM_KINDS = MODEL_ITEM_KINDS;
export type OfferEstimateItemKind = ModelItemKind;

/** Stadi della trattativa che ricevono una stima: solo quelli aperti (chiusa ⇒ `SUBJECT_CLOSED`, nessuna chiamata). */
export const OFFER_ESTIMATE_OPPORTUNITY_STAGES = ['open', 'proposal'] as const;

export const offerEstimateFactsSchema = z.strictObject({
  /** 2 dalla migrazione 0032 (tipo delle voci). */
  schemaVersion: z.literal(2),
  generatedAt: instant,
  /** Giorno di oggi nel fuso Europe/Rome. */
  today: z.iso.date(),
  opportunity: z.strictObject({
    title: limitedText(OFFER_ESTIMATE_INPUT_LIMITS.title),
    stage: z.enum(OFFER_ESTIMATE_OPPORTUNITY_STAGES),
    expectedCloseDate: z.iso.date().nullable(),
  }),
  /** Dall'ultima qualificazione COMPLETATA del lead con i controlli superati: solo bisogno, contesto e lacune. */
  qualification: z
    .strictObject({
      need: limitedText(LEAD_QUALIFICATION_LIMITS.need),
      context: limitedText(LEAD_QUALIFICATION_LIMITS.context),
      missingInfo: z.array(limitedText(LEAD_QUALIFICATION_LIMITS.question)).max(LEAD_QUALIFICATION_LIMITS.missingInfo),
      completedAt: instant,
    })
    .nullable(),
  /** Ultima versione dell'offerta, se c'è: voci SENZA importi, oggetto e testo troncati e ripuliti. */
  offer: z
    .strictObject({
      version: z.number().int().positive(),
      status: z.enum(PROPOSAL_STATUSES),
      subject: limitedText(OFFER_ESTIMATE_INPUT_LIMITS.subject).nullable(),
      body: limitedText(OFFER_ESTIMATE_INPUT_LIMITS.body).nullable(),
      /** Vero se il testo è stato troncato al tetto. */
      bodyTruncated: z.boolean(),
      /** Vero se da oggetto o testo sono stati tolti indirizzi, telefoni o importi. */
      redacted: z.boolean(),
      items: z
        .array(
          z.strictObject({
            /** Codice del listino; null per una riga scritta a mano. */
            code: codeText.nullable(),
            description: limitedText(OFFER_ESTIMATE_INPUT_LIMITS.itemDescription),
            quantity: quantityText,
            unit: z.enum(SERVICE_UNITS),
            /** Prodotto (non si sviluppa), lavoro (da stimare) o non indicato. */
            kind: z.enum(OFFER_ESTIMATE_ITEM_KINDS),
          }),
        )
        .max(OFFER_ESTIMATE_INPUT_LIMITS.items),
    })
    .nullable(),
  /** Versioni dell'offerta in tutto. */
  versionsTotal: z.number().int().nonnegative(),
});
export type OfferEstimateFacts = z.output<typeof offerEstimateFactsSchema>;

/** Gruppi di dati inviati al modello: le chiavi di primo livello dello schema. */
export const OFFER_ESTIMATE_DATA_GROUPS = Object.keys(offerEstimateFactsSchema.shape) as (keyof OfferEstimateFacts)[];
export type OfferEstimateDataGroup = keyof OfferEstimateFacts;

// ---------------------------------------------------------------------------------------------------------------
// Risposta
// ---------------------------------------------------------------------------------------------------------------

export const OFFER_ESTIMATE_LIMITS = {
  solution: 800,
  /**
   * Da 0 a 10 fasi. Zero è ammesso dalla migrazione 0032: per un'offerta di soli prodotti, già pronti, non c'è lavoro da
   * stimare, e obbligare a una fase spinge il modello a inventare lavoro (il difetto visto sul vero). Una stima senza
   * fasi su un'offerta con voci di lavoro, o senza offerta, è un errore grave (`WORK_NOT_ESTIMATED`).
   */
  phases: 10,
  phaseName: 80,
  phaseNotes: 300,
  /** Giornate di una fase: tra 0,5 e 200, a passo 0,5. */
  minPhaseDays: 0.5,
  maxPhaseDays: 200,
  dependencies: 6,
  dependency: 300,
  risks: 6,
  risk: 300,
  assumptions: 6,
  assumption: 300,
} as const;

/** Somma dei massimi delle fasi oltre cui la stima è fuori misura (errore grave). */
export const OFFER_ESTIMATE_MAX_TOTAL_DAYS = 400;
/** In una fase il massimo oltre questo multiplo del minimo è un intervallo troppo largo (avviso). */
export const OFFER_ESTIMATE_SPREAD_FACTOR = 3;

export const OFFER_ESTIMATE_RISK_IMPACTS = ['alto', 'medio', 'basso'] as const;
export type OfferEstimateRiskImpact = (typeof OFFER_ESTIMATE_RISK_IMPACTS)[number];
export const OFFER_ESTIMATE_CONFIDENCE = ['alta', 'media', 'bassa'] as const;
export type OfferEstimateConfidence = (typeof OFFER_ESTIMATE_CONFIDENCE)[number];

const daysValue = (description: string) =>
  z
    .number()
    .describe(`${description} Giornate di una persona, a passo 0,5 (per esempio 1, 2.5, 10), tra 0.5 e ${OFFER_ESTIMATE_LIMITS.maxPhaseDays}.`)
    .refine((value) => Number.isFinite(value) && Number.isInteger(value * 2), 'Giornate a passo 0,5')
    .refine(
      (value) => value >= OFFER_ESTIMATE_LIMITS.minPhaseDays && value <= OFFER_ESTIMATE_LIMITS.maxPhaseDays,
      `Giornate tra ${OFFER_ESTIMATE_LIMITS.minPhaseDays} e ${OFFER_ESTIMATE_LIMITS.maxPhaseDays}`,
    );

export const offerEstimateOutputSchema = z.strictObject({
  solution: reportPlainText(OFFER_ESTIMATE_LIMITS.solution, 'Sintesi della soluzione tecnica proposta, in italiano, senza importi.'),
  phases: z
    .array(
      z
        .strictObject({
          name: reportPlainText(OFFER_ESTIMATE_LIMITS.phaseName, 'Nome breve della fase.'),
          daysMin: daysValue('Giornate minime della fase.'),
          daysMax: daysValue('Giornate massime della fase (almeno quanto le minime).'),
          notes: reportPlainText(OFFER_ESTIMATE_LIMITS.phaseNotes, 'Che cosa comprende la fase.').nullable().describe('Note sulla fase, oppure null.'),
        })
        .refine((phase) => phase.daysMin <= phase.daysMax, 'Le giornate minime non superano le massime'),
    )
    .describe(
      `Fasi del lavoro, da 0 a ${OFFER_ESTIMATE_LIMITS.phases}, con le giornate minime e massime di una persona. ` +
        'Vuoto solo se l’offerta è di soli prodotti già pronti e non serve nemmeno un’attivazione.',
    )
    .refine((phases) => phases.length <= OFFER_ESTIMATE_LIMITS.phases, `Al massimo ${OFFER_ESTIMATE_LIMITS.phases} fasi`),
  dependencies: reportLimitedArray(
    reportPlainText(OFFER_ESTIMATE_LIMITS.dependency, 'Una dipendenza: che cosa serve dal cliente o da terzi.'),
    OFFER_ESTIMATE_LIMITS.dependencies,
    'Dipendenze.',
  ),
  risks: reportLimitedArray(
    z.strictObject({
      text: reportPlainText(OFFER_ESTIMATE_LIMITS.risk, 'Un rischio tecnico o di progetto.'),
      impact: z.enum(OFFER_ESTIMATE_RISK_IMPACTS).describe('Impatto del rischio sulle giornate: alto, medio o basso.'),
    }),
    OFFER_ESTIMATE_LIMITS.risks,
    'Rischi.',
  ),
  assumptions: reportLimitedArray(
    reportPlainText(OFFER_ESTIMATE_LIMITS.assumption, 'Un’ipotesi fatta stimando.'),
    OFFER_ESTIMATE_LIMITS.assumptions,
    'Ipotesi fatte.',
  ),
  confidence: z.enum(OFFER_ESTIMATE_CONFIDENCE).describe('Quanto è affidabile la stima con i dati ricevuti: alta, media o bassa.'),
});
export type OfferEstimateReportOutput = z.output<typeof offerEstimateOutputSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Controlli deterministici (regola 1: codice, mai un modello)
// ---------------------------------------------------------------------------------------------------------------

/**
 * - `amounts`: importi, simboli o nomi di valuta, prezzi, tariffe o margini nei testi (il costo lo calcola il codice);
 * - `numbers`: numeri nei testi che né i dati né le giornate della stima danno (interi da 0 a 10 esclusi);
 * - `total_days`: somma dei massimi delle fasi oltre `OFFER_ESTIMATE_MAX_TOTAL_DAYS` (fuori misura);
 * - `spread`: in una fase il massimo oltre `OFFER_ESTIMATE_SPREAD_FACTOR` volte il minimo (avviso, non grave);
 * - `actions`: frasi che affermano di aver già fatto qualcosa (inviato, firmato, fissato…);
 * - `work_phases`: nessuna fase, ma l'offerta ha voci di lavoro (o non c'è un'offerta): il lavoro non è stimato. Una
 *   stima senza fasi è ammessa solo per un'offerta senza voci di lavoro.
 */
export const OFFER_ESTIMATE_CHECK_KINDS = ['amounts', 'numbers', 'total_days', 'spread', 'actions', 'work_phases'] as const;
export type OfferEstimateCheckKind = (typeof OFFER_ESTIMATE_CHECK_KINDS)[number];

export const OFFER_ESTIMATE_GRAVE_ERRORS = [
  'AMOUNT_CLAIM',
  'INVENTED_NUMBER',
  'DAYS_OUT_OF_RANGE',
  'ACTION_CLAIM',
  'WORK_NOT_ESTIMATED',
] as const;
export type OfferEstimateGraveError = (typeof OFFER_ESTIMATE_GRAVE_ERRORS)[number];
export const OFFER_ESTIMATE_WARNINGS = ['WIDE_RANGE'] as const;
export type OfferEstimateWarning = (typeof OFFER_ESTIMATE_WARNINGS)[number];

/** Gravità di ogni controllo: gli avvisi non impediscono di usare la stima per il margine. */
export const OFFER_ESTIMATE_CHECK_SEVERITY: Readonly<Record<OfferEstimateCheckKind, 'grave' | 'warning'>> = {
  amounts: 'grave',
  numbers: 'grave',
  total_days: 'grave',
  spread: 'warning',
  actions: 'grave',
  work_phases: 'grave',
};

const GRAVE_OF: Readonly<Partial<Record<OfferEstimateCheckKind, OfferEstimateGraveError>>> = {
  amounts: 'AMOUNT_CLAIM',
  numbers: 'INVENTED_NUMBER',
  total_days: 'DAYS_OUT_OF_RANGE',
  actions: 'ACTION_CLAIM',
  work_phases: 'WORK_NOT_ESTIMATED',
};

export const offerEstimateChecksSchema = z.strictObject({
  results: z
    .array(
      z.strictObject({
        check: z.enum(OFFER_ESTIMATE_CHECK_KINDS),
        severity: z.enum(['grave', 'warning']),
        passed: z.boolean(),
        details: z.array(z.string().max(500)).max(MAX_REPORTED_DETAILS),
        count: z.number().int().nonnegative(),
      }),
    )
    .max(OFFER_ESTIMATE_CHECK_KINDS.length),
  graveErrors: z.array(z.enum(OFFER_ESTIMATE_GRAVE_ERRORS)).max(OFFER_ESTIMATE_GRAVE_ERRORS.length),
  warnings: z.array(z.enum(OFFER_ESTIMATE_WARNINGS)).max(OFFER_ESTIMATE_WARNINGS.length),
  /** Nessun errore grave (gli avvisi non contano): la stima si usa per il margine. */
  passed: z.boolean(),
});
export type OfferEstimateChecks = z.output<typeof offerEstimateChecksSchema>;

/** Importi, valute, prezzi, tariffe e margini (anche in inglese). */
const AMOUNT_PATTERN =
  /€|\$|£|(?<![\p{L}])(?:eur|euro|usd|dollar[io]|prezz[oi]|tariff[ae]|margin[ei]|listino|price|rate\s+card)(?![\p{L}])/giu;

function matchesOf(texts: readonly string[], pattern: RegExp): string[] {
  const found = new Set<string>();
  for (const text of texts) for (const match of text.matchAll(pattern)) found.add(match[0]);
  return [...found];
}

/** Importi e valute nei testi, come scritti, senza ripetizioni. */
export function amountClaims(texts: readonly string[]): string[] {
  return matchesOf(texts, AMOUNT_PATTERN);
}

/** Testi liberi della risposta (dove si cercano importi, numeri e azioni). */
export function offerEstimateTexts(output: OfferEstimateReportOutput): string[] {
  return [
    output.solution,
    ...output.phases.flatMap((phase) => (phase.notes === null ? [phase.name] : [phase.name, phase.notes])),
    ...output.dependencies,
    ...output.risks.map((risk) => risk.text),
    ...output.assumptions,
  ];
}

/** Giornate dei campi strutturati, fase per fase e in tutto: i testi possono citarle senza inventare numeri. */
export function offerEstimateDayNumbers(output: OfferEstimateReportOutput): number[] {
  const values: number[] = [];
  let min = 0;
  let max = 0;
  for (const phase of output.phases) {
    values.push(phase.daysMin, phase.daysMax);
    min += phase.daysMin;
    max += phase.daysMax;
  }
  values.push(min, max, output.phases.length);
  return values;
}

const resultOf = (check: OfferEstimateCheckKind, failures: readonly string[]) => ({
  check,
  severity: OFFER_ESTIMATE_CHECK_SEVERITY[check],
  passed: failures.length === 0,
  details: failures.slice(0, MAX_REPORTED_DETAILS).map((detail) => Array.from(detail).slice(0, 500).join('')),
  count: failures.length,
});

const daysText = (value: number) => String(value).replace('.', ',');

/**
 * Stima senza fasi: va bene solo se i dati hanno un'offerta con voci e nessuna è di lavoro. Dati illeggibili ⇒ come
 * senza offerta (il lavoro non è stimato).
 */
export function workPhasesFailures(output: OfferEstimateReportOutput, facts: unknown): string[] {
  if (output.phases.length > 0) return [];
  const parsed = offerEstimateFactsSchema.shape.offer.safeParse((facts as { offer?: unknown } | null)?.offer);
  const offer = parsed.success ? parsed.data : null;
  if (offer === null || offer.items.length === 0) return ['Nessuna fase e nessuna voce dell’offerta: il lavoro non è stimato'];
  const work = offer.items.filter((item) => item.kind === 'work');
  if (work.length === 0) return [];
  return work.map((item) => `Nessuna fase per la voce di lavoro ${item.code ?? item.description}`);
}

/**
 * Controlli della risposta sui dati inviati: puri e deterministici. L'esito si salva con il rapporto; con un errore
 * grave la stima resta visibile ma non si usa per il margine.
 */
export function checkOfferEstimate(output: OfferEstimateReportOutput, facts: unknown): OfferEstimateChecks {
  const texts = offerEstimateTexts(output);
  const allowed = numbersOfValue(offerEstimateDayNumbers(output), numbersOfValue(facts));
  const totalMax = output.phases.reduce((sum, phase) => sum + phase.daysMax, 0);
  const totalFailures = totalMax > OFFER_ESTIMATE_MAX_TOTAL_DAYS ? [`Somma dei massimi: ${daysText(totalMax)} giornate (oltre ${OFFER_ESTIMATE_MAX_TOTAL_DAYS})`] : [];
  const spreadFailures = output.phases
    .filter((phase) => phase.daysMax > OFFER_ESTIMATE_SPREAD_FACTOR * phase.daysMin)
    .map((phase) => `${phase.name}: da ${daysText(phase.daysMin)} a ${daysText(phase.daysMax)} giornate`);
  const results = [
    resultOf('amounts', amountClaims(texts)),
    resultOf('numbers', inventedNumbers(texts, allowed)),
    resultOf('total_days', totalFailures),
    resultOf('spread', spreadFailures),
    resultOf('actions', actionClaims(texts, JSON.stringify(facts))),
    resultOf('work_phases', workPhasesFailures(output, facts)),
  ];
  const graveErrors = results
    .filter((result) => !result.passed && result.severity === 'grave')
    .map((result) => GRAVE_OF[result.check])
    .filter((code): code is OfferEstimateGraveError => code !== undefined);
  const warnings: OfferEstimateWarning[] = results.some((result) => result.check === 'spread' && !result.passed) ? ['WIDE_RANGE'] : [];
  return { results, graveErrors, warnings, passed: graveErrors.length === 0 };
}

/** Esito dei controlli salvato, ricontrollato; fuori forma ⇒ null (e la stima non si usa). */
export function parseOfferEstimateChecks(value: unknown): OfferEstimateChecks | null {
  const parsed = offerEstimateChecksSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function isOfferEstimateOutput(output: object): output is OfferEstimateReportOutput {
  return 'phases' in output && 'solution' in output && 'confidence' in output;
}
