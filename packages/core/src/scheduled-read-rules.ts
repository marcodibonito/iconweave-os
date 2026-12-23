import { romeDate } from './deadline-rules.js';

// Letture pianificate (puntata 101): Fatture in Cloud, posta e calendario. Gli orari partivano solo se in quel minuto il
// computer era sveglio. Ora conta l'ultima ora prevista (il «turno»): resta dovuta finché una lettura non riesce. Qui la
// regola del turno, quella degli avvisi e l'età dei dati letti; l'ora del turno la calcola il worker dall'espressione cron.

/** Tentativi pianificati per turno, il primo compreso. Valore proposto, non approvato. */
export const READ_TURN_MAX_ATTEMPTS = 3;
/** Attesa dalla fine di un tentativo non riuscito al successivo: al risveglio la rete può non esserci ancora. Proposto. */
export const READ_TURN_RETRY_MINUTES = 15;

/**
 * Che cosa dice l'esito di un tentativo: `retry` se la causa può passare da sola in pochi minuti, `stop` se aspetta il
 * proprietario o il servizio, `ignore` se il tentativo non dice nulla sul servizio (puntata 107: interrotto dal sonno del
 * computer) e quindi non conta tra i tentativi del turno. Quale codice vale che cosa lo dicono i contratti, dove stanno gli
 * elenchi dei codici.
 */
export type ReadAttemptEffect = 'retry' | 'stop' | 'ignore';

export interface ReadTurnFacts {
  /** Una lettura riuscita è stata chiesta dall'ora del turno in poi: pianificata, a mano o, per il calendario, automatica. */
  succeeded: boolean;
  /** Una lettura è in coda o in corso, chiunque l'abbia chiesta. */
  active: boolean;
  /** Tentativi pianificati di questo turno già finiti. */
  attempts: ReadonlyArray<{ finishedAt: Date; effect: ReadAttemptEffect }>;
}

/**
 * - `due`: la lettura parte adesso, anche giorni dopo l'ora prevista;
 * - `waiting`: un errore passeggero da meno di `READ_TURN_RETRY_MINUTES`: il prossimo tentativo parte dopo;
 * - `stopped`: un errore che non passa da solo, o tentativi finiti: niente fino al turno dopo.
 */
export type ReadTurnState = 'done' | 'active' | 'stopped' | 'waiting' | 'due';

/** Stato dell'ultimo turno. I turni precedenti non contano: dieci giorni persi fanno una lettura sola. */
export function readTurnState(facts: ReadTurnFacts, now: Date): ReadTurnState {
  if (facts.succeeded) return 'done';
  if (facts.active) return 'active';
  // Un tentativo interrotto dal sonno non conta e non fa aspettare: il giro dopo riparte solo col computer sveglio.
  const attempts = facts.attempts.filter((attempt) => attempt.effect !== 'ignore');
  if (attempts.length >= READ_TURN_MAX_ATTEMPTS || attempts.some((attempt) => attempt.effect === 'stop')) return 'stopped';
  const lastEnd = Math.max(...attempts.map((attempt) => attempt.finishedAt.getTime()));
  return now.getTime() - lastEnd < READ_TURN_RETRY_MINUTES * 60_000 ? 'waiting' : 'due';
}

/**
 * Avviso per una lettura pianificata non riuscita con un errore passeggero: solo ogni `READ_TURN_MAX_ATTEMPTS` di fila
 * (`position` parte da 1 e riparte dopo una lettura riuscita o un errore che non passa da solo). In un turno è l'ultimo
 * tentativo, quindi al più un avviso per turno; e se il computer si spegne prima, i tentativi dei turni dopo continuano il
 * conto, così un guasto che dura non resta muto.
 */
export const retryFailureNotifies = (position: number): boolean => position > 0 && position % READ_TURN_MAX_ATTEMPTS === 0;

// ---------------------------------------------------------------------------------------------------------------
// Età dei dati letti
// ---------------------------------------------------------------------------------------------------------------

/** Oltre queste ore dalla fine dell'ultima lettura riuscita i dati si dicono vecchi. Valore proposto, non approvato. */
export const DATA_STALE_HOURS = 48;

/** Letture di cui si dice l'età. La posta ne ha due, con esiti indipendenti. */
export const DATA_READ_KEYS = ['fatture_in_cloud', 'mail_leads', 'mail_f24', 'calendar'] as const;
export type DataReadKey = (typeof DATA_READ_KEYS)[number];

/** `never`: nessuna lettura riuscita. Non è «vecchia»: non c'è un dato di cui dire l'età. */
export type DataAge = { state: 'never' } | { state: 'fresh' | 'stale'; lastSucceededAt: Date; days: number };

/** Età di una lettura. `days` sono giorni di calendario a Roma, gli stessi che si contano dalla data mostrata. */
export function dataAge(lastSucceededAt: Date | null, now: Date): DataAge {
  if (lastSucceededAt === null) return { state: 'never' };
  const stale = now.getTime() - lastSucceededAt.getTime() > DATA_STALE_HOURS * 3_600_000;
  const days = Math.round((Date.parse(romeDate(now)) - Date.parse(romeDate(lastSucceededAt))) / 86_400_000);
  return { state: stale ? 'stale' : 'fresh', lastSucceededAt, days: Math.max(0, days) };
}
