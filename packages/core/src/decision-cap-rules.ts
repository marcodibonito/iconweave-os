import { addDays } from './deadline-rules.js';

// Tetto giornaliero delle richieste di consenso sottoposte al proprietario (regola 6 di CLAUDE.md; baseline v3.2,
// «Vincoli iniziali proposti»: «massimo cinque decisioni ordinarie al giorno»). Le regole pure che servono sia al
// Governor (presentazione alla nascita, giro della coda) sia al database (dati dei rapporti degli agenti, puntata 68)
// stanno qui, in un solo punto: il Governor le riesporta, il database le usa senza dipendere dal Governor.

/** Tetto proposto, non approvato (D11): vale finché la policy non indica un tetto suo. */
export const PROPOSED_DAILY_DECISION_CAP = 5;
/** Limiti ammessi per il tetto scritto nella policy. */
export const DAILY_DECISION_CAP_MIN = 1;
export const DAILY_DECISION_CAP_MAX = 50;

export const isValidDailyDecisionCap = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= DAILY_DECISION_CAP_MIN && value <= DAILY_DECISION_CAP_MAX;

/**
 * Tetto in uso secondo un documento di policy qualunque (anche illeggibile): `limits.dailyDecisionCap` se valido,
 * altrimenti il valore proposto (`proposed: true`).
 */
export function dailyDecisionCapFromDocument(document: unknown): { cap: number; proposed: boolean } {
  const limits = typeof document === 'object' && document !== null ? (document as { limits?: unknown }).limits : undefined;
  const value = typeof limits === 'object' && limits !== null ? (limits as { dailyDecisionCap?: unknown }).dailyDecisionCap : undefined;
  return isValidDailyDecisionCap(value) ? { cap: value, proposed: false } : { cap: PROPOSED_DAILY_DECISION_CAP, proposed: true };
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
