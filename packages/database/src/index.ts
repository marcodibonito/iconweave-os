import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './generated/schema.ts';
import * as relations from './generated/relations.ts';

export { schema, relations };

/** Apre una connessione al database con lo schema tipizzato. Chi la apre la chiude con `close()`. */
export function createDatabase(url: string) {
  const client = postgres(url);
  return {
    db: drizzle(client, { schema: { ...schema, ...relations } }),
    close: () => client.end(),
  };
}

export type Database = ReturnType<typeof createDatabase>['db'];
