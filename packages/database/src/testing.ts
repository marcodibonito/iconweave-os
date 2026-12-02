import { randomBytes } from 'node:crypto';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { migrationsFolder } from './migrations.js';

/** Cartella delle migrazioni SQL, fonte autorevole dello schema (definita in `migrations.ts`). */
export { migrationsFolder };

export interface TestDatabase {
  /** Indirizzo del database usa e getta, già migrato. */
  url: string;
  /** Elimina il database. Va chiamato alla fine delle prove. */
  drop: () => Promise<void>;
}

/**
 * Crea un database usa e getta con tutte le migrazioni applicate. Mai quello di sviluppo:
 * il nome è casuale e il database si elimina con `drop()`.
 */
export async function createTestDatabase(
  adminUrl = process.env.TEST_DATABASE_URL ??
    process.env.DATABASE_URL ??
    'postgres://iconweave:iconweave@localhost:5432/iconweave',
  options: {
    /**
     * Nome del database (predefinito `iconweave_test_<12 hex>`). Solo lettere minuscole, cifre e trattini bassi: la prova
     * sotto carico passa `iw_load_<16 hex>`.
     */
    name?: string;
  } = {},
): Promise<TestDatabase> {
  const name = options.name ?? `iconweave_test_${randomBytes(6).toString('hex')}`;
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(name)) throw new Error('Nome del database usa e getta non valido');
  const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  try {
    await admin.unsafe(`create database ${name}`);
  } catch (error) {
    await admin.end();
    throw error;
  }
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const client = postgres(url.toString(), { max: 1, onnotice: () => undefined });
  try {
    await migrate(drizzle(client), { migrationsFolder });
  } catch (error) {
    // Migrazioni non applicate: il database appena creato non resta in giro.
    await client.end();
    await admin.unsafe(`drop database if exists ${name} with (force)`).catch(() => undefined);
    await admin.end();
    throw error;
  }
  await client.end();
  return {
    url: url.toString(),
    drop: async () => {
      await admin.unsafe(`drop database if exists ${name} with (force)`);
      await admin.end();
    },
  };
}
