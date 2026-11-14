import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import {
  APPROVAL_EXECUTION_QUEUE,
  APPROVAL_QUEUE_OPTIONS,
  CALENDAR_SYNC_QUEUE,
  CALENDAR_SYNC_QUEUE_OPTIONS,
  FIC_IMPORT_QUEUE,
  FIC_IMPORT_QUEUE_OPTIONS,
  MAIL_IMPORT_QUEUE,
  MAIL_IMPORT_QUEUE_OPTIONS,
} from '@iconweave/contracts';
import { sql } from '@iconweave/database';
import { fromDrizzle, PgBoss } from 'pg-boss';
import type { Transaction } from '../common/persistence.js';
import { DATABASE_URL } from '../database/database.service.js';

/** Code in cui l'API accoda, con le loro opzioni (le stesse che usa il worker). */
const QUEUES = {
  [FIC_IMPORT_QUEUE]: FIC_IMPORT_QUEUE_OPTIONS,
  [MAIL_IMPORT_QUEUE]: MAIL_IMPORT_QUEUE_OPTIONS,
  [CALENDAR_SYNC_QUEUE]: CALENDAR_SYNC_QUEUE_OPTIONS,
  [APPROVAL_EXECUTION_QUEUE]: APPROVAL_QUEUE_OPTIONS,
} as const;
export type QueueName = Exclude<keyof typeof QUEUES, typeof APPROVAL_EXECUTION_QUEUE>;

/**
 * Coda dei lavori (pg-boss) vista dall'API: solo accodare, mai eseguire. Si avvia alla prima richiesta, senza
 * manutenzione né pianificazione (le fa il worker). L'API non chiama mai il servizio esterno.
 */
@Injectable()
export class QueueService implements OnApplicationShutdown {
  private readonly logger = new Logger('Coda');
  private boss: Promise<PgBoss> | null = null;

  constructor(@Inject(DATABASE_URL) private readonly databaseUrl: string) {}

  private start(): Promise<PgBoss> {
    this.boss ??= (async () => {
      const boss = new PgBoss({ connectionString: this.databaseUrl, supervise: false, schedule: false, migrate: true });
      // Solo il tipo dell'errore: il testo potrebbe contenere l'indirizzo del database.
      boss.on('error', (error: unknown) => this.logger.error(`Errore ${error instanceof Error ? error.name : 'sconosciuto'}`));
      await boss.start();
      for (const [name, options] of Object.entries(QUEUES)) {
        if (!(await boss.getQueue(name))) await boss.createQueue(name, { ...options });
      }
      return boss;
    })().catch((error: unknown) => {
      this.boss = null;
      throw error;
    });
    return this.boss;
  }

  /** Avvia la coda (una volta sola), prima di aprire la transazione che accoda. */
  async ready(queue: QueueName = FIC_IMPORT_QUEUE): Promise<(tx: Transaction, job: { organizationId: string; runId: string }) => Promise<void>> {
    const boss = await this.start();
    // Accoda nella transazione che scrive la riga del registro: o entrambe o nessuna.
    return async (tx, job) => {
      await boss.send(queue, job, { db: fromDrizzle(tx, sql) });
    };
  }

  /**
   * Accodamento del lavoro che fa ripartire un'azione approvata, nella transazione della decisione: o la decisione e
   * il lavoro, o nessuno dei due.
   */
  async readyApprovals(): Promise<(tx: Transaction, job: { organizationId: string; approvalId: string }) => Promise<void>> {
    const boss = await this.start();
    return async (tx, job) => {
      await boss.send(APPROVAL_EXECUTION_QUEUE, job, { db: fromDrizzle(tx, sql) });
    };
  }

  async onApplicationShutdown(): Promise<void> {
    const boss = await this.boss?.catch(() => null);
    await boss?.stop({ graceful: true, timeout: 10_000 });
    this.boss = null;
  }
}
