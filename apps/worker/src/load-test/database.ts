import { randomBytes } from 'node:crypto';
import { isLoadTestDatabaseName, LOAD_TEST_SERVICE_DATABASE } from '@iconweave/core';
import { createTestDatabase } from '@iconweave/database/testing';

// Database della prova sotto carico: solo un database usa e getta `iw_load_<16 hex>`, creato dal database di servizio
// (`postgres`) indicato da LOAD_TEST_DATABASE_URL, migrato, e cancellato sempre alla fine. Mai il `.env`, mai il
// database di sviluppo, mai un nome diverso dai suoi.

/** Variabile d'ambiente letta dalla prova: l'unica. */
export const LOAD_TEST_DATABASE_ENV = 'LOAD_TEST_DATABASE_URL';

export type LoadTestUrlCheck =
  | { ok: true; url: string; masked: string }
  | { ok: false; message: string };

/** Indirizzo con la password sostituita da `***` (anche quando manca il nome utente). Mai l'originale nei messaggi. */
export function maskDatabaseUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.password !== '') url.password = '***';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return 'indirizzo non leggibile';
  }
}

/**
 * Controlla l'indirizzo: `postgres:` o `postgresql:`, con un host, e il database nell'indirizzo deve essere quello di
 * servizio (`postgres`). Un indirizzo verso un altro database (per esempio quello vero dell'azienda) è rifiutato: la
 * prova non ci scrive mai.
 */
export function checkLoadTestUrl(raw: string | undefined): LoadTestUrlCheck {
  if (raw === undefined || raw.trim() === '') {
    return {
      ok: false,
      message: `Manca ${LOAD_TEST_DATABASE_ENV}: indica un server PostgreSQL con il permesso di creare database, con il database di servizio «${LOAD_TEST_SERVICE_DATABASE}» nell'indirizzo.`,
    };
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, message: `${LOAD_TEST_DATABASE_ENV} non è un indirizzo leggibile.` };
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    return { ok: false, message: `${LOAD_TEST_DATABASE_ENV} deve iniziare con postgres:// o postgresql://.` };
  }
  if (url.hostname === '') return { ok: false, message: `${LOAD_TEST_DATABASE_ENV} non indica il server.` };
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (database !== LOAD_TEST_SERVICE_DATABASE) {
    return {
      ok: false,
      message: `Rifiutato: l'indirizzo punta al database «${database || '(nessuno)'}», non a quello di servizio «${LOAD_TEST_SERVICE_DATABASE}». La prova crea da lì un database usa e getta e non scrive mai su un database esistente.`,
    };
  }
  return { ok: true, url: url.toString(), masked: maskDatabaseUrl(url.toString()) };
}

export interface LoadTestDatabase {
  name: string;
  url: string;
  /** Cancella il database usa e getta (solo un nome `iw_load_<16 hex>`). Ripetibile. */
  drop(): Promise<boolean>;
}

/** Nome nuovo e casuale del database della prova. */
export function newLoadTestDatabaseName(): string {
  return `iw_load_${randomBytes(8).toString('hex')}`;
}

/** Crea `iw_load_<16 hex>` dal database di servizio e applica tutte le migrazioni (la stessa funzione delle prove). */
export async function createLoadTestDatabase(serviceUrl: string, name = newLoadTestDatabaseName()): Promise<LoadTestDatabase> {
  if (!isLoadTestDatabaseName(name)) throw new Error('Nome del database della prova non ammesso');
  const created = await createTestDatabase(serviceUrl, { name });
  let dropped = false;
  return {
    name,
    url: created.url,
    drop: async () => {
      if (dropped) return true;
      // Doppia guardia: il nome è uno dei nostri, sempre.
      if (!isLoadTestDatabaseName(name)) return false;
      await created.drop();
      dropped = true;
      return true;
    },
  };
}
