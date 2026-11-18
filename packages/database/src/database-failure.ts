// Riconoscimento e descrizione degli errori del database, in un punto solo (spostata qui dall'API il 18/11/2026: la
// usano API e worker). Logica pura, provata in test/database-failure.test.ts. Regola: nel registro mai i valori dei
// parametri, mai il messaggio di Drizzle (contiene «params: …»), mai l'oggetto d'errore intero (la serializzazione di
// Node stampa ogni proprietà, `params` compreso).

/** Codici di rete del sistema: il database non si raggiunge. */
export const NETWORK_CODES = [
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  'EPIPE',
] as const;

/** Codici del driver `postgres` quando la connessione si chiude, finisce o non si apre in tempo. */
export const DRIVER_CODES = ['CONNECTION_CLOSED', 'CONNECTION_ENDED', 'CONNECTION_DESTROYED', 'CONNECT_TIMEOUT'] as const;

/** SQLSTATE di indisponibilità: arresto o avvio del server, troppe connessioni (oltre alla classe 08, connessione). */
export const UNAVAILABLE_SQLSTATES = ['57P01', '57P02', '57P03', '53300'] as const;

const KNOWN_CODES: ReadonlySet<string> = new Set<string>([...NETWORK_CODES, ...DRIVER_CODES, ...UNAVAILABLE_SQLSTATES]);

/** Classe 08 di SQLSTATE: eccezioni di connessione (08000, 08001, 08003, 08004, 08006, 08007, 08P01). */
const CONNECTION_CLASS = /^08[0-9A-Z]{3}$/;

/** Oltre questa profondità non si scende: una catena di cause più lunga non è un errore del driver. */
const MAX_DEPTH = 8;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** Ogni errore della catena: l'errore stesso, le sue cause e gli errori di un `AggregateError`, senza cicli. */
function* chain(error: unknown): Generator<Record<string, unknown>> {
  const seen = new Set<unknown>();
  const queue: Array<{ value: unknown; depth: number }> = [{ value: error, depth: 0 }];
  while (queue.length > 0) {
    const { value, depth } = queue.shift() as { value: unknown; depth: number };
    if (!isObject(value) || seen.has(value) || depth > MAX_DEPTH) continue;
    seen.add(value);
    yield value;
    if ('cause' in value) queue.push({ value: value.cause, depth: depth + 1 });
    if (Array.isArray(value.errors)) for (const inner of value.errors) queue.push({ value: inner, depth: depth + 1 });
  }
}

/**
 * Il codice della causa se l'errore (anche annidato in `cause`, `AggregateError.errors`, `DrizzleQueryError`) dice che
 * il database non si raggiunge; `null` per ogni altro errore (vincoli, sintassi, errori qualunque).
 */
export function databaseUnavailableCode(error: unknown): string | null {
  for (const item of chain(error)) {
    const code = item.code;
    if (typeof code === 'string' && (KNOWN_CODES.has(code) || CONNECTION_CLASS.test(code))) return code;
  }
  return null;
}

/** Errore di PostgreSQL o di Drizzle nella catena: un errore del database, non un difetto qualunque. */
interface DatabaseFailureParts {
  query: string | null;
  params: readonly unknown[] | null;
  postgres: Record<string, unknown> | null;
}

const SQLSTATE = /^[0-9A-Z]{5}$/;

function findParts(error: unknown): DatabaseFailureParts | null {
  let query: string | null = null;
  let params: readonly unknown[] | null = null;
  let postgres: Record<string, unknown> | null = null;
  for (const item of chain(error)) {
    // DrizzleQueryError: `query` testo e `params` elenco (proprietà proprie e enumerabili).
    if (query === null && typeof item.query === 'string' && Array.isArray(item.params)) {
      query = item.query;
      params = item.params as unknown[];
    }
    if (postgres === null && typeof item.code === 'string' && SQLSTATE.test(item.code)) postgres = item;
  }
  return query === null && postgres === null ? null : { query, params, postgres };
}

