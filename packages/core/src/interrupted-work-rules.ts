/**
 * Lavoro interrotto (baseline sezione 7: «ogni task interrotto deve indicare chi lo prende in carico, quale effetto
 * potrebbe essere già avvenuto»; sezione 27, T05, T12, T16). Regole pure: tempi delle istanze del worker, codici
 * d'interruzione, chi riprende un'esecuzione e quale effetto potrebbe essere già avvenuto. Nessuna ripresa automatica di
 * un effetto esterno: le regole 4 e 7 restano come sono.
 */

/** Battito di un'istanza del worker. */
export const WORKER_HEARTBEAT_INTERVAL_MS = 15_000;
/** Un'istanza senza battito da oltre questo tempo è persa (crash): le sue esecuzioni si chiudono con `WORKER_LOST`. */
export const WORKER_LOST_AFTER_MS = 60_000;
/** Ogni quanto il worker cerca le istanze perse (anche all'avvio). */
export const WORKER_SWEEP_INTERVAL_MS = 30_000;
/** Finestra della vista «Lavoro interrotto» e dell'evidenza del G1. */
export const INTERRUPTED_WORK_WINDOW_DAYS = 30;
/** Oltre questo tempo un'interruzione senza esito è «aperta da troppo» (evidenza del G1). */
export const INTERRUPTED_WORK_STALE_HOURS = 24;

/**
 * Codici d'esito di un'esecuzione interrotta: arresto ordinato del worker, istanza persa (crash), presa in carico
 * scaduta (ultima rete di sicurezza).
 */
export const INTERRUPTION_CODES = ['WORKER_STOPPED', 'WORKER_LOST', 'LEASE_EXPIRED'] as const;
export type InterruptionCode = (typeof INTERRUPTION_CODES)[number];

export function isInterruptionCode(code: string | null | undefined): code is InterruptionCode {
  return code != null && (INTERRUPTION_CODES as readonly string[]).includes(code);
}

/** Tipi di lavoro della vista. `ledger`: azione esterna con esito incerto (`UNKNOWN`, `RECONCILING`). */
export const INTERRUPTED_WORK_KINDS = ['agent_report', 'model_comparison', 'backup', 'import', 'mail', 'calendar', 'ledger'] as const;
export type InterruptedWorkKind = (typeof INTERRUPTED_WORK_KINDS)[number];

/** Chi riprende: il proprietario con una richiesta, oppure il prossimo giro della pianificazione. */
export const INTERRUPTED_WORK_PICKERS = ['owner', 'schedule'] as const;
export type InterruptedWorkPicker = (typeof INTERRUPTED_WORK_PICKERS)[number];

/**
 * Effetto che potrebbe essere già avvenuto: nessuno (letture, scritture locali ripetibili), costo del modello forse
 * addebitato (la chiamata resta registrata come avviata con la prenotazione), effetto esterno incerto da riconciliare.
 */
export const INTERRUPTED_WORK_EFFECTS = ['none', 'model_cost', 'external_uncertain'] as const;
export type InterruptedWorkEffect = (typeof INTERRUPTED_WORK_EFFECTS)[number];

/** Stato nella vista: ancora da riprendere o già ripreso (o riconciliato). */
export const INTERRUPTED_WORK_STATES = ['open', 'resumed'] as const;
export type InterruptedWorkState = (typeof INTERRUPTED_WORK_STATES)[number];

/**
 * Chi riprende un'esecuzione interrotta, dall'origine salvata: rapporti `manual` ⇒ proprietario, `scheduled` e
 * `heartbeat` ⇒ pianificazione; confronti ⇒ proprietario; backup, importazioni, letture della posta e sincronizzazioni:
 * `manual` ⇒ proprietario, altrimenti la pianificazione; azioni esterne ⇒ proprietario (riconciliazione con prova).
 */
export function interruptedWorkPicker(kind: InterruptedWorkKind, origin: string | null): InterruptedWorkPicker {
  switch (kind) {
    case 'model_comparison':
    case 'ledger':
      return 'owner';
    case 'agent_report':
      return origin === 'manual' ? 'owner' : 'schedule';
    default:
      return origin === 'manual' ? 'owner' : 'schedule';
  }
}

/**
 * Effetto possibile: rapporti e confronti ⇒ costo del modello; backup, importazioni e letture della posta ⇒ nessuno
 * (scritture locali ripetibili, nessun effetto fuori); sincronizzazione del calendario ⇒ incerto se una sua scrittura è
 * rimasta incerta, altrimenti nessuno; azione esterna incerta ⇒ incerto.
 */
export function interruptedWorkEffect(kind: InterruptedWorkKind, uncertainExternal = false): InterruptedWorkEffect {
  switch (kind) {
    case 'agent_report':
    case 'model_comparison':
      return 'model_cost';
    case 'ledger':
      return 'external_uncertain';
    case 'calendar':
      return uncertainExternal ? 'external_uncertain' : 'none';
    default:
      return 'none';
  }
}

/** L'istanza è persa? Nessun arresto ordinato e ultimo battito più vecchio di `WORKER_LOST_AFTER_MS`. */
export function workerInstanceLost(instance: { stoppedAt: Date | null; lastSeenAt: Date }, now: Date, lostAfterMs = WORKER_LOST_AFTER_MS): boolean {
  return instance.stoppedAt === null && now.getTime() - instance.lastSeenAt.getTime() > lostAfterMs;
}

/**
 * Un'interruzione resta aperta «da troppo»: non ripresa e chiusa da oltre `INTERRUPTED_WORK_STALE_HOURS` (confronto
 * stretto).
 */
export function interruptionStale(item: { state: InterruptedWorkState; at: Date }, now: Date, staleHours = INTERRUPTED_WORK_STALE_HOURS): boolean {
  return item.state === 'open' && now.getTime() - item.at.getTime() > staleHours * 3_600_000;
}
