import { addDays, OPERATIONS } from '@iconweave/core';
import type { PolicyDocument } from './policy.js';

// Tetto giornaliero delle richieste di consenso sottoposte al proprietario (regola 6 di CLAUDE.md; baseline v3.2,
// «Vincoli iniziali proposti»: «massimo cinque decisioni ordinarie al giorno»). Il limite non sopprime incidenti,
// scadenze critiche o revoche urgenti; le richieste eccedenti restano in coda e non diventano mai approvate da sole.
// Codice puro: il giorno lo calcola chi chiama (fuso Europe/Rome), il conteggio lo legge il database.

/** Tetto proposto, non approvato (D11): vale finché la policy non indica un tetto suo. */
export const PROPOSED_DAILY_DECISION_CAP = 5;
/** Limiti ammessi per il tetto scritto nella policy. */
export const DAILY_DECISION_CAP_MIN = 1;
export const DAILY_DECISION_CAP_MAX = 50;

export const isValidDailyDecisionCap = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= DAILY_DECISION_CAP_MIN && value <= DAILY_DECISION_CAP_MAX;

/**
 * Tetto in uso secondo il documento della policy: quello indicato, se valido, altrimenti il valore proposto
 * (`proposed: true`). Un documento illeggibile non arriva qui con effetti: il Governor nega già ogni azione.
 */
export function dailyDecisionCapOf(document: PolicyDocument | null | undefined): { cap: number; proposed: boolean } {
  const value = (document as { limits?: { dailyDecisionCap?: unknown } } | null | undefined)?.limits?.dailyDecisionCap;
  return isValidDailyDecisionCap(value) ? { cap: value, proposed: false } : { cap: PROPOSED_DAILY_DECISION_CAP, proposed: true };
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

/** Quante richieste in coda si possono presentare oggi (mai negativo). */
export const freeSlotsToday = (cap: number, presentedToday: number): number => Math.max(0, cap - presentedToday);

export interface ExpectedDayInput {
  /** Oggi nel fuso Europe/Rome, `AAAA-MM-GG`. */
  today: string;
  cap: number;
  presentedToday: number;
  /** Posizione nella coda, da 1, in ordine di arrivo. */
  position: number;
}

/**
 * Giorno previsto di presentazione di una richiesta in coda: oggi se c'è ancora posto per lei, poi `cap` richieste al
 * giorno. È una stima: le urgenti e quelle guardate prima dal proprietario non consumano il tetto, e la coda non
 * cambia ordine; un tetto cambiato nella policy cambia la stima.
 */
export function expectedPresentationDay(input: ExpectedDayInput): string {
  if (!isValidDailyDecisionCap(input.cap)) throw new Error(`Tetto delle decisioni non valido: ${String(input.cap)}`);
  if (!Number.isSafeInteger(input.position) || input.position < 1) throw new Error(`Posizione non valida: ${String(input.position)}`);
  const free = freeSlotsToday(input.cap, input.presentedToday);
  if (input.position <= free) return input.today;
  return addDays(input.today, Math.ceil((input.position - free) / input.cap));
}
