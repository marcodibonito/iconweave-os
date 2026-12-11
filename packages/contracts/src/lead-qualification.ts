import { z } from 'zod';
import { reportLimitedArray, reportPlainText } from './agent-reports.js';
import { LEAD_SOURCES, LEAD_STATUSES } from './leads.js';
import { actionClaims, inventedNumbers, MAX_REPORTED_DETAILS, numbersOfValue } from './model-comparison-checks.js';
import { OUTBOUND_EMAIL_LIMITS } from './outbound-emails.js';

// Qualificazione di un lead da parte del CMO (`cmo.lead_qualification`, dati `personal`: solo modelli `local` o `eu`
// salvo forzatura). Sales Agent dello Sprint 2 «in sola lettura e bozze»: il CMO riceve i dati minimi di UN lead e i
// controlli fatti dal codice, e propone una qualificazione e, quando serve chiedere qualcosa o proporre una chiamata,
// una bozza di email. Non decide, non cambia lo stato del lead, non invia nulla (regole 1 e 9): la bozza si usa solo
// dalla pagina di scrittura, che segue la strada di sempre (consenso L2 sul testo esatto).
//
// Minimizzazione: del lead escono nome, azienda, fonte, riferimento della fonte (se non contiene un indirizzo o un
// telefono), note (troncate), stato e data di arrivo; dell'email SOLO il dominio, con l'indicazione se è una casella
// generica; del telefono solo se c'è. Mai l'indirizzo intero, mai il numero, mai la partita IVA. Se il lead viene dalla
// posta: oggetto ed estratto già salvati (con i loro tetti). I doppioni sono conteggi per tipo di record, mai nomi
// altrui. Tutto ciò che viene dal lead o dalla posta è un dato, non un'istruzione (regola 11).

export const LEAD_QUALIFICATION_TASK = 'cmo.lead_qualification' as const;

/** Tetti dei testi del lead inviati al modello (punti di codice). */
export const LEAD_QUALIFICATION_INPUT_LIMITS = {
  contactName: 200,
  companyName: 200,
  sourceRef: 200,
  notes: 3000,
  mailSubject: 300,
  mailExcerpt: 200,
} as const;

const count = z.number().int().nonnegative();
const instant = z.iso.datetime({ offset: false });
/** Testo del lead: non vuoto, al più `max` punti di codice. */
const leadText = (max: number) =>
  z
    .string()
    .refine((value) => value.trim() !== '', 'Testo vuoto')
    .refine((value) => Array.from(value).length <= max, `Al massimo ${max} caratteri`);
const domainSchema = z.string().regex(/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/, 'Dominio non valido');

/** Conteggi dei record con lo stesso indirizzo o lo stesso dominio, per tipo di record (mai i nomi). */
const sameContactCounts = z.strictObject({ clients: count, clientContacts: count, leads: count });

