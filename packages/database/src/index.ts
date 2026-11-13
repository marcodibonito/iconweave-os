import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './generated/schema.js';
import * as relations from './generated/relations.js';

export { schema, relations };
// Operatori di Drizzle riesportati: API e worker usano la stessa versione del pacchetto database.
export { and, asc, count, desc, eq, gt, gte, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
export { seedOwner, type OwnerSeed, type OwnerSeedResult } from './seed.js';

/** Apre una connessione al database con lo schema tipizzato. Chi la apre la chiude con `close()`. */
export function createDatabase(url: string, options: { max?: number } = {}) {
  const client = postgres(url, { max: options.max ?? 10, onnotice: () => undefined });
  return {
    db: drizzle(client, { schema: { ...schema, ...relations } }),
    close: () => client.end(),
  };
}

export type Database = ReturnType<typeof createDatabase>['db'];
