import { dailyDecisionCapFromDocument, isValidDailyDecisionCap, OPERATIONS } from '@iconweave/core';
import type { PolicyDocument } from './policy.js';

// Tetto giornaliero delle richieste di consenso sottoposte al proprietario (regola 6 di CLAUDE.md; baseline v3.2,
// «Vincoli iniziali proposti»: «massimo cinque decisioni ordinarie al giorno»). Il limite non sopprime incidenti,
// scadenze critiche o revoche urgenti; le richieste eccedenti restano in coda e non diventano mai approvate da sole.
// Codice puro: il giorno lo calcola chi chiama (fuso Europe/Rome), il conteggio lo legge il database. Tetto proposto,
// limiti, giorno previsto e posti liberi stanno in `@iconweave/core` (`decision-cap-rules.ts`), condivisi col database.

export {
  DAILY_DECISION_CAP_MAX,
  DAILY_DECISION_CAP_MIN,
  type ExpectedDayInput,
  expectedPresentationDay,
  freeSlotsToday,
  isValidDailyDecisionCap,
  PROPOSED_DAILY_DECISION_CAP,
} from '@iconweave/core';

/**
 * Tetto in uso secondo il documento della policy: quello indicato, se valido, altrimenti il valore proposto
 * (`proposed: true`). Un documento illeggibile non arriva qui con effetti: il Governor nega già ogni azione.
 */
export function dailyDecisionCapOf(document: PolicyDocument | null | undefined): { cap: number; proposed: boolean } {
  return dailyDecisionCapFromDocument(document);
}

/**
 * Classe della decisione chiesta al proprietario: `ordinary` conta nel tetto, `urgent` (incidenti, scadenze critiche,
 * revoche urgenti) si presenta sempre e non conta.
 */
export const DECISION_CLASSES = ['ordinary', 'urgent'] as const;
export type DecisionClass = (typeof DECISION_CLASSES)[number];

/**
 * Operazioni urgenti. Oggi nessuna: tutte le operazioni del registro sono ordinarie (una prova lo fissa). Una nuova
 * operazione urgente si aggiunge qui, con la sua prova.
 */
export const URGENT_OPERATIONS: ReadonlySet<string> = Object.freeze(new Set<string>());

/** Classe di un'operazione: urgente solo se elencata, altrimenti ordinaria (anche se sconosciuta). */
export const decisionClassOf = (operationType: string): DecisionClass =>
  URGENT_OPERATIONS.has(operationType) ? 'urgent' : 'ordinary';

/** Le operazioni del registro con la loro classe: per le prove e per chi le mostra. */
export const operationDecisionClasses = (): ReadonlyArray<{ type: string; decisionClass: DecisionClass }> =>
  OPERATIONS.map((operation) => ({ type: operation.type, decisionClass: decisionClassOf(operation.type) }));

/**
 * Come una richiesta arriva davanti al proprietario:
 * - `cap`: presentata entro il tetto del giorno (subito o dalla coda);
 * - `urgent`: urgente, presentata subito e fuori dal tetto;
 * - `owner_early`: il proprietario ha scelto di guardarla prima del suo turno; non consuma il tetto del giorno.
 */
export const APPROVAL_PRESENTATIONS = ['cap', 'urgent', 'owner_early'] as const;
export type ApprovalPresentation = (typeof APPROVAL_PRESENTATIONS)[number];

export interface PresentationInput {
  decisionClass: DecisionClass;
  /** Richieste presentate oggi (fuso Europe/Rome) entro il tetto: solo `cap`. */
  presentedToday: number;
  cap: number;
}

export type PresentationDecision =
  | { kind: 'present_now'; presentation: Extract<ApprovalPresentation, 'cap' | 'urgent'> }
  | { kind: 'queue' };

/** Presentare subito o mettere in coda. Le urgenti si presentano sempre; le ordinarie finché c'è posto nel tetto. */
export function decidePresentation(input: PresentationInput): PresentationDecision {
  if (input.decisionClass === 'urgent') return { kind: 'present_now', presentation: 'urgent' };
  if (!isValidDailyDecisionCap(input.cap)) throw new Error(`Tetto delle decisioni non valido: ${String(input.cap)}`);
  if (!Number.isSafeInteger(input.presentedToday) || input.presentedToday < 0) {
    throw new Error(`Conteggio delle richieste presentate non valido: ${String(input.presentedToday)}`);
  }
  return input.presentedToday < input.cap ? { kind: 'present_now', presentation: 'cap' } : { kind: 'queue' };
}
