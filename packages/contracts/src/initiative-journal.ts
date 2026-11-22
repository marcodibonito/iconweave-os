import { z } from 'zod';
import { dateSchema, DEFAULT_LIMIT, type ListResponse, MAX_LIMIT, requiredText } from './common.js';
import { EVIDENCE_CERTAINTIES, type EvidenceCertainty, type InitiativeStatus } from './initiatives.js';

// Diario delle iniziative (migrazione 0044): note di avanzamento, risultati con fonte e certezza, spese già sostenute e
// storni. Sola aggiunta: una spesa sbagliata si storna (`POST /initiatives/{id}/journal/{entryId}/reversal`), mai si
// modifica o si cancella. Il totale speso e il residuo li calcola l'API alla lettura (`initiative-journal-rules.ts` di
// core), mai salvati. Le liste chiuse sono copie di quelle di core, controllate da una prova.

export const INITIATIVE_JOURNAL_KINDS = ['note', 'finding', 'expense', 'expense_reversal'] as const;
export type InitiativeJournalKind = (typeof INITIATIVE_JOURNAL_KINDS)[number];

/** Stati dell'iniziativa in cui il diario si scrive. */
export const INITIATIVE_JOURNAL_OPEN_STATUSES = ['AUTHORIZED', 'IN_PROGRESS', 'BLOCKED', 'UNDER_REVIEW'] as const;

/** Tetti di lunghezza (uguali ai CHECK del database; il motivo dello storno come gli altri motivi delle iniziative). */
export const INITIATIVE_JOURNAL_LIMITS = Object.freeze({ text: 2000, source: 500, reason: 500 });

/** Codici d'errore dell'API del diario. */
export const INITIATIVE_JOURNAL_ERROR_CODES = [
  // iniziativa non in AUTHORIZED, IN_PROGRESS, BLOCKED o UNDER_REVIEW (corpo con `status`)
  'INITIATIVE_JOURNAL_CLOSED',
  // dato coerente nella forma ma non ammesso (per esempio la data della spesa nel futuro)
  'INITIATIVE_JOURNAL_INVALID',
  // la voce non è una spesa (una nota, un risultato, uno storno)
  'INITIATIVE_JOURNAL_NOT_REVERSIBLE',
  // la spesa ha già il suo storno
  'INITIATIVE_JOURNAL_ALREADY_REVERSED',
] as const;
export type InitiativeJournalErrorCode = (typeof INITIATIVE_JOURNAL_ERROR_CODES)[number];

const L = INITIATIVE_JOURNAL_LIMITS;

/** Importo in euro maggiore di zero, al più 10 cifre intere e 2 decimali (`numeric(12,2)`). */
const positiveEuroSchema = z
  .string('Importo obbligatorio')
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, 'Importo non valido: per esempio "120.50", al massimo 2 decimali')
  .refine((value) => /[1-9]/.test(value), 'L’importo è maggiore di zero');

const entryText = requiredText(L.text);

/**
 * Nuova voce, secondo il tipo: nota (solo il testo), risultato (testo, fonte e certezza), spesa (descrizione, importo e
 * giorno). Un campo che il tipo non prevede è rifiutato con 400. Lo storno ha il suo indirizzo: qui non si scrive.
 */
export const initiativeJournalCreateSchema = z.discriminatedUnion(
  'kind',
  [
    z.strictObject({ kind: z.literal('note'), text: entryText }),
    z.strictObject({
      kind: z.literal('finding'),
      text: entryText,
      source: requiredText(L.source),
      certainty: z.enum(EVIDENCE_CERTAINTIES, 'Certezza: fatto, inferenza o ipotesi'),
    }),
    z.strictObject({ kind: z.literal('expense'), text: entryText, amountEur: positiveEuroSchema, spentOn: dateSchema }),
  ],
  { error: 'Tipo di voce: nota, risultato o spesa (lo storno si fa dalla spesa)' },
);
export type InitiativeJournalCreateRequest = z.output<typeof initiativeJournalCreateSchema>;
export type InitiativeJournalCreateInput = z.input<typeof initiativeJournalCreateSchema>;

/** Storno di una spesa: il motivo; importo uguale a quello della spesa, giorno di oggi (fuso Europe/Rome). */
export const initiativeJournalReversalSchema = z.strictObject({ reason: requiredText(L.reason) });
export type InitiativeJournalReversalRequest = z.output<typeof initiativeJournalReversalSchema>;
export type InitiativeJournalReversalInput = z.input<typeof initiativeJournalReversalSchema>;

const queryInteger = (label: string, min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/, `${label}: numero intero non negativo`)
    .transform(Number)
    .pipe(z.number().int().min(min, `${label}: almeno ${min}`).max(max, `${label}: al massimo ${max}`));

/** Elenco delle voci a pagine, dalla più recente, con il filtro del tipo. */
export const initiativeJournalListQuerySchema = z.strictObject({
  limit: queryInteger('limit', 1, MAX_LIMIT).default(DEFAULT_LIMIT),
  offset: queryInteger('offset', 0, 1_000_000).default(0),
  kind: z.enum(INITIATIVE_JOURNAL_KINDS, 'Filtro del tipo non valido: note, finding, expense o expense_reversal').optional(),
});
export type InitiativeJournalListQuery = z.output<typeof initiativeJournalListQuerySchema>;

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

/** Totale speso dal diario (spese meno storni) e residuo rispetto al costo massimo: calcolati alla lettura. */
export interface InitiativeSpendingResponse {
  spentEur: string;
  /** Somma delle spese, stornate comprese. */
  expensesEur: string;
  reversalsEur: string;
  maxCostEur: string | null;
  /** Null senza costo massimo; negativo se il costo massimo è superato. */
  remainingEur: string | null;
  /** Speso oltre il costo massimo (uguale non è oltre). */
  overMaxCost: boolean;
  expenseCount: number;
  reversedCount: number;
}

export interface InitiativeJournalEntryResponse {
  id: string;
  initiativeId: string;
  kind: InitiativeJournalKind;
  /** La nota, il risultato, la descrizione della spesa o il motivo dello storno. */
  text: string;
  /** Solo per il risultato. */
  source: string | null;
  certainty: EvidenceCertainty | null;
  /** Solo per spesa e storno. */
  amountEur: string | null;
  spentOn: string | null;
  /** Solo per lo storno: la spesa stornata. */
  reversesId: string | null;
  reverses: { id: string; text: string; amountEur: string; spentOn: string } | null;
  /** Solo per la spesa già stornata: lo storno. */
  reversedBy: { id: string; text: string; spentOn: string; createdAt: string } | null;
  createdBy: string;
  createdAt: string;
}

export interface InitiativeJournalListResponse extends ListResponse<InitiativeJournalEntryResponse> {
  spending: InitiativeSpendingResponse;
  /** Il diario si scrive adesso (stato dell'iniziativa tra quelli ammessi). */
  open: boolean;
  status: InitiativeStatus;
}

/** Risposta di una scrittura: la voce nuova e il totale aggiornato. */
export interface InitiativeJournalWriteResponse {
  entry: InitiativeJournalEntryResponse;
  spending: InitiativeSpendingResponse;
}
