import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

/** Cartella delle migrazioni SQL, fonte autorevole dello schema. */
export const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));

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
): Promise<TestDatabase> {
  const name = `iconweave_test_${randomBytes(6).toString('hex')}`;
  const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  await admin.unsafe(`create database ${name}`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const client = postgres(url.toString(), { max: 1, onnotice: () => undefined });
  try {
    await migrate(drizzle(client), { migrationsFolder });
  } finally {
    await client.end();
  }
  return {
    url: url.toString(),
    drop: async () => {
      await admin.unsafe(`drop database if exists ${name} with (force)`);
      await admin.end();
    },
  };
}
