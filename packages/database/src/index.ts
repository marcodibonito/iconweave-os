import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './generated/schema.js';

export { schema };
// Operatori di Drizzle riesportati: API e worker usano la stessa versione del pacchetto database.
export { and, asc, count, countDistinct, desc, eq, gt, gte, ilike, inArray, isNotNull, isNull, lt, lte, max, ne, or, sql, type SQL } from 'drizzle-orm';
export type { AnyPgColumn } from 'drizzle-orm/pg-core';
export * from './calendar-runs.js';
export * from './commissions.js';
export * from './derived-deadlines.js';
export * from './finance-dashboard.js';
export * from './import-runs.js';
export * from './mail-runs.js';
export { seedOwner, SYSTEM_AGENTS, type OwnerSeed, type OwnerSeedResult } from './seed.js';

/** Apre una connessione al database con lo schema tipizzato. Chi la apre la chiude con `close()`. */
export function createDatabase(url: string, options: { max?: number } = {}) {
  const client = postgres(url, { max: options.max ?? 10, onnotice: () => undefined });
  return {
    db: drizzle(client, { schema }),
    close: () => client.end(),
  };
}

export type Database = ReturnType<typeof createDatabase>['db'];
