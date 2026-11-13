import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { createDatabase, type Database, sql } from '@iconweave/database';
import { FattureInCloudProvider, ToolGateway } from '@iconweave/integrations';
import { PgBoss } from 'pg-boss';
import { type FicWorkerConfig, readFicConfig } from './fic/config.js';
import { FicImporter } from './fic/importer.js';
import { startFicWorkers } from './fic/queue.js';

export const WORKER_OPTIONS = Symbol('WORKER_OPTIONS');

export interface WorkerOptions {
  databaseUrl: string;
  /** Variabili d'ambiente da cui leggere la configurazione (predefinito `process.env`). */
  env?: NodeJS.ProcessEnv;
  /** Solo per le prove: `fetch` del servizio finto al posto della rete. */
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
}

/**
 * Worker senza server HTTP: coda pg-boss delle importazioni da Fatture in Cloud (e pianificazione giornaliera).
 * Le credenziali di Fatture in Cloud le legge solo lui, e le passa solo al fornitore dentro il Tool Gateway.
 */
@Injectable()
export class WorkerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Worker');
  private connection?: { db: Database; close: () => Promise<void> };
  private boss?: PgBoss;
  private readonly executorId = `worker-${hostname().slice(0, 40)}-${process.pid}-${randomBytes(4).toString('hex')}`;

  constructor(@Inject(WORKER_OPTIONS) private readonly options: WorkerOptions) {}

  async onApplicationBootstrap(): Promise<void> {
    const config: FicWorkerConfig = readFicConfig(this.options.env ?? process.env);
    // Collegamento al database all'avvio: se fallisce, il worker non parte.
    this.connection = createDatabase(this.options.databaseUrl, { max: 4 });
    try {
      await this.connection.db.execute(sql`select 1`);
    } catch (error) {
      await this.connection.close();
      this.connection = undefined;
      this.logger.error('Database non raggiungibile: worker non avviato');
      throw error;
    }
    const { db } = this.connection;
    const provider = new FattureInCloudProvider({
      credentials: config.credentials,
      ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
    });
    const gateway = new ToolGateway({ db, providers: [provider], executorId: this.executorId });
    const importer = new FicImporter({ db, gateway, importFrom: config.importFrom, executorId: this.executorId });

    const boss = new PgBoss({
      connectionString: this.options.databaseUrl,
      schedule: config.schedule !== null,
      supervise: true,
      migrate: true,
    });
    // Solo il tipo dell'errore: il testo potrebbe contenere l'indirizzo del database.
    boss.on('error', (error: unknown) => this.logger.error(`Coda: errore ${error instanceof Error ? error.name : 'sconosciuto'}`));
    await boss.start();
    this.boss = boss;
    await importer.closeAbandoned(null);
    await startFicWorkers({ boss, db, importer, schedule: config.schedule, logger: this.logger });
    this.logger.log(
      `Worker avviato: database e coda collegati; Fatture in Cloud ${provider.configured ? 'configurato' : 'non configurato (FIC_ACCESS_TOKEN o FIC_COMPANY_ID mancanti)'}`,
    );
  }

  async onApplicationShutdown(signal?: string): Promise<void> {
    await this.boss?.stop({ graceful: true, timeout: 30_000 });
    this.boss = undefined;
    await this.connection?.close();
    this.connection = undefined;
    this.logger.log(`Worker fermato (${signal ?? 'chiusura'}): coda e connessione al database chiuse`);
  }
}
