import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { WORKER_HEARTBEAT_INTERVAL_MS, WORKER_LOST_AFTER_MS, WORKER_SWEEP_INTERVAL_MS } from '@iconweave/core';
import {
  type ClosedExecutions,
  closedExecutionsCount,
  closeLostWorkerExecutions,
  continueComparisonsAfterInterruption,
  type Database,
  databaseUnavailableCode,
  type ModelComparisonSend,
  readMigrationJournal,
  registerWorkerInstance,
  safeErrorLabel,
  stopWorkerInstance,
  touchWorkerInstance,
} from '@iconweave/database';
import type { QueueLogger } from './fic/queue.js';

// Istanza del worker (migrazione 0063, puntata 65). All'avvio si registra con un identificativo casuale, la versione del
// codice (ultima migrazione del registro) e l'impronta del nome dell'host; batte ogni 15 secondi (timer `unref`, saltato
// in silenzio col database spento); cerca le istanze perse all'avvio e ogni 30 secondi (un timer nel processo: la
// granularità minima delle pianificazioni di pg-boss è il minuto). All'arresto ordinato, PRIMA di fermare la coda, segna
// la sua istanza ferma e chiude le sue esecuzioni in corso `WORKER_STOPPED`, nella stessa transazione. Mai una nuova
// chiamata né un nuovo tentativo: le chiamate in volo finiscono da sole e i loro esiti tardivi si scartano (compare-and-set).

export interface WorkerInstanceMonitorOptions {
  db: Database;
  logger: QueueLogger;
  clock?: { now(): Date };
  /** Solo per le prove: intervalli più brevi. */
  heartbeatMs?: number;
  sweepMs?: number;
  lostAfterMs?: number;
  /** Versione del codice (predefinita: ultima migrazione del registro del pacchetto del database). */
  codeVersion?: string | null;
}

/** Prime 12 cifre esadecimali dello SHA-256 del nome dell'host: distingue due macchine senza dire quale. */
export const hostHash = (name: string = hostname()): string => createHash('sha256').update(name).digest('hex').slice(0, 12);

function defaultCodeVersion(): string | null {
  try {
    const tag = readMigrationJournal().at(-1)?.tag ?? null;
    return tag !== null && /^[A-Za-z0-9._+-]{1,60}$/.test(tag) ? tag : null;
  } catch {
    return null;
  }
}

const describeClosed = (closed: ClosedExecutions): string =>
  [
    closed.agentReports && `${closed.agentReports} rapporti`,
    closed.comparisonItems && `${closed.comparisonItems} righe di confronti`,
    closed.backups && `${closed.backups} backup`,
    closed.imports && `${closed.imports} importazioni`,
    closed.mail && `${closed.mail} letture della posta`,
    closed.calendar && `${closed.calendar} sincronizzazioni`,
    closed.retention && `${closed.retention} pulizie della conservazione`,
  ]
    .filter(Boolean)
    .join(', ');

export class WorkerInstanceMonitor {
  private readonly clock: { now(): Date };
  private instanceId: string | null = null;
  private heartbeat?: NodeJS.Timeout;
  private sweeper?: NodeJS.Timeout;
  private send: ModelComparisonSend | null = null;
  private stopped = false;

  constructor(private readonly options: WorkerInstanceMonitorOptions) {
    this.clock = options.clock ?? { now: () => new Date() };
  }

  /** Identificativo dell'istanza registrata; null se la registrazione non è riuscita (database non aggiornato). */
  get id(): string | null {
    return this.instanceId;
  }

  /** Registra l'istanza. Non lancia: senza registrazione le esecuzioni non portano l'istanza (resta il lease). */
  async register(): Promise<string | null> {
    try {
      const row = await registerWorkerInstance(this.options.db, {
        now: this.clock.now(),
        codeVersion: this.options.codeVersion === undefined ? defaultCodeVersion() : this.options.codeVersion,
        hostHash: hostHash(),
      });
      this.instanceId = row.id;
      this.options.logger.log(`Istanza del worker ${row.id} registrata`);
    } catch (error) {
      this.options.logger.warn(`Istanza del worker non registrata (${safeErrorLabel(error)}): resta solo il lease come rete di sicurezza`);
    }
    return this.instanceId;
  }

  /** Avvia battito e giro di controllo (dopo la coda: i confronti toccati accodano il seguito con `send`). */
  start(send: ModelComparisonSend | null): void {
    this.send = send;
    this.heartbeat = setInterval(() => void this.beat(), this.options.heartbeatMs ?? WORKER_HEARTBEAT_INTERVAL_MS);
    this.heartbeat.unref();
    this.sweeper = setInterval(() => void this.sweep().catch(() => undefined), this.options.sweepMs ?? WORKER_SWEEP_INTERVAL_MS);
    this.sweeper.unref();
  }

  /** Un battito; col database spento si salta in silenzio (l'istanza risulterà persa se dura oltre 60 s). */
  async beat(): Promise<boolean> {
    if (this.instanceId === null || this.stopped) return false;
    try {
      return await touchWorkerInstance(this.options.db, { id: this.instanceId, now: this.clock.now() });
    } catch (error) {
      if (databaseUnavailableCode(error) === null) this.options.logger.warn(`Battito dell'istanza non scritto (${safeErrorLabel(error)})`);
      return false;
    }
  }

  /** Giro di controllo: le esecuzioni delle istanze perse si chiudono `WORKER_LOST`. */
  async sweep(): Promise<ClosedExecutions | null> {
    try {
      const closed = await closeLostWorkerExecutions(this.options.db, {
        now: this.clock.now(),
        lostAfterMs: this.options.lostAfterMs ?? WORKER_LOST_AFTER_MS,
        exceptId: this.instanceId,
      });
      if (closedExecutionsCount(closed) > 0) {
        this.options.logger.warn(`Lavoro di un worker perso chiuso come interrotto (WORKER_LOST): ${describeClosed(closed)}`);
        await this.continueComparisons(closed);
      }
      return closed;
    } catch (error) {
      if (databaseUnavailableCode(error) === null) this.options.logger.warn(`Giro di controllo delle istanze non riuscito (${safeErrorLabel(error)})`);
      return null;
    }
  }

  /**
   * Arresto ordinato: ferma i timer, segna l'istanza ferma e chiude le sue esecuzioni in corso `WORKER_STOPPED` in una
   * transazione, poi chiude o fa proseguire i confronti toccati. Da chiamare PRIMA di fermare la coda. Ripetibile.
   */
  async stop(): Promise<ClosedExecutions | null> {
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.sweeper) clearInterval(this.sweeper);
    this.heartbeat = undefined;
    this.sweeper = undefined;
    if (this.instanceId === null || this.stopped) return null;
    this.stopped = true;
    try {
      const closed = await stopWorkerInstance(this.options.db, { id: this.instanceId, now: this.clock.now() });
      if (closedExecutionsCount(closed) > 0) {
        this.options.logger.warn(`Arresto del worker: lavoro in corso chiuso come interrotto (WORKER_STOPPED): ${describeClosed(closed)}`);
        await this.continueComparisons(closed);
      }
      return closed;
    } catch (error) {
      this.options.logger.warn(`Arresto del worker: lavoro in corso non chiuso (${safeErrorLabel(error)}); lo chiuderà il giro di controllo`);
      return null;
    }
  }

  private async continueComparisons(closed: ClosedExecutions): Promise<void> {
    if (closed.comparisons.length === 0 || this.send === null) return;
    await continueComparisonsAfterInterruption(this.options.db, this.send, { now: this.clock.now(), comparisons: closed.comparisons });
  }
}
