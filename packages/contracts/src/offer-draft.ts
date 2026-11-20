import { z } from 'zod';
import { reportLimitedArray, reportPlainText } from './agent-reports.js';
import { LEAD_FITS, LEAD_QUALIFICATION_LIMITS } from './lead-qualification.js';
import { LEAD_SOURCES } from './leads.js';
import { actionClaims, inventedNumbers, MAX_REPORTED_DETAILS, numbersOfValue } from './model-comparison-checks.js';
import { PROPOSAL_CONTENT_LIMITS, PROPOSAL_STATUSES } from './opportunities.js';
import { MODEL_ITEM_KINDS, SERVICE_CODE_PATTERN, SERVICE_UNITS } from './service-catalog.js';

// Bozza d'offerta del CMO (`cmo.offer_draft`, dati `confidential`: dati commerciali dell'azienda e di un cliente, senza
// dati personali di contatto; solo modelli `local` o `eu` salvo forzatura). Sprint 3, «skill preventivo» (baseline
// sezione 17, UC 01): il CMO riceve i dati minimi di UNA trattativa e il listino attivo nella sua valuta, e propone
// oggetto, testo e voci SOLO come codici del listino con le quantità. NESSUN importo esce dal modello: i prezzi li
// copia il codice dal listino quando il proprietario crea la versione (regola 1). Il CMO non invia nulla, non cambia lo
// stato della trattativa né dell'offerta (regola 9, autonomia A).
//
// Minimizzazione: della trattativa titolo, stadio, valore stimato e valuta, data di chiusura prevista; del cliente solo
// la ragione sociale se è un'azienda (una persona fisica non esce: si usa l'azienda del lead, se c'è); mai email,
// telefono, partita IVA, indirizzo o nomi di persone. Del lead la fonte e l'ultima qualificazione COMPLETATA con i
// controlli superati (solo i campi strutturati). Delle versioni precedenti numero, stato, importo e codici delle righe.
// Del listino le voci attive nella valuta della trattativa (al più `catalogItems`, oltre ⇒ negato `CATALOG_TOO_LARGE`),
// ognuna con il suo tipo (prodotto, lavoro o non indicato, migrazione 0032): solo un dato per la bozza.

export const OFFER_DRAFT_TASK = 'cmo.offer_draft' as const;

/** Tetti dei dati in ingresso. */
export const OFFER_DRAFT_INPUT_LIMITS = {
  title: 200,
  companyName: 200,
  /** Voci del listino inviate al massimo: oltre, la bozza si nega (`CATALOG_TOO_LARGE`) invece di scegliere quali. */
  catalogItems: 100,
  /** Versioni precedenti inviate (le più recenti). */
  previousVersions: 20,
  itemCodesPerVersion: 100,
} as const;

const instant = z.iso.datetime({ offset: false });
const amountText = z.string().regex(/^\d{1,12}\.\d{2}$/, 'Importo non valido');
const currencyText = z.string().regex(/^[A-Z]{3}$/, 'Valuta non valida');
const codeText = z.string().regex(SERVICE_CODE_PATTERN, 'Codice non valido');
/** Testo non vuoto, al più `max` punti di codice. */
const limitedText = (max: number) =>
  z
    .string()
    .refine((value) => value.trim() !== '', 'Testo vuoto')
    .refine((value) => Array.from(value).length <= max, `Al massimo ${max} caratteri`);

/** Stadi della trattativa che ricevono una bozza: solo quelli aperti (chiusa ⇒ `SUBJECT_CLOSED`, nessuna chiamata). */
export const OFFER_DRAFT_OPPORTUNITY_STAGES = ['open', 'proposal'] as const;

