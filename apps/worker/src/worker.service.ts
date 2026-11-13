import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { createDatabase, type Database, sql } from '@iconweave/database';

export const WORKER_DATABASE_URL = Symbol('WORKER_DATABASE_URL');

@Injectable()
export class WorkerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Worker');
  private connection?: { db: Database; close: () => Promise<void> };
  private keepAlive?: NodeJS.Timeout;

  constructor(@Inject(WORKER_DATABASE_URL) private readonly databaseUrl: string) {}

  async onApplicationBootstrap(): Promise<void> {
    // Collegamento al database all'avvio: se fallisce, il worker non parte.
    this.connection = createDatabase(this.databaseUrl, { max: 2 });
    try {
      await this.connection.db.execute(sql`select 1`);
    } catch (error) {
      await this.connection.close();
      this.connection = undefined;
      this.logger.error('Database non raggiungibile: worker non avviato');
      throw error;
    }
    // La coda (pg-boss) arriverà più avanti: per ora il worker resta solo in vita.
    this.keepAlive = setInterval(() => undefined, 60_000);
    this.logger.log('Worker avviato: database collegato, nessuna coda ancora');
  }

  async onApplicationShutdown(signal?: string): Promise<void> {
    clearInterval(this.keepAlive);
    await this.connection?.close();
    this.logger.log(`Worker fermato (${signal ?? 'chiusura'}): connessione al database chiusa`);
  }
}
