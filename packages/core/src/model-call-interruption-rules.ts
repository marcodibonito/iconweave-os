import { MODEL_ROUTES } from './model-rules.js';
import { routeTiming } from './model-timing-rules.js';

// Chiamate a un modello rimaste aperte (puntata 106). Una riga di `model_calls` nasce `started` e la chiude la porta dei
// modelli quando la chiamata torna. Se il worker si ferma durante la chiamata (arresto, crash, lease scaduto) nessuno la
// chiude più: resta «in corso» per sempre e la sua prenotazione resta sul tetto di spesa del mese. Regole pure: quando
// una chiamata `started` va chiusa come interrotta, e quanto le si addebita. Il database ripete le stesse condizioni nel
// guardiano `model_calls_guard` (migrazione 0084) e una prova confronta le costanti.
//
// Mai una nuova chiamata né un secondo tentativo: chiudere vuol dire solo scrivere l'esito.

/** Codice d'errore (`model_calls.error_code`, stato `failed`) di una chiamata chiusa come interrotta. */
export const MODEL_CALL_INTERRUPTED_CODE = 'INTERRUPTED';

/**
 * Dopo quanti minuti una chiamata `started` senza rapporto né riga di confronto si considera interrotta. Proposto, da
 * confermare: ben oltre il lease più lungo di un rapporto (LM Studio, 1320 s) e oltre la scadenza della coda dei
 * rapporti (1500 s), così nessuna chiamata viva si chiude per errore. Oggi nessuna strada del worker crea chiamate
 * senza padrone (le chiamate nate prima della migrazione 0067 sì).
 */
export const MODEL_CALL_ORPHAN_AFTER_MINUTES = 120;

/** Perché una chiamata si chiude come interrotta. */
export const MODEL_CALL_INTERRUPTION_REASONS = ['report_closed', 'comparison_item_closed', 'orphan_expired'] as const;
export type ModelCallInterruptionReason = (typeof MODEL_CALL_INTERRUPTION_REASONS)[number];

/** Stati del rapporto e della riga di confronto in cui il lavoro è ancora vivo: la chiamata può ancora tornare. */
export const MODEL_CALL_LIVE_REPORT_STATUSES = ['queued', 'running'] as const;
export const MODEL_CALL_LIVE_COMPARISON_ITEM_STATUSES = ['pending', 'running'] as const;

/** A chi appartiene la chiamata, con lo stato di adesso del padrone. */
export type ModelCallOwnerState =
  | { kind: 'report'; status: string }
  | { kind: 'comparison_item'; status: string }
  | { kind: 'none' };

/**
 * Una chiamata va chiusa come interrotta? Solo se è `started` e: il rapporto collegato non è più in coda né in corso;
 * oppure la riga di confronto collegata è finita; oppure non ha padrone ed è partita da più di
 * `MODEL_CALL_ORPHAN_AFTER_MINUTES` minuti (uguale non basta). Altrimenti null.
 */
export function modelCallInterruption(input: {
  status: string;
  startedAt: Date;
  owner: ModelCallOwnerState;
  now: Date;
  orphanAfterMinutes?: number;
}): ModelCallInterruptionReason | null {
  if (input.status !== 'started') return null;
  const { owner } = input;
  if (owner.kind === 'report') {
    return (MODEL_CALL_LIVE_REPORT_STATUSES as readonly string[]).includes(owner.status) ? null : 'report_closed';
  }
  if (owner.kind === 'comparison_item') {
    return (MODEL_CALL_LIVE_COMPARISON_ITEM_STATUSES as readonly string[]).includes(owner.status) ? null : 'comparison_item_closed';
  }
  const minutes = input.orphanAfterMinutes ?? MODEL_CALL_ORPHAN_AFTER_MINUTES;
  return input.now.getTime() - input.startedAt.getTime() > minutes * 60_000 ? 'orphan_expired' : null;
}

/**
 * Costo in euro a carico del tetto di una chiamata interrotta: esito incerto senza token, quindi l'intera prenotazione
 * (come `chargedCostEur` per `TIMEOUT`, `NETWORK`, `UNKNOWN`). Senza prenotazione (chiamate di prima del tetto) nessun
 * costo. Così il tetto non si allarga: speso più prenotato del mese resta uguale prima e dopo la chiusura.
 */
export function interruptedCallCostEur(reservedEur: bigint | null): bigint | null {
  return reservedEur;
}

/** Durata registrata di una chiamata chiusa: millisecondi, mai negativa, al più il massimo di un intero a 32 bit. */
export const MODEL_CALL_MAX_DURATION_MS = 2_147_483_647;
export function interruptedCallDurationMs(startedAt: Date, finishedAt: Date): number {
  return Math.min(Math.max(finishedAt.getTime() - startedAt.getTime(), 0), MODEL_CALL_MAX_DURATION_MS);
}

/** Lease più lungo di un rapporto tra tutte le strade (in secondi): la soglia delle chiamate senza padrone lo supera. */
export const longestModelLeaseSeconds = (): number => Math.max(...MODEL_ROUTES.map((route) => routeTiming(route).leaseSeconds));