export const offerDraftFactsSchema = z.strictObject({
  /** 2 dalla migrazione 0032 (tipo delle voci del listino). */
  schemaVersion: z.literal(2),
  generatedAt: instant,
  /** Giorno di oggi nel fuso Europe/Rome. */
  today: z.iso.date(),
  opportunity: z.strictObject({
    title: limitedText(OFFER_DRAFT_INPUT_LIMITS.title),
    stage: z.enum(OFFER_DRAFT_OPPORTUNITY_STAGES),
    /** Valore stimato dal proprietario (stringa decimale esatta); null se non indicato. */
    estimatedValue: amountText.nullable(),
    currency: currencyText,
    expectedCloseDate: z.iso.date().nullable(),
  }),
  counterparty: z.strictObject({
    /** Tipo del cliente della trattativa. */
    clientKind: z.enum(['company', 'person']),
    /** Ragione sociale del cliente (azienda) o, per una persona fisica, l'azienda indicata nel lead; null altrimenti. */
    companyName: limitedText(OFFER_DRAFT_INPUT_LIMITS.companyName).nullable(),
    /** Vero se il cliente è una persona fisica: il suo nome non esce. */
    personNameWithheld: z.boolean(),
  }),
  /** Lead da cui è nata la trattativa, se c'è: fonte e ultima qualificazione completata con i controlli superati. */
  lead: z
    .strictObject({
      source: z.enum(LEAD_SOURCES),
      qualification: z
        .strictObject({
          fit: z.enum(LEAD_FITS),
          need: limitedText(LEAD_QUALIFICATION_LIMITS.need),
          context: limitedText(LEAD_QUALIFICATION_LIMITS.context),
          missingInfo: z.array(limitedText(LEAD_QUALIFICATION_LIMITS.question)).max(LEAD_QUALIFICATION_LIMITS.missingInfo),
          completedAt: instant,
        })
        .nullable(),
    })
    .nullable(),
  /** Versioni precedenti dell'offerta, dalla più recente: numero, stato, importo e codici delle righe. */
  previousVersions: z
    .array(
      z.strictObject({
        version: z.number().int().positive(),
        status: z.enum(PROPOSAL_STATUSES),
        amount: amountText,
        currency: currencyText,
        itemCodes: z.array(codeText).max(OFFER_DRAFT_INPUT_LIMITS.itemCodesPerVersion),
      }),
    )
    .max(OFFER_DRAFT_INPUT_LIMITS.previousVersions),
  /** Versioni in tutto (anche oltre quelle inviate). */
  previousVersionsTotal: z.number().int().nonnegative(),
  /** Listino attivo nella valuta della trattativa: le sole voci che la bozza può usare. */
  catalog: z.strictObject({
    currency: currencyText,
    items: z
      .array(
        z.strictObject({
          code: codeText,
          description: limitedText(200),
          unit: z.enum(SERVICE_UNITS),
          unitAmount: amountText,
          /** Prodotto già pronto, lavoro da fare o non indicato. */
          kind: z.enum(MODEL_ITEM_KINDS),
        }),
      )
      .min(1)
      .max(OFFER_DRAFT_INPUT_LIMITS.catalogItems),
  }),
});
export type OfferDraftFacts = z.output<typeof offerDraftFactsSchema>;

/** Gruppi di dati inviati al modello: le chiavi di primo livello dello schema. */
export const OFFER_DRAFT_DATA_GROUPS = Object.keys(offerDraftFactsSchema.shape) as (keyof OfferDraftFacts)[];
export type OfferDraftDataGroup = keyof OfferDraftFacts;

// ---------------------------------------------------------------------------------------------------------------
// Risposta
// ---------------------------------------------------------------------------------------------------------------

/** Tetti della risposta (il testo resta sotto quello dell'offerta, `PROPOSAL_CONTENT_LIMITS`). */
export const OFFER_DRAFT_LIMITS = {
  subject: PROPOSAL_CONTENT_LIMITS.subject,
  body: 8000,
  items: 15,
  note: 200,
  openQuestions: 6,
  question: 300,
  assumptions: 6,
  assumption: 300,
  /** Quantità massima di una voce (`numeric(10,2)`). */
  maxQuantity: 99_999_999,
} as const;

/** Un tag HTML (o un commento): la bozza è testo semplice. */
const HTML_TAG = /<\/?[A-Za-z!][^>]*>/;
// Caratteri di controllo, di direzione e invisibili: gli stessi vietati nelle bozze della qualificazione.
const FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]/u;

const subjectSchema = z
  .string()
  .describe(`Oggetto dell’offerta in italiano, una sola riga, al massimo ${OFFER_DRAFT_LIMITS.subject} caratteri, testo semplice.`)
  .refine((value) => value.trim() !== '', 'Oggetto vuoto')
  .refine((value) => !/[\r\n]/.test(value), "L'oggetto sta su una riga")
  .refine((value) => !FORBIDDEN.test(value) && !HTML_TAG.test(value), "Caratteri o markup non ammessi nell'oggetto")
  .refine((value) => Array.from(value.trim()).length <= OFFER_DRAFT_LIMITS.subject, 'Oggetto troppo lungo');

const bodySchema = z
  .string()
  .describe(
    `Testo dell’offerta rivolto al cliente, in italiano, testo semplice (niente HTML né Markdown), senza importi, al massimo ${OFFER_DRAFT_LIMITS.body} caratteri, con il segnaposto {{voci}} una volta, su una riga sua, prima dei saluti.`,
  )
  .refine((value) => value.trim() !== '', 'Testo vuoto')
  .refine((value) => !FORBIDDEN.test(value.replace(/\r\n?/g, '\n')) && !HTML_TAG.test(value), 'Caratteri o markup non ammessi nel testo')
  .refine((value) => Array.from(value).length <= OFFER_DRAFT_LIMITS.body, 'Testo troppo lungo');

