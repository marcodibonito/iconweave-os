import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import {
  AGENT_REPORT_QUEUE,
  AGENT_REPORT_QUEUE_OPTIONS,
  APPROVAL_EXECUTION_QUEUE,
  APPROVAL_QUEUE_OPTIONS,
  BACKUP_RUN_QUEUE,
  BACKUP_RUN_QUEUE_OPTIONS,
  CALENDAR_SYNC_QUEUE,
  CALENDAR_SYNC_QUEUE_OPTIONS,
  FIC_IMPORT_QUEUE,
  FIC_IMPORT_QUEUE_OPTIONS,
  LEDGER_VERIFICATION_QUEUE,
  LEDGER_VERIFICATION_QUEUE_OPTIONS,
  MAIL_IMPORT_QUEUE,
  MAIL_IMPORT_QUEUE_OPTIONS,
  MODEL_COMPARISON_QUEUE,
  MODEL_COMPARISON_QUEUE_OPTIONS,
  NOTIFICATION_TICK_QUEUE,
  NOTIFICATION_TICK_QUEUE_OPTIONS,
  RETENTION_RUN_QUEUE,
  RETENTION_RUN_QUEUE_OPTIONS,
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
  [LEDGER_VERIFICATION_QUEUE]: LEDGER_VERIFICATION_QUEUE_OPTIONS,
  [NOTIFICATION_TICK_QUEUE]: NOTIFICATION_TICK_QUEUE_OPTIONS,
  [AGENT_REPORT_QUEUE]: AGENT_REPORT_QUEUE_OPTIONS,
  [MODEL_COMPARISON_QUEUE]: MODEL_COMPARISON_QUEUE_OPTIONS,
  [BACKUP_RUN_QUEUE]: BACKUP_RUN_QUEUE_OPTIONS,
  [RETENTION_RUN_QUEUE]: RETENTION_RUN_QUEUE_OPTIONS,
} as const;
export type QueueName = Exclude<
  keyof typeof QUEUES,
  | typeof APPROVAL_EXECUTION_QUEUE
  | typeof LEDGER_VERIFICATION_QUEUE
  | typeof NOTIFICATION_TICK_QUEUE
  | typeof AGENT_REPORT_QUEUE
  | typeof MODEL_COMPARISON_QUEUE
  | typeof BACKUP_RUN_QUEUE
  | typeof RETENTION_RUN_QUEUE
>;

/** Stati di pg-boss in cui un lavoro è ancora da fare o in corso. */
const PENDING_STATES: readonly string[] = ['created', 'retry', 'active'];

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

  /**
   * Accodamento di un rapporto degli agenti (`{organizationId, reportId}`), nella transazione che scrive la riga `queued`:
   * o entrambe o nessuna. La coda non ha ritentativi automatici (una seconda consegna sarebbe una seconda chiamata).
   */
  async readyAgentReports(): Promise<(tx: Transaction, job: { organizationId: string; reportId: string }) => Promise<void>> {
    const boss = await this.start();
    return async (tx, job) => {
      await boss.send(AGENT_REPORT_QUEUE, job, { db: fromDrizzle(tx, sql) });
    };
  }

  /**
   * Accodamento del confronto tra modelli (`{organizationId, comparisonId}`), nella transazione che crea il confronto:
   * o entrambi o nessuno. Nessun ritentativo automatico (una seconda consegna sarebbe una seconda chiamata).
   */
  async readyModelComparisons(): Promise<(tx: Transaction, job: { organizationId: string; comparisonId: string }) => Promise<void>> {
    const boss = await this.start();
    return async (tx, job) => {
      await boss.send(MODEL_COMPARISON_QUEUE, job, { db: fromDrizzle(tx, sql) });
    };
  }

  /**
   * Accodamento di una copia o di una prova di ripristino (`{organizationId, runId}`), nella transazione che scrive la
   * riga in coda: o entrambe o nessuna. Nessun ritentativo automatico.
   */
  async readyBackups(): Promise<(tx: Transaction, job: { organizationId: string; runId: string }) => Promise<void>> {
    const boss = await this.start();
    return async (tx, job) => {
      await boss.send(BACKUP_RUN_QUEUE, job, { db: fromDrizzle(tx, sql) });
    };
  }

  /**
   * Accodamento di una pulizia della conservazione (`{runId}`), nella transazione che scrive la riga in coda: o entrambe o
   * nessuna. Nessun ritentativo automatico.
   */
  async readyRetention(): Promise<(tx: Transaction, job: { runId: string }) => Promise<void>> {
    const boss = await this.start();
    return async (tx, job) => {
      await boss.send(RETENTION_RUN_QUEUE, job, { db: fromDrizzle(tx, sql) });
    };
  }

  /**
   * Accodamento della verifica di un'azione incerta, nella transazione dell'audit della richiesta. La coda ammette un
   * solo lavoro in coda o in corso per riga (politica `exclusive`, chiave = riga): false se ce n'è già uno.
   */
  async readyVerifications(): Promise<(tx: Transaction, job: { organizationId: string; ledgerId: string }) => Promise<boolean>> {
    const boss = await this.start();
    return async (tx, job) =>
      (await boss.send(LEDGER_VERIFICATION_QUEUE, job, { db: fromDrizzle(tx, sql), singletonKey: job.ledgerId })) !== null;
  }

  /**
   * Accodamento di un giro del controllo delle notifiche (dopo un avviso di prova), nella transazione dell'avviso. Il
   * lavoro non porta dati: il worker rilegge lo stato. Politica `stately`: se un giro è già in coda non se ne aggiunge
   * un altro (quello in coda vedrà comunque l'avviso).
   */
  async readyNotificationTick(): Promise<(tx: Transaction) => Promise<void>> {
    const boss = await this.start();
    return async (tx) => {
      await boss.send(NOTIFICATION_TICK_QUEUE, {}, { db: fromDrizzle(tx, sql) });
    };
  }

  /**
   * Righe (fra quelle date) con una verifica in coda o in corso, dell'azienda indicata. Una lettura per riga, solo per
   * le righe UNKNOWN che il chiamante passa (di solito poche; fuori da una transazione in parallelo); nessuna, e la coda
   * non si avvia, se non ce ne sono.
   * Con `tx` legge dentro la transazione del chiamante.
   */
  async pendingVerifications(organizationId: string, ledgerIds: readonly string[], tx?: Transaction): Promise<Set<string>> {
    const pending = new Set<string>();
    if (ledgerIds.length === 0) return pending;
    const boss = await this.start();
    const db = tx ? fromDrizzle(tx, sql) : undefined;
    const isPending = async (ledgerId: string) => {
      const jobs = await boss.findJobs<{ organizationId?: string }>(LEDGER_VERIFICATION_QUEUE, { key: ledgerId, ...(db ? { db } : {}) });
      if (jobs.some((job) => PENDING_STATES.includes(job.state) && job.data?.organizationId === organizationId)) pending.add(ledgerId);
    };
    if (db) {
      // Dentro la transazione del chiamante: una lettura dopo l'altra, sulla stessa connessione.
      for (const ledgerId of ledgerIds) await isPending(ledgerId);
    } else {
      // Elenco del registro (fino a 1000 righe con «tutti»): le letture in parallelo, sulle connessioni della coda.
      await Promise.all(ledgerIds.map(isPending));
    }
    return pending;
  }

  async onApplicationShutdown(): Promise<void> {
    const boss = await this.boss?.catch(() => null);
    await boss?.stop({ graceful: true, timeout: 10_000 });
    this.boss = null;
  }
}
