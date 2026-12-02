import type { RetentionJob } from '@iconweave/contracts';
import { RETENTION_BATCH_SIZE, RETENTION_MAX_ROWS_PER_RUN, type RetentionErrorCode } from '@iconweave/core';
import {
  claimRetentionRun,
  completeRetentionRun,
  deleteDomainEventsBatch,
  deleteWorkerInstancesBatch,
  expireRetentionRuns,
  failRetentionRun,
  findRetentionRunById,
  latestRetentionSettings,
  retentionHasMore,
  type Database,
} from '@iconweave/database';
import type { QueueLogger } from '../fic/queue.js';

// Esecuzione di una pulizia della conservazione (coda `retention-run`, nessun nuovo tentativo automatico). La riga si
// prende con un compare-and-set (`queued → running`), la data limite la scrive il database; poi lotti di al più 5000
// righe, ognuno in una transazione breve sotto il lock consultivo dell'azienda (o del sistema), fino a 200000 righe:
// oltre, la pulizia finisce con `more_remaining` e il resto lo toglie quella del giorno dopo. Le cancellazioni stanno
// tutte in `@iconweave/database` (`deleteDomainEventsBatch`, `deleteWorkerInstancesBatch`): qui nessun SQL.
// L'arresto di emergenza NON ferma la pulizia: non è un'azione degli agenti né verso l'esterno. Nel log solo
// identificativi, conteggi e codici.

export interface RetentionRunnerOptions {
  db: Database;
  logger: QueueLogger;
  clock?: { now(): Date };
  /** Istanza del worker registrata all'avvio (puntata 65): la pulizia presa la porta con sé. */
  workerInstanceId?: string | null;
  /** Solo per le prove: lotti e tetto più piccoli. */
  batchSize?: number;
  maxRows?: number;
}

export type RetentionRunOutcome =
  | { status: 'completed'; deleted: number; moreRemaining: boolean }
  | { status: 'failed'; errorCode: RetentionErrorCode; deleted: number }
  | { status: 'skipped' };

export class RetentionRunner {
  private readonly clock: { now(): Date };

  constructor(private readonly options: RetentionRunnerOptions) {
    this.clock = options.clock ?? { now: () => new Date() };
  }

  /** Chiude le pulizie rimaste a metà (lease scaduto, coda scaduta). */
  expire() {
    return expireRetentionRuns(this.options.db, this.clock.now());
  }

  async run(job: RetentionJob): Promise<RetentionRunOutcome> {
    const { db, logger } = this.options;
    const queued = await findRetentionRunById(db, job.runId);
    if (!queued || queued.status !== 'queued') return { status: 'skipped' };
    if (queued.organizationId !== null && !(await latestRetentionSettings(db, queued.organizationId))) {
      await failRetentionRun(db, { runId: job.runId, now: this.clock.now(), errorCode: 'SETTINGS_MISSING' });
      return { status: 'failed', errorCode: 'SETTINGS_MISSING', deleted: 0 };
    }
    const run = await claimRetentionRun(db, { runId: job.runId, now: this.clock.now(), workerInstanceId: this.options.workerInstanceId ?? null });
    if (!run) return { status: 'skipped' };

    const batchSize = Math.min(this.options.batchSize ?? RETENTION_BATCH_SIZE, RETENTION_BATCH_SIZE);
    const maxRows = Math.min(this.options.maxRows ?? RETENTION_MAX_ROWS_PER_RUN, RETENTION_MAX_ROWS_PER_RUN);
    let deleted = 0;
    let exhausted = false;
    try {
      while (deleted < maxRows) {
        const limit = Math.min(batchSize, maxRows - deleted);
        const result =
          run.organizationId === null
            ? await deleteWorkerInstancesBatch(db, { runId: run.id, now: this.clock.now(), limit })
            : await deleteDomainEventsBatch(db, { runId: run.id, organizationId: run.organizationId, now: this.clock.now(), limit });
        // chiusa da altri (lease scaduto, worker perso): nulla da fare
        if (result.stopped) return { status: 'skipped' };
        deleted += result.deleted;
        if (result.deleted < limit) {
          exhausted = true;
          break;
        }
      }
      const moreRemaining = exhausted ? false : await retentionHasMore(db, run);
      await completeRetentionRun(db, { runId: run.id, now: this.clock.now(), moreRemaining });
      logger.log(`Conservazione: pulizia ${run.id} finita, ${deleted} righe tolte${moreRemaining ? ', altre la volta dopo' : ''}`);
      return { status: 'completed', deleted, moreRemaining };
    } catch (error) {
      // Le righe tolte dai lotti già chiusi restano tolte e contate; il resto la volta dopo. Solo il tipo dell'errore.
      await failRetentionRun(db, { runId: run.id, now: this.clock.now(), errorCode: 'CLEANUP_FAILED' });
      logger.warn(`Conservazione: pulizia ${run.id} non riuscita (${error instanceof Error ? error.name : 'errore'})`);
      return { status: 'failed', errorCode: 'CLEANUP_FAILED', deleted };
    }
  }
}
