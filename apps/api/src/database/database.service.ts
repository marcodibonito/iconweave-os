import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { checkMigrationsAtStartup, createDatabase, type Database, sql } from '@iconweave/database';

export const DATABASE_URL = Symbol('DATABASE_URL');

/**
 * Secondi massimi per aprire una connessione: con un server che non risponde (rete persa) l'API risponde 503 prima che
 * l'interfaccia smetta di aspettarla (5 s).
 */
export const API_CONNECT_TIMEOUT_SECONDS = 3;

/**
 * Attesa fra due tentativi di connessione dopo un errore: al più un secondo, così quando il database torna la
 * richiesta successiva (o al più quella di un secondo dopo) trova la connessione, senza riavviare l'API. Il valore
 * predefinito del driver arriva a 20 s, durante i quali ogni query sarebbe respinta subito.
 */
export const apiBackoff = (retries: number): number => Math.min(0.25 * retries, 1);

/** Tempo massimo della lettura leggera di prova (`select 1`). */
export const PING_TIMEOUT_MS = 2000;

/**
 * Connessione al database dell'API: si apre all'avvio e si chiude all'arresto. All'avvio controlla anche che le
 * migrazioni del repository siano applicate (solo lettura, una riga d'avviso se mancano).
 */
@Injectable()
export class DatabaseService implements OnApplicationBootstrap, OnApplicationShutdown {
  readonly db: Database;
  private readonly close: () => Promise<void>;
  private readonly logger = new Logger('Database');
  /** Controllo delle migrazioni dell'avvio, finché è in corso (non si aspetta: l'avvio va avanti come prima). */
  private migrationCheck: Promise<unknown> | null = null;

  constructor(@Inject(DATABASE_URL) url: string) {
    const connection = createDatabase(url, { connectTimeoutSeconds: API_CONNECT_TIMEOUT_SECONDS, backoff: apiBackoff });
    this.db = connection.db;
    this.close = connection.close;
  }

  /** Lettura leggera (`select 1`) con un tempo massimo: risolve se il database risponde, altrimenti rifiuta. */
  async ping(timeoutMs: number = PING_TIMEOUT_MS): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('Tempo massimo della prova scaduto'), { code: 'ETIMEDOUT' })), timeoutMs);
      timer.unref();
    });
    try {
      await Promise.race([this.db.execute(sql`select 1`), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Migrazioni da applicare ⇒ una sola riga d'avviso («Database non aggiornato: …»), mai query, parametri né indirizzo.
   * Non si aspetta e non lancia: con il database non raggiungibile l'API parte come prima e risponde 503.
   */
  onApplicationBootstrap(): void {
    this.migrationCheck = checkMigrationsAtStartup(this.db, (message) => this.logger.warn(message)).finally(() => {
      this.migrationCheck = null;
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.migrationCheck;
    await this.close();
  }
}
