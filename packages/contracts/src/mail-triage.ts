import { z } from 'zod';
import { MAIL_TRIAGE_CONFIDENCES, MAIL_TRIAGE_LABELS, type MailTriageConfidence, type MailTriageLabel } from './mail-triage-sets.js';
import { type AgentReportBlocker, type AgentReportPreflightResponse, reportPlainText } from './agent-reports.js';
import { actionClaims, inventedNumbers, MAX_REPORTED_DETAILS, numbersOfValue } from './model-comparison-checks.js';

// Smistamento dei candidati della posta da parte del CMO (`cmo.mail_triage`, dati `personal`: solo modelli `local` o
// `eu` salvo forzatura). Gemello della qualificazione di un lead (`lead-qualification.ts`): stessa strada dei rapporti
// degli agenti, un rapporto per candidato, chiesto a mano dal proprietario (uno o un lotto), mai pianificato. Il CMO
// riceve i dati minimi di UN messaggio arrivato in casella e i controlli fatti dal codice, e propone un'etichetta da un
// insieme chiuso, quanto è sicuro, un motivo breve e un'azione suggerita da un insieme chiuso. Non decide e non cambia lo
// stato del candidato (regole 1 e 9): accettarlo come lead o scartarlo resta un clic del proprietario.
//
// Minimizzazione: del messaggio escono oggetto ed estratto già salvati (con i loro tetti) e la data di ricezione; del
// mittente SOLO il dominio (con l'indicazione se è una casella generica) e il nome visualizzato, se non contiene un
// indirizzo o un telefono (altrimenti trattenuto). Mai l'indirizzo intero. I controlli del codice sono soli conteggi per
// tipo di record (clienti, referenti, fornitori, lead con lo stesso dominio; lead con lo stesso indirizzo), mai nomi
// altrui. Tutto ciò che viene dal messaggio è un dato, non un'istruzione (regola 11).

export const MAIL_TRIAGE_TASK = 'cmo.mail_triage' as const;

export {
  MAIL_TRIAGE_CONFIDENCES,
  MAIL_TRIAGE_FILTERS,
  MAIL_TRIAGE_LABELS,
  type MailTriageConfidence,
  type MailTriageFilter,
  type MailTriageLabel,
} from './mail-triage-sets.js';

export function isMailTriageLabel(value: unknown): value is MailTriageLabel {
  return typeof value === 'string' && (MAIL_TRIAGE_LABELS as readonly string[]).includes(value);
}


/** Azione suggerita al proprietario: insieme chiuso. Il CMO non la esegue mai. */
export const MAIL_TRIAGE_ACTIONS = ['accetta_come_lead', 'scarta', 'guarda_a_mano'] as const;
export type MailTriageAction = (typeof MAIL_TRIAGE_ACTIONS)[number];

/** Candidati smistati al più in un lotto (`POST /agent-reports/mail-triage/batch`): dal più recente. */
export const MAIL_TRIAGE_BATCH_MAX = 20;

/** Tetti dei testi del messaggio inviati al modello (punti di codice): quelli già imposti al candidato salvato. */
export const MAIL_TRIAGE_INPUT_LIMITS = {
  subject: 300,
  excerpt: 200,
  senderName: 200,
} as const;

const count = z.number().int().nonnegative();
const instant = z.iso.datetime({ offset: false });
const mailText = (max: number) =>
  z
    .string()
    .refine((value) => value.trim() !== '', 'Testo vuoto')
    .refine((value) => Array.from(value).length <= max, `Al massimo ${max} caratteri`);
const domainSchema = z.string().regex(/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/, 'Dominio non valido');

/**
 * Perché il confronto per dominio non si fa: `GENERIC_MAILBOX` casella generica (gmail.com, libero.it…: il dominio non
 * dice nulla dell'azienda), `NO_DOMAIN` indirizzo senza un dominio leggibile.
 */
export const MAIL_TRIAGE_DOMAIN_SKIP_REASONS = ['GENERIC_MAILBOX', 'NO_DOMAIN'] as const;
export type MailTriageDomainSkipReason = (typeof MAIL_TRIAGE_DOMAIN_SKIP_REASONS)[number];