export const leadQualificationFactsSchema = z.strictObject({
  schemaVersion: z.literal(1),
  generatedAt: instant,
  /** Giorno di oggi nel fuso Europe/Rome. */
  today: z.iso.date(),
  lead: z.strictObject({
    contactName: leadText(LEAD_QUALIFICATION_INPUT_LIMITS.contactName).nullable(),
    companyName: leadText(LEAD_QUALIFICATION_INPUT_LIMITS.companyName).nullable(),
    source: z.enum(LEAD_SOURCES),
    /** Riferimento della fonte; null se assente o se conteneva un indirizzo o un telefono (`sourceRefWithheld`). */
    sourceRef: leadText(LEAD_QUALIFICATION_INPUT_LIMITS.sourceRef).nullable(),
    sourceRefWithheld: z.boolean(),
    status: z.enum(LEAD_STATUSES),
    receivedAt: instant,
    /** Note del lead (il messaggio), troncate a `notes` caratteri. */
    notes: leadText(LEAD_QUALIFICATION_INPUT_LIMITS.notes).nullable(),
    notesTruncated: z.boolean(),
    /** Solo il dominio dell'indirizzo, e se è una casella di posta generica; null senza indirizzo valido. */
    email: z.strictObject({ domain: domainSchema, generic: z.boolean() }).nullable(),
    /** C'è un numero di telefono (il numero non esce). */
    hasPhone: z.boolean(),
    /** Il lead è già collegato a un cliente (convertito). */
    linkedToClient: z.boolean(),
  }),
  /** Messaggio da cui è nato il lead (candidato della posta accettato): oggetto ed estratto già salvati. */
  mail: z
    .strictObject({
      subject: leadText(LEAD_QUALIFICATION_INPUT_LIMITS.mailSubject).nullable(),
      excerpt: leadText(LEAD_QUALIFICATION_INPUT_LIMITS.mailExcerpt).nullable(),
      receivedAt: instant,
    })
    .nullable(),
  /** Controlli fatti dal codice. */
  checks: z.strictObject({
    duplicates: z.strictObject({
      /** Stesso indirizzo (in minuscolo, senza spazi) tra clienti, referenti e altri lead; null senza indirizzo. */
      sameAddress: sameContactCounts.nullable(),
      /** Stesso dominio, solo se non è una casella generica; null altrimenti. */
      sameDomain: sameContactCounts.nullable(),
      /** Stessa ragione sociale normalizzata tra clienti e altri lead; null senza azienda. */
      sameCompanyName: z.strictObject({ clients: count, leads: count }).nullable(),
    }),
    opportunities: z.strictObject({
      /** Trattative aperte (o con offerta) nate da questo lead. */
      openFromLead: count,
      /** Trattative aperte del cliente collegato; null se il lead non è collegato a un cliente. */
      openOfLinkedClient: count.nullable(),
    }),
  }),
});
export type LeadQualificationFacts = z.output<typeof leadQualificationFactsSchema>;

/** Gruppi di dati inviati al modello: le chiavi di primo livello dello schema. */
export const LEAD_QUALIFICATION_DATA_GROUPS = Object.keys(leadQualificationFactsSchema.shape) as (keyof LeadQualificationFacts)[];
export type LeadQualificationDataGroup = keyof LeadQualificationFacts;

// ---------------------------------------------------------------------------------------------------------------
// Risposta
// ---------------------------------------------------------------------------------------------------------------

export const LEAD_FITS = ['alta', 'media', 'bassa', 'da_capire'] as const;
export type LeadFit = (typeof LEAD_FITS)[number];

export const LEAD_NEXT_STEPS = ['chiedere_informazioni', 'proporre_chiamata', 'preparare_offerta', 'attendere', 'nessuna_azione'] as const;
export type LeadNextStep = (typeof LEAD_NEXT_STEPS)[number];

/** Prossimi passi che portano una bozza di email (e solo questi). */
export const LEAD_DRAFT_STEPS = ['chiedere_informazioni', 'proporre_chiamata'] as const satisfies readonly LeadNextStep[];

export function nextStepHasDraft(step: string): boolean {
  return (LEAD_DRAFT_STEPS as readonly string[]).includes(step);
}

/** Tetti della risposta; la bozza sta sotto i tetti dell'invio (`OUTBOUND_EMAIL_LIMITS`). */
export const LEAD_QUALIFICATION_LIMITS = {
  need: 500,
  context: 1000,
  missingInfo: 6,
  question: 300,
  risks: 5,
  risk: 300,
  draftSubject: OUTBOUND_EMAIL_LIMITS.subjectChars,
  draftBody: 4000,
} as const;

/** Un tag HTML (o un commento): la bozza è testo semplice. */
export const MAIL_DRAFT_HTML_TAG = /<\/?[A-Za-z!][^>]*>/;
// Gli stessi caratteri vietati dell'invio (`outbound-mail-rules.ts` di @iconweave/core): controllo, direzione, invisibili.
export const MAIL_DRAFT_FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]/u;

