import { BUSINESS_TIME_ZONE } from '@iconweave/core';
import { CronExpressionParser } from 'cron-parser';

// Orari delle letture pianificate (puntata 101): espressioni cron a cinque campi, ora di Roma, lette dalla stessa libreria di
// pg-boss. Qui si guarda all'indietro: qual è l'ultima ora prevista, anche se in quel minuto il computer dormiva.

const HOUR_MS = 3_600_000;

const wallClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

const parse = (expression: string, currentDate: Date) =>
  // Il seme rende stabili i campi «H», che altrimenti cambierebbero a ogni lettura.
  CronExpressionParser.parse(expression, { currentDate, tz: BUSINESS_TIME_ZONE, hashSeed: 'iconweave-os' });

/**
 * Ultima ora prevista non successiva a `now`. All'indietro la libreria tratta il cambio d'ora in modo diverso che in avanti,
 * dove segue pg-boss: un orario ripetuto in autunno vale la prima volta (salvo un'espressione di ogni ora), uno che in
 * primavera non esiste vale un'ora dopo. Quindi si torna a un'ora certa e si riparte in avanti.
 */
export function lastPlannedTurn(expression: string, now: Date): Date {
  // `prev()` dà l'istante strettamente precedente: un millesimo in più comprende l'ora esatta.
  const back = parse(expression, new Date(now.getTime() + 1));
  const everyHour = new Set(back.fields.hour.values).size === 24;
  const repeated = (at: Date) => !everyHour && wallClock.format(at) === wallClock.format(new Date(at.getTime() - HOUR_MS));
  let turn = back.prev().toDate();
  while (repeated(turn)) turn = back.prev().toDate();
  const forward = parse(expression, turn);
  for (let next = forward.next().toDate(); next <= now; next = forward.next().toDate()) if (!repeated(next)) turn = next;
  return turn;
}

/** Vero per un'espressione a cinque campi che la libreria legge e che ha almeno un'ora passata. */
export function isCronSchedule(expression: string): boolean {
  if (expression.trim().split(/\s+/).length !== 5) return false;
  try {
    return !Number.isNaN(lastPlannedTurn(expression, new Date()).getTime());
  } catch {
    return false;
  }
}