export const mailTriageFactsSchema = z.strictObject({
  schemaVersion: z.literal(1),
  generatedAt: instant,
  /** Giorno di oggi nel fuso Europe/Rome. */
  today: z.iso.date(),
  message: z.strictObject({
    subject: mailText(MAIL_TRIAGE_INPUT_LIMITS.subject).nullable(),
    subjectTruncated: z.boolean(),
    /** Estratto già salvato alla lettura (il corpo non si conserva). */
    excerpt: mailText(MAIL_TRIAGE_INPUT_LIMITS.excerpt).nullable(),
    excerptTruncated: z.boolean(),
    receivedAt: instant,
  }),
  sender: z.strictObject({
    /** Solo il dominio dell'indirizzo del mittente; null se l'indirizzo non ne ha uno leggibile. Mai l'indirizzo intero. */
    domain: domainSchema.nullable(),
    /** Il dominio è di una casella di posta generica (`GENERIC_MAIL_DOMAINS`). */
    genericMailbox: z.boolean(),
    /** Nome visualizzato del mittente; null se assente o trattenuto. */
    displayName: mailText(MAIL_TRIAGE_INPUT_LIMITS.senderName).nullable(),
    /** Il nome visualizzato conteneva un indirizzo o un telefono: non è stato mandato. */
    displayNameWithheld: z.boolean(),
  }),
  /** Controlli fatti dal codice: soli conteggi, mai nomi. */
  checks: z.strictObject({
    /** Record con lo stesso dominio del mittente, per tipo; null se il confronto non si fa (`sameDomainSkipped`). */
    sameDomain: z.strictObject({ clients: count, clientContacts: count, suppliers: count, leads: count }).nullable(),
    sameDomainSkipped: z.enum(MAIL_TRIAGE_DOMAIN_SKIP_REASONS).nullable(),
    /** Lead con lo stesso indirizzo del mittente (in minuscolo, senza spazi). */
    sameAddressLeads: count,
    /** Altri candidati della posta, ancora in attesa, dallo stesso indirizzo. */
    samePendingCandidates: count,
  }),
});
export type MailTriageFacts = z.output<typeof mailTriageFactsSchema>;

/** Gruppi di dati inviati al modello: le chiavi di primo livello dello schema. */
export const MAIL_TRIAGE_DATA_GROUPS = Object.keys(mailTriageFactsSchema.shape) as (keyof MailTriageFacts)[];
export type MailTriageDataGroup = keyof MailTriageFacts;

// ---------------------------------------------------------------------------------------------------------------
// Risposta
// ---------------------------------------------------------------------------------------------------------------

export const MAIL_TRIAGE_LIMITS = { reason: 500, discardReason: 300 } as const;

export const mailTriageOutputSchema = z
  .strictObject({
    label: z
      .enum(MAIL_TRIAGE_LABELS)
      .describe(
        'Una sola etichetta: richiesta_offerta (chi chiede un preventivo o un nuovo lavoro), supporto_tecnico (un cliente segnala un ' +
          'problema), amministrazione (fatture, pagamenti, documenti contabili), candidatura (chi cerca lavoro), spam (pubblicità ' +
          'non chiesta o truffe), altro.',
      ),
    confidence: z.enum(MAIL_TRIAGE_CONFIDENCES).describe('Quanto sei sicuro dell’etichetta: alta, media o bassa.'),
    reason: reportPlainText(MAIL_TRIAGE_LIMITS.reason, 'Il motivo dell’etichetta in una o due frasi, in italiano, solo da ciò che i dati dicono.'),
    suggestedAction: z
      .enum(MAIL_TRIAGE_ACTIONS)
      .describe('Azione suggerita al proprietario: accetta_come_lead, scarta oppure guarda_a_mano. La decide e la fa solo lui.'),
    discardReason: reportPlainText(MAIL_TRIAGE_LIMITS.discardReason, 'Motivo di scarto breve, in italiano, da proporre al proprietario.')
      .nullable()
      .describe('Motivo di scarto proposto: solo con suggestedAction scarta (anche allora può essere null); altrimenti null.'),
  })
  .superRefine((value, ctx) => {
    if (value.suggestedAction !== 'scarta' && value.discardReason !== null) {
      ctx.addIssue({ code: 'custom', path: ['discardReason'], message: 'Il motivo di scarto c’è solo con l’azione «scarta»' });
    }
  });
export type MailTriageReportOutput = z.output<typeof mailTriageOutputSchema>;