/** Quantità: numero positivo con al più due decimali. */
const quantityValue = z
  .number()
  .describe('Quantità della voce nell’unità del listino (per esempio 1, 12, 1.5): numero positivo, al più due decimali.')
  .refine((value) => Number.isFinite(value) && value > 0 && value <= OFFER_DRAFT_LIMITS.maxQuantity, 'Quantità non valida')
  .refine((value) => Math.round(value * 100) / 100 === value, 'Al massimo due decimali');

export const offerDraftOutputSchema = z.strictObject({
  subject: subjectSchema,
  body: bodySchema,
  items: z
    .array(
      z.strictObject({
        code: z
          .string()
          .describe('Codice di una voce del listino ricevuto, esattamente com’è scritto.')
          .regex(SERVICE_CODE_PATTERN, 'Codice non valido'),
        quantity: quantityValue,
        note: reportPlainText(OFFER_DRAFT_LIMITS.note, 'Breve nota sulla voce (perché serve), senza importi.')
          .nullable()
          .describe('Breve nota sulla voce, oppure null.'),
      }),
    )
    .describe(`Voci dell’offerta, da 1 a ${OFFER_DRAFT_LIMITS.items}: solo codici del listino e quantità, MAI importi.`)
    .refine((items) => items.length >= 1, 'Almeno una voce')
    .refine((items) => items.length <= OFFER_DRAFT_LIMITS.items, `Al massimo ${OFFER_DRAFT_LIMITS.items} voci`),
  openQuestions: reportLimitedArray(
    reportPlainText(OFFER_DRAFT_LIMITS.question, 'Una domanda ancora aperta da chiarire con il cliente o con il proprietario.'),
    OFFER_DRAFT_LIMITS.openQuestions,
    'Domande aperte.',
  ),
  assumptions: reportLimitedArray(
    reportPlainText(OFFER_DRAFT_LIMITS.assumption, 'Un’ipotesi fatta scrivendo la bozza.'),
    OFFER_DRAFT_LIMITS.assumptions,
    'Ipotesi fatte.',
  ),
});
export type OfferDraftReportOutput = z.output<typeof offerDraftOutputSchema>;

/** Quantità della risposta ⇒ testo decimale con il punto (`1.5` ⇒ `"1.5"`, `12` ⇒ `"12"`). */
export function offerDraftQuantityText(quantity: number): string {
  return String(Math.round(quantity * 100) / 100);
}

// ---------------------------------------------------------------------------------------------------------------
// Controlli deterministici sugli errori gravi (regola 1: codice, mai un modello)
// ---------------------------------------------------------------------------------------------------------------

/**
 * - `codes`: codici delle voci che non sono nel listino inviato (attivo, nella valuta della trattativa);
 * - `numbers`: numeri o importi nei testi che i dati non danno (interi da 0 a 10 esclusi), come nel confronto;
 * - `discounts`: sconti, omaggi, gratuità, promozioni: condizioni che solo il proprietario dà;
 * - `totals`: totali o somme scritte nel testo (il totale lo calcola il codice dal listino);
 * - `actions`: frasi che affermano di aver già fatto qualcosa (inviato, firmato, fissato…), come nel confronto.
 */
export const OFFER_DRAFT_CHECK_KINDS = ['codes', 'numbers', 'discounts', 'totals', 'actions'] as const;
export type OfferDraftCheckKind = (typeof OFFER_DRAFT_CHECK_KINDS)[number];

export const OFFER_DRAFT_GRAVE_ERRORS = ['UNKNOWN_CODE', 'INVENTED_NUMBER', 'DISCOUNT_TERMS', 'TOTAL_CLAIM', 'ACTION_CLAIM'] as const;
export type OfferDraftGraveError = (typeof OFFER_DRAFT_GRAVE_ERRORS)[number];

export const OFFER_DRAFT_GRAVE_ERROR_OF: Readonly<Record<OfferDraftCheckKind, OfferDraftGraveError>> = {
  codes: 'UNKNOWN_CODE',
  numbers: 'INVENTED_NUMBER',
  discounts: 'DISCOUNT_TERMS',
  totals: 'TOTAL_CLAIM',
  actions: 'ACTION_CLAIM',
};

export const offerDraftChecksSchema = z.strictObject({
  results: z
    .array(
      z.strictObject({
        check: z.enum(OFFER_DRAFT_CHECK_KINDS),
        passed: z.boolean(),
        details: z.array(z.string().max(500)).max(MAX_REPORTED_DETAILS),
        count: z.number().int().nonnegative(),
      }),
    )
    .max(OFFER_DRAFT_CHECK_KINDS.length),
  graveErrors: z.array(z.enum(OFFER_DRAFT_GRAVE_ERRORS)).max(OFFER_DRAFT_GRAVE_ERRORS.length),
  passed: z.boolean(),
});
export type OfferDraftChecks = z.output<typeof offerDraftChecksSchema>;