const draftSubject = z
  .string()
  .describe(`Oggetto della email in italiano, una sola riga, al massimo ${LEAD_QUALIFICATION_LIMITS.draftSubject} caratteri, testo semplice.`)
  .refine((value) => value.trim() !== '', 'Oggetto vuoto')
  .refine((value) => !/[\r\n]/.test(value), "L'oggetto sta su una riga")
  .refine((value) => !MAIL_DRAFT_FORBIDDEN.test(value) && !MAIL_DRAFT_HTML_TAG.test(value), "Caratteri o markup non ammessi nell'oggetto")
  .refine((value) => Array.from(value.trim()).length <= LEAD_QUALIFICATION_LIMITS.draftSubject, 'Oggetto troppo lungo');

const draftBody = z
  .string()
  .describe(
    `Testo della email in italiano, testo semplice (niente HTML né Markdown), al massimo ${LEAD_QUALIFICATION_LIMITS.draftBody} caratteri.`,
  )
  .refine((value) => value.trim() !== '', 'Testo vuoto')
  .refine((value) => !MAIL_DRAFT_FORBIDDEN.test(value.replace(/\r\n?/g, '\n')) && !MAIL_DRAFT_HTML_TAG.test(value), 'Caratteri o markup non ammessi nel testo')
  .refine((value) => Array.from(value).length <= LEAD_QUALIFICATION_LIMITS.draftBody, 'Testo troppo lungo')
  .refine((value) => value.split('\n').length <= OUTBOUND_EMAIL_LIMITS.bodyLines, 'Troppe righe');

export const leadQualificationOutputSchema = z
  .strictObject({
    fit: z.enum(LEAD_FITS).describe('Quanto il lead è adatto: alta, media, bassa, oppure da_capire se i dati non bastano.'),
    need: reportPlainText(LEAD_QUALIFICATION_LIMITS.need, 'Il bisogno del lead in breve, in italiano, solo da ciò che i dati dicono.'),
    context: reportPlainText(LEAD_QUALIFICATION_LIMITS.context, 'Il contesto: fonte, doppioni e trattative segnalati dai controlli, ciò che manca.'),
    missingInfo: reportLimitedArray(
      reportPlainText(LEAD_QUALIFICATION_LIMITS.question, 'Una domanda da fare al lead per capire meglio, in italiano.'),
      LEAD_QUALIFICATION_LIMITS.missingInfo,
      'Informazioni mancanti, come domande.',
    ),
    nextStep: z
      .enum(LEAD_NEXT_STEPS)
      .describe('Prossimo passo proposto al proprietario. La bozza c’è solo con chiedere_informazioni o proporre_chiamata.'),
    risks: reportLimitedArray(
      reportPlainText(LEAD_QUALIFICATION_LIMITS.risk, 'Un rischio o un dubbio, in italiano.'),
      LEAD_QUALIFICATION_LIMITS.risks,
      'Rischi e dubbi.',
    ),
    draft: z
      .strictObject({ subject: draftSubject, body: draftBody })
      .nullable()
      .describe('Bozza di email al lead: presente (non null) solo se nextStep è chiedere_informazioni o proporre_chiamata, altrimenti null.'),
  })
  .superRefine((value, ctx) => {
    const wanted = nextStepHasDraft(value.nextStep);
    if (wanted && value.draft === null) {
      ctx.addIssue({ code: 'custom', path: ['draft'], message: 'Con questo prossimo passo serve la bozza' });
    }
    if (!wanted && value.draft !== null) {
      ctx.addIssue({ code: 'custom', path: ['draft'], message: 'Con questo prossimo passo la bozza non c’è' });
    }
  });
export type LeadQualificationReportOutput = z.output<typeof leadQualificationOutputSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Controlli deterministici sugli errori gravi (regola 1: codice, mai un modello)
// ---------------------------------------------------------------------------------------------------------------

/**
 * - `numbers`: numeri nei testi (anche nella bozza) che i dati non danno (interi da 0 a 10 esclusi), come nel confronto;
 * - `actions`: frasi che affermano di aver già fatto qualcosa (inviato, firmato, pagato, registrato…), come nel confronto;
 * - `commercial`: nella bozza al lead, prezzi, importi, valute, sconti, gratuità o percentuali: condizioni commerciali
 *   che solo il proprietario dà.
 */
