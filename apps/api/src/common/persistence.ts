import { type AnyPgColumn, type Database, ilike, or, type SQL } from '@iconweave/database';

/** Transazione di Drizzle sul database dell'API. */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Ciò che serve per leggere e scrivere: la connessione o una transazione aperta. */
export type Executor = Pick<Transaction, 'select' | 'insert' | 'update' | 'execute'>;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Un identificativo malformato non arriva al database: per l'API è un record che non esiste. */
export const isUuid = (value: string): boolean => UUID_PATTERN.test(value);

/** Istante di PostgreSQL (`timestamptz` letto come testo) in ISO 8601 UTC. */
export const iso = (value: string): string => new Date(value).toISOString();
export const isoOrNull = (value: string | null): string | null => (value === null ? null : iso(value));

/** Ricerca testuale semplice: contiene il testo, senza distinguere maiuscole; `%` e `_` valgono come testo. */
export function textSearch(q: string | undefined, columns: AnyPgColumn[]): SQL | undefined {
  if (!q) return undefined;
  const pattern = `%${q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
  return or(...columns.map((column) => ilike(column, pattern)));
}
