import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { createDatabase, type Database } from '@iconweave/database';

export const DATABASE_URL = Symbol('DATABASE_URL');

/** Connessione al database dell'API: si apre all'avvio e si chiude all'arresto. */
@Injectable()
export class DatabaseService implements OnApplicationShutdown {
  readonly db: Database;
  private readonly close: () => Promise<void>;

  constructor(@Inject(DATABASE_URL) url: string) {
    const connection = createDatabase(url);
    this.db = connection.db;
    this.close = connection.close;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.close();
  }
}