/** Ciò che dell'errore va nel registro: solo dati che non contengono valori. */
export interface DatabaseFailureSummary {
  sqlstate: string | null;
  constraint: string | null;
  table: string | null;
  column: string | null;
  routine: string | null;
  /** Testo della query con i segnaposto; `null` se assente o se potrebbe contenere un valore. */
  query: string | null;
  queryOmitted: boolean;
  paramCount: number | null;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

/** Tetto del testo della query nel registro. */
const QUERY_MAX = 2000;

/**
 * Il testo di Drizzle ha i segnaposto ($1, $2) e nessun valore, finché nessuno usa `sql.raw` con un dato. Per difesa,
 * se un parametro di almeno tre caratteri compare tale e quale nel testo, la query non si scrive.
 */
function safeQuery(query: string, params: readonly unknown[] | null): string | null {
  for (const param of params ?? []) {
    const value = typeof param === 'string' ? param : typeof param === 'number' || typeof param === 'bigint' ? String(param) : null;
    if (value !== null && value.length >= 3 && query.includes(value)) return null;
  }
  return query.length > QUERY_MAX ? `${query.slice(0, QUERY_MAX)}…` : query;
}

/** Descrive un errore del database senza valori; `null` se l'errore non viene dal database. */
export function summarizeDatabaseFailure(error: unknown): DatabaseFailureSummary | null {
  const parts = findParts(error);
  if (!parts) return null;
  const pg = parts.postgres;
  const query = parts.query === null ? null : safeQuery(parts.query, parts.params);
  return {
    sqlstate: pg ? text(pg.code) : null,
    constraint: pg ? text(pg.constraint_name) : null,
    table: pg ? text(pg.table_name) : null,
    column: pg ? text(pg.column_name) : null,
    routine: pg ? text(pg.routine) : null,
    query,
    queryOmitted: parts.query !== null && query === null,
    paramCount: parts.params === null ? null : parts.params.length,
  };
}

/**
 * Le righe «at …» della traccia (dell'errore più esterno che ne ha una) che appartengono all'applicazione: niente
 * prima riga (contiene il messaggio, e quello di Drizzle i parametri), niente librerie né interni di Node.
 */
export function applicationStack(error: unknown, maxFrames = 12): string[] {
  for (const item of chain(error)) {
    if (typeof item.stack !== 'string') continue;
    const frames: string[] = [];
    for (const line of item.stack.split('\n')) {
      const frame = line.trim();
      if (!frame.startsWith('at ') || frame.includes('node_modules') || frame.includes('node:')) continue;
      if (!frames.includes(frame)) frames.push(frame);
      if (frames.length >= maxFrames) break;
    }
    return frames;
  }
  return [];
}

/** Riga di registro dell'errore inatteso del database: solo campi senza valori. */
export function describeDatabaseFailure(summary: DatabaseFailureSummary, request: string): string {
  const parts = [`Errore inatteso del database su ${request}`];
  if (summary.sqlstate) parts.push(`SQLSTATE ${summary.sqlstate}`);
  if (summary.constraint) parts.push(`vincolo ${summary.constraint}`);
  if (summary.table) parts.push(`tabella ${summary.table}`);
  if (summary.column) parts.push(`colonna ${summary.column}`);
  if (summary.routine) parts.push(`funzione ${summary.routine}`);
  if (summary.paramCount !== null) parts.push(`${summary.paramCount} parametri (valori non registrati)`);
  if (summary.query) parts.push(`query: ${summary.query}`);
  else if (summary.queryOmitted) parts.push('query non registrata: il testo potrebbe contenere un valore');
  return parts.join(' · ');
}

/** Metodo e percorso della richiesta, senza la stringa di ricerca (può contenere dati). */
export function requestLabel(request: { method?: unknown; originalUrl?: unknown; url?: unknown } | undefined): string {
  const method = typeof request?.method === 'string' ? request.method : '?';
  const raw = typeof request?.originalUrl === 'string' ? request.originalUrl : typeof request?.url === 'string' ? request.url : null;
  const path = raw === null ? '?' : (raw.split('?')[0]?.split('#')[0] ?? '');
  return `${method} ${path.length > 200 ? `${path.slice(0, 200)}…` : path}`;
}

/**
 * Descrizione breve e sicura di un errore qualunque: «SQLSTATE 42P01», «codice ECONNREFUSED» oppure il solo nome della
 * classe d'errore. Mai il messaggio (quello di Drizzle contiene query e parametri), mai l'oggetto.
 */
export function safeErrorLabel(error: unknown): string {
  const unavailable = databaseUnavailableCode(error);
  if (unavailable) return `codice ${unavailable}`;
  const sqlstate = summarizeDatabaseFailure(error)?.sqlstate;
  if (sqlstate) return `SQLSTATE ${sqlstate}`;
  return error instanceof Error ? error.name : 'errore';
}
