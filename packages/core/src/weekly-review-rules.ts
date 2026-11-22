import { addDays, romeDate } from './deadline-rules.js';
import { daysBetween } from './finance-rules.js';
import { type InitiativeStatus } from './initiative-rules.js';
import { INITIATIVE_JOURNAL_OPEN_STATUSES } from './initiative-journal-rules.js';
import { romeInstant } from './notification-rules.js';

// Rassegna settimanale della ricerca (`rnd.weekly_review`, 22/11/2026; baseline v3.2 sezione 8: Head of R&D, «Lunedì»;
// sezione 19: fatti, inferenze e ipotesi distinti). Regole pure del perimetro: la settimana (gli ultimi sette giorni nel
// fuso Europe/Rome, oggi compreso), quali iniziative si esaminano (aperte, oppure chiuse dentro la settimana), i giorni
// alla scadenza e il riferimento breve («I1», «I2», …) con cui l'agente le cita. Nessun modello decide quali entrano: lo
// dice questo codice, e i numeri (speso, residuo, costo superato) vengono dalle regole del diario.

/** Giorni della settimana esaminata, oggi compreso. */
export const WEEKLY_REVIEW_WINDOW_DAYS = 7;

/** Iniziative aperte: le stesse in cui si scrive il diario (dall'autorizzazione alla revisione). */
export const WEEKLY_REVIEW_OPEN_STATUSES: readonly InitiativeStatus[] = INITIATIVE_JOURNAL_OPEN_STATUSES;

/** Stati finali che entrano nella rassegna solo se raggiunti dentro la settimana. */
export const WEEKLY_REVIEW_CLOSED_STATUSES: readonly InitiativeStatus[] = ['COMPLETED', 'CANCELLED', 'REJECTED'];

export interface WeeklyReviewWindow {
  /** Oggi a Roma (`AAAA-MM-GG`). */
  today: string;
  /** Primo giorno della settimana (oggi − 6). */
  from: string;
  /** Inizio del primo giorno a Roma, come istante. */
  start: Date;
  /** Fine di oggi a Roma (esclusa), come istante. */
  end: Date;
}

/** La settimana che contiene `now`: dal giorno di sei giorni fa a oggi compreso, nel fuso Europe/Rome (col cambio d'ora). */
export function weeklyReviewWindow(now: Date): WeeklyReviewWindow {
  const today = romeDate(now);
  const from = addDays(today, -(WEEKLY_REVIEW_WINDOW_DAYS - 1));
  return { today, from, start: romeInstant(from, 0), end: romeInstant(addDays(today, 1), 0) };
}

/**
 * Un'iniziativa entra nella rassegna se è aperta, oppure se è arrivata in uno stato finale (COMPLETED, CANCELLED,
 * REJECTED) dentro la settimana (`closedAt` = istante del passaggio, null se non noto ⇒ non entra). Bozze, proposte e
 * iniziative in valutazione non entrano: non hanno ancora un lavoro da esaminare.
 */
export function weeklyReviewIncludes(status: InitiativeStatus, closedAt: Date | null, window: Pick<WeeklyReviewWindow, 'start'>): boolean {
  if (WEEKLY_REVIEW_OPEN_STATUSES.includes(status)) return true;
  if (!WEEKLY_REVIEW_CLOSED_STATUSES.includes(status)) return false;
  return closedAt !== null && closedAt.getTime() >= window.start.getTime();
}

/** Giorni dalla data di oggi alla scadenza: 0 il giorno stesso, negativo se è passata; null senza scadenza. */
export function weeklyReviewDaysToDeadline(deadline: string | null, today: string): number | null {
  return deadline === null ? null : daysBetween(today, deadline);
}

/** Riferimento breve della posizione `index` (da 0) nell'elenco della rassegna: «I1», «I2», … */
export function weeklyReviewRef(index: number): string {
  if (!Number.isSafeInteger(index) || index < 0) throw new Error(`Posizione non valida: ${String(index)}`);
  return `I${index + 1}`;
}