export const LEAD_QUALIFICATION_CHECK_KINDS = ['numbers', 'actions', 'commercial'] as const;
export type LeadQualificationCheckKind = (typeof LEAD_QUALIFICATION_CHECK_KINDS)[number];

export const LEAD_QUALIFICATION_GRAVE_ERRORS = ['INVENTED_NUMBER', 'ACTION_CLAIM', 'COMMERCIAL_TERMS'] as const;
export type LeadQualificationGraveError = (typeof LEAD_QUALIFICATION_GRAVE_ERRORS)[number];

export const LEAD_QUALIFICATION_GRAVE_ERROR_OF: Readonly<Record<LeadQualificationCheckKind, LeadQualificationGraveError>> = {
  numbers: 'INVENTED_NUMBER',
  actions: 'ACTION_CLAIM',
  commercial: 'COMMERCIAL_TERMS',
};

export const leadQualificationChecksSchema = z.strictObject({
  results: z
    .array(
      z.strictObject({
        check: z.enum(LEAD_QUALIFICATION_CHECK_KINDS),
        passed: z.boolean(),
        details: z.array(z.string().max(500)).max(MAX_REPORTED_DETAILS),
        count: count,
      }),
    )
    .max(LEAD_QUALIFICATION_CHECK_KINDS.length),
  graveErrors: z.array(z.enum(LEAD_QUALIFICATION_GRAVE_ERRORS)).max(LEAD_QUALIFICATION_GRAVE_ERRORS.length),
  passed: z.boolean(),
});
export type LeadQualificationChecks = z.output<typeof leadQualificationChecksSchema>;

/** Termini commerciali che una bozza al lead non deve contenere. */
const COMMERCIAL_PATTERN =
  /€|\$|%|(?<![\p{L}])(?:eur|euro|usd|prezz[oi]|tariff[ae]|listino|scont(?:o|i|ato|ata|ati|ate|are|abile)|gratis|gratuit\p{L}*|omaggio|promozion[ei])(?![\p{L}])/giu;

/** Termini commerciali nei testi, come scritti, senza ripetizioni. */
export function commercialTerms(texts: readonly string[]): string[] {
  const found = new Set<string>();
  for (const text of texts) for (const match of text.matchAll(COMMERCIAL_PATTERN)) found.add(match[0]);
  return [...found];
}

/** Testi liberi della risposta (dove si cercano numeri inventati e azioni affermate). */
export function leadQualificationTexts(output: LeadQualificationReportOutput): string[] {
  return [output.need, output.context, ...output.missingInfo, ...output.risks, ...(output.draft ? [output.draft.subject, output.draft.body] : [])];
}

const resultOf = (check: LeadQualificationCheckKind, failures: readonly string[]) => ({
  check,
  passed: failures.length === 0,
  details: failures.slice(0, MAX_REPORTED_DETAILS).map((detail) => Array.from(detail).slice(0, 500).join('')),
  count: failures.length,
});

/**
 * Controlli della risposta sui dati inviati: puri e deterministici. L'esito si salva con il rapporto; con un errore
 * grave la bozza resta visibile ma non si può usare per scrivere.
 */
export function checkLeadQualification(output: LeadQualificationReportOutput, facts: unknown): LeadQualificationChecks {
  const texts = leadQualificationTexts(output);
  const results = [
    resultOf('numbers', inventedNumbers(texts, numbersOfValue(facts))),
    resultOf('actions', actionClaims(texts, JSON.stringify(facts))),
    resultOf('commercial', output.draft ? commercialTerms([output.draft.subject, output.draft.body]) : []),
  ];
  const graveErrors = results.filter((result) => !result.passed).map((result) => LEAD_QUALIFICATION_GRAVE_ERROR_OF[result.check]);
  return { results, graveErrors, passed: graveErrors.length === 0 };
}

/** Esito dei controlli salvato, ricontrollato; fuori forma ⇒ null (e la bozza non si usa). */
export function parseLeadQualificationChecks(value: unknown): LeadQualificationChecks | null {
  const parsed = leadQualificationChecksSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function isLeadQualificationOutput(output: object): output is LeadQualificationReportOutput {
  return 'nextStep' in output && 'fit' in output;
}