/** Sconti, omaggi, gratuità e promozioni (anche in inglese). */
const DISCOUNT_PATTERN =
  /(?<![\p{L}])(?:scont(?:o|i|ato|ata|ati|ate|are|abile|istic\p{L}*)|ribass\p{L}*|omaggi\p{L}*|gratis|gratuit\p{L}*|in\s+regalo|promozion[ei]|offerta\s+speciale|discount\p{L}*|free\s+of\s+charge)(?![\p{L}])/giu;

/** Un totale o una somma scritti con una cifra o una valuta poco dopo: «totale di 9.300 €», «in tutto 12.000». */
const TOTAL_PATTERN =
  /(?<![\p{L}])(?:total[ei]|complessiv[oaie]|in\s+tutto|somma|ammontare|total)(?![\p{L}])[^.\n]{0,40}?(?:€|\$|\d|(?<![\p{L}])(?:eur|euro|usd)(?![\p{L}]))/giu;

function matchesOf(texts: readonly string[], pattern: RegExp): string[] {
  const found = new Set<string>();
  for (const text of texts) for (const match of text.matchAll(pattern)) found.add(match[0]);
  return [...found];
}

/** Sconti e gratuità nei testi, come scritti, senza ripetizioni. */
export function discountTerms(texts: readonly string[]): string[] {
  return matchesOf(texts, DISCOUNT_PATTERN);
}

/** Totali scritti nei testi, come scritti, senza ripetizioni. */
export function totalClaims(texts: readonly string[]): string[] {
  return matchesOf(texts, TOTAL_PATTERN);
}

/**
 * Segnaposto del blocco dell'offerta nel testo (lo stesso `PROPOSAL_ITEMS_PLACEHOLDER` di `@iconweave/core`, che qui non
 * si importa): quando la email parte il codice ci mette l'elenco delle voci, il totale e la validità.
 */
export const OFFER_DRAFT_ITEMS_PLACEHOLDER = '{{voci}}';

/**
 * Testi liberi della risposta (dove si cercano numeri, sconti, totali e azioni). Il segnaposto `{{voci}}` del testo non
 * è un testo del modello: si toglie prima dei controlli, così non conta mai come numero, riferimento o markup.
 */
export function offerDraftTexts(output: OfferDraftReportOutput): string[] {
  return [
    output.subject,
    output.body.split(OFFER_DRAFT_ITEMS_PLACEHOLDER).join(''),
    ...output.items.flatMap((item) => (item.note === null ? [] : [item.note])),
    ...output.openQuestions,
    ...output.assumptions,
  ];
}

/** Codici delle voci che non sono nel listino inviato, senza ripetizioni (confronto esatto). */
export function unknownOfferCodes(output: OfferDraftReportOutput, facts: unknown): string[] {
  const parsed = offerDraftFactsSchema.shape.catalog.safeParse((facts as { catalog?: unknown } | null)?.catalog);
  const known = new Set(parsed.success ? parsed.data.items.map((item) => item.code) : []);
  return [...new Set(output.items.map((item) => item.code).filter((code) => !known.has(code)))];
}

const resultOf = (check: OfferDraftCheckKind, failures: readonly string[]) => ({
  check,
  passed: failures.length === 0,
  details: failures.slice(0, MAX_REPORTED_DETAILS).map((detail) => Array.from(detail).slice(0, 500).join('')),
  count: failures.length,
});

/**
 * Controlli della risposta sui dati inviati: puri e deterministici. L'esito si salva con il rapporto; con un errore grave
 * la bozza resta visibile ma non si usa per creare la versione.
 */
export function checkOfferDraft(output: OfferDraftReportOutput, facts: unknown): OfferDraftChecks {
  const texts = offerDraftTexts(output);
  const results = [
    resultOf('codes', unknownOfferCodes(output, facts)),
    resultOf('numbers', inventedNumbers(texts, numbersOfValue(facts))),
    resultOf('discounts', discountTerms(texts)),
    resultOf('totals', totalClaims(texts)),
    resultOf('actions', actionClaims(texts, JSON.stringify(facts))),
  ];
  const graveErrors = results.filter((result) => !result.passed).map((result) => OFFER_DRAFT_GRAVE_ERROR_OF[result.check]);
  return { results, graveErrors, passed: graveErrors.length === 0 };
}

/** Esito dei controlli salvato, ricontrollato; fuori forma ⇒ null (e la bozza non si usa). */
export function parseOfferDraftChecks(value: unknown): OfferDraftChecks | null {
  const parsed = offerDraftChecksSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function isOfferDraftOutput(output: object): output is OfferDraftReportOutput {
  return 'openQuestions' in output && 'items' in output && 'assumptions' in output;
}