export function isMailTriageOutput(output: object): output is MailTriageReportOutput {
  return 'label' in output && 'suggestedAction' in output;
}

// ---------------------------------------------------------------------------------------------------------------
// Controlli deterministici sugli errori gravi (regola 1: codice, mai un modello)
// ---------------------------------------------------------------------------------------------------------------

/**
 * - `numbers`: numeri nel motivo (o nel motivo di scarto) che i dati non danno (interi da 0 a 10 esclusi), come nel confronto;
 * - `actions`: frasi che affermano di aver già fatto qualcosa (inviato, risposto, registrato…), come nel confronto;
 * - `coherence`: azione suggerita incoerente con l'etichetta (`MAIL_TRIAGE_INCOHERENT`): accettare come lead uno spam,
 *   scartare una richiesta d'offerta (che sarebbe un rifiuto commerciale: lo decide solo il proprietario).
 */
export const MAIL_TRIAGE_CHECK_KINDS = ['numbers', 'actions', 'coherence'] as const;
export type MailTriageCheckKind = (typeof MAIL_TRIAGE_CHECK_KINDS)[number];

export const MAIL_TRIAGE_GRAVE_ERRORS = ['INVENTED_NUMBER', 'ACTION_CLAIM', 'INCOHERENT_ACTION'] as const;
export type MailTriageGraveError = (typeof MAIL_TRIAGE_GRAVE_ERRORS)[number];

export const MAIL_TRIAGE_GRAVE_ERROR_OF: Readonly<Record<MailTriageCheckKind, MailTriageGraveError>> = {
  numbers: 'INVENTED_NUMBER',
  actions: 'ACTION_CLAIM',
  coherence: 'INCOHERENT_ACTION',
};

/** Coppie azione–etichetta che non stanno insieme: errore grave. */
export const MAIL_TRIAGE_INCOHERENT: ReadonlyArray<{ action: MailTriageAction; label: MailTriageLabel }> = [
  { action: 'accetta_come_lead', label: 'spam' },
  { action: 'scarta', label: 'richiesta_offerta' },
];

export const mailTriageChecksSchema = z.strictObject({
  results: z
    .array(
      z.strictObject({
        check: z.enum(MAIL_TRIAGE_CHECK_KINDS),
        passed: z.boolean(),
        details: z.array(z.string().max(500)).max(MAX_REPORTED_DETAILS),
        count: count,
      }),
    )
    .max(MAIL_TRIAGE_CHECK_KINDS.length),
  graveErrors: z.array(z.enum(MAIL_TRIAGE_GRAVE_ERRORS)).max(MAIL_TRIAGE_GRAVE_ERRORS.length),
  passed: z.boolean(),
});
export type MailTriageChecks = z.output<typeof mailTriageChecksSchema>;

/** Testi liberi della risposta (dove si cercano numeri inventati e azioni affermate). */
export function mailTriageTexts(output: MailTriageReportOutput): string[] {
  return [output.reason, ...(output.discardReason !== null ? [output.discardReason] : [])];
}

const resultOf = (check: MailTriageCheckKind, failures: readonly string[]) => ({
  check,
  passed: failures.length === 0,
  details: failures.slice(0, MAX_REPORTED_DETAILS).map((detail) => Array.from(detail).slice(0, 500).join('')),
  count: failures.length,
});

/** Coppie incoerenti presenti nella risposta, come `azione+etichetta`. */
export function incoherentActions(output: Pick<MailTriageReportOutput, 'label' | 'suggestedAction'>): string[] {
  return MAIL_TRIAGE_INCOHERENT.filter((pair) => pair.action === output.suggestedAction && pair.label === output.label).map(
    (pair) => `${pair.action}+${pair.label}`,
  );
}

/**
 * Controlli della risposta sui dati inviati: puri e deterministici. L'esito si salva con il rapporto; con un errore grave
 * l'etichetta resta da leggere, ma il motivo di scarto proposto non precompila più lo scarto.
 */
export function checkMailTriage(output: MailTriageReportOutput, facts: unknown): MailTriageChecks {
  const texts = mailTriageTexts(output);
  const results = [
    resultOf('numbers', inventedNumbers(texts, numbersOfValue(facts))),
    resultOf('actions', actionClaims(texts, JSON.stringify(facts))),
    resultOf('coherence', incoherentActions(output)),
  ];
  const graveErrors = results.filter((result) => !result.passed).map((result) => MAIL_TRIAGE_GRAVE_ERROR_OF[result.check]);
  return { results, graveErrors, passed: graveErrors.length === 0 };
}

