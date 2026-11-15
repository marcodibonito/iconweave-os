// Stato della raggiungibilità del database visto dall'API e righe del registro che lo raccontano, senza ripetersi:
// una riga al primo errore, poi al massimo una ogni `DATABASE_LOG_INTERVAL_MS` con il conteggio delle richieste
// respinte nel frattempo, e una riga quando il database torna. Orologio e registro sostituibili nelle prove.

/** Intervallo minimo fra due righe «database non raggiungibile». */
export const DATABASE_LOG_INTERVAL_MS = 30_000;

export interface AvailabilityLog {
  warn(message: string): void;
  log(message: string): void;
}

export interface AvailabilityClock {
  now(): Date;
}

const seconds = (ms: number): string => `${Math.max(0, Math.round(ms / 1000))} s`;
const rejectedRequests = (n: number): string => (n === 1 ? '1 richiesta respinta' : `${n} richieste respinte`);

export class DatabaseAvailability {
  /** Istante (ms) del primo errore della serie in corso; `null` se il database è raggiungibile. */
  private downSince: number | null = null;
  private lastLoggedAt = 0;
  /** Richieste respinte dopo l'ultima riga scritta. */
  private sinceLastLine = 0;
  private total = 0;
  private probing: Promise<void> | null = null;

  constructor(
    private readonly log: AvailabilityLog,
    private readonly clock: AvailabilityClock = { now: () => new Date() },
    private readonly intervalMs: number = DATABASE_LOG_INTERVAL_MS,
  ) {}

  get unavailable(): boolean {
    return this.downSince !== null;
  }

  /** Una richiesta respinta con 503 perché il database non si raggiunge. */
  rejected(code: string, request: string): void {
    const now = this.clock.now().getTime();
    this.total++;
    if (this.downSince === null) {
      this.downSince = now;
      this.lastLoggedAt = now;
      this.sinceLastLine = 0;
      this.log.warn(`Database non raggiungibile (causa ${code}): ${request} respinta con 503. Le prossime richieste respinte si contano, senza una riga ciascuna.`);
      return;
    }
    this.sinceLastLine++;
    if (now - this.lastLoggedAt < this.intervalMs) return;
    this.log.warn(
      `Database ancora non raggiungibile da ${seconds(now - this.downSince)} (causa ${code}): ${rejectedRequests(this.sinceLastLine)} con 503 negli ultimi ${seconds(now - this.lastLoggedAt)}; ultima ${request}.`,
    );
    this.lastLoggedAt = now;
    this.sinceLastLine = 0;
  }

  /** Il database ha risposto: se era non raggiungibile, una riga di ripresa. */
  reachable(): void {
    if (this.downSince === null) return;
    const now = this.clock.now().getTime();
    this.log.log(`Database di nuovo raggiungibile dopo ${seconds(now - this.downSince)}: ${rejectedRequests(this.total)} con 503 in tutto.`);
    this.downSince = null;
    this.sinceLastLine = 0;
    this.total = 0;
  }

  /**
   * Dopo una richiesta riuscita, mentre il database risulta non raggiungibile: una lettura leggera lo conferma prima di
   * scrivere la ripresa (una richiesta riuscita può non aver toccato il database). Una sola verifica alla volta.
   */
  confirm(probe: () => Promise<unknown>): Promise<void> {
    if (this.downSince === null) return Promise.resolve();
    this.probing ??= probe()
      .then(
        () => this.reachable(),
        () => undefined,
      )
      .finally(() => {
        this.probing = null;
      });
    return this.probing;
  }
}