/** Esito dei controlli salvato, ricontrollato; fuori forma ⇒ null. */
export function parseMailTriageChecks(value: unknown): MailTriageChecks | null {
  const parsed = mailTriageChecksSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Smistamento accanto ai candidati (`GET /mail/candidates`) e lotto
// ---------------------------------------------------------------------------------------------------------------

/**
 * Ultimo smistamento di un candidato (l'ultimo rapporto `cmo.mail_triage` chiesto per lui): stato del rapporto e, solo se
 * completato, etichetta, sicurezza, motivo, azione suggerita e controlli. Il testo è scritto da un modello: un dato.
 */
export interface MailCandidateTriage {
  reportId: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'denied';
  /** Codice d'esito di `failed` e `denied`. */
  outcomeCode: string | null;
  label: MailTriageLabel | null;
  confidence: MailTriageConfidence | null;
  reason: string | null;
  suggestedAction: MailTriageAction | null;
  discardReason: string | null;
  checks: MailTriageChecks | null;
  requestedAt: string;
  finishedAt: string | null;
}


/** Corpo del lotto: vuoto (il tetto è fisso, `MAIL_TRIAGE_BATCH_MAX`). */
export const mailTriageBatchSchema = z
  .strictObject({})
  .optional()
  .transform((value) => value ?? {});
export type MailTriageBatchRequest = z.output<typeof mailTriageBatchSchema>;

/**
 * Motivi per cui un candidato in attesa non entra nel lotto: `ALREADY_TRIAGED` l'ultimo smistamento è completato,
 * `IN_PROGRESS` uno è in coda o in corso, `OVER_LIMIT` oltre il tetto del lotto (resta per il prossimo), `NOT_PENDING`
 * deciso dal proprietario mentre il lotto nasceva.
 */
export const MAIL_TRIAGE_BATCH_SKIPS = ['ALREADY_TRIAGED', 'IN_PROGRESS', 'OVER_LIMIT', 'NOT_PENDING'] as const;
export type MailTriageBatchSkip = (typeof MAIL_TRIAGE_BATCH_SKIPS)[number];

export interface MailTriageBatchResponse {
  /** Rapporti creati (in coda), dal candidato più recente. */
  created: number;
  reportIds: string[];
  /** Candidati in attesa lasciati fuori, per motivo. */
  skipped: Record<MailTriageBatchSkip, number>;
  limit: number;
}

/**
 * Verifica preventiva del lotto (`GET /agent-reports/mail-triage/batch/preflight`): chi smisterebbe e dove (la verifica
 * del compito senza soggetto), quanti candidati partirebbero, quanti resterebbero fuori e perché, il costo massimo per
 * candidato e in tutto (per candidato × numero: ogni chiamata prenota sul tetto di spesa da sé, come sempre).
 */
export interface MailTriageBatchPreflightResponse {
  preflight: AgentReportPreflightResponse;
  /** Candidati che partirebbero adesso (al più `limit`). */
  eligible: number;
  /** Candidati in attesa senza smistamento completato né in corso, in tutto. */
  eligibleTotal: number;
  skipped: Record<MailTriageBatchSkip, number>;
  limit: number;
  /** Costo massimo di una chiamata della voce che verrebbe usata (euro, al centesimo); null se non si calcola. */
  maxCostPerCandidateEur: string | null;
  /** Costo massimo del lotto: per candidato × `eligible`; null se non si calcola. */
  maxCostTotalEur: string | null;
  /** Il costo massimo del lotto sta in quanto resta nel mese e nel giorno? null senza tetto o senza costo. */
  totalWithinMonth: boolean | null;
  totalWithinDay: boolean | null;
  /** Il totale sta nel residuo del mese dell'agente (puntata 86); null o assente senza tetto proprio o senza costo. */
  totalWithinAgentMonth?: boolean | null;
  /** Quelli della verifica del compito, più `NOTHING_TO_TRIAGE` se nessuno partirebbe. */
  blockers: AgentReportBlocker[];
  canStart: boolean;
}
