import { describe, expect, it } from 'vitest';
import {
  applicationStack,
  DRIVER_CODES,
  databaseUnavailableCode,
  describeDatabaseFailure,
  NETWORK_CODES,
  requestLabel,
  summarizeDatabaseFailure,
  UNAVAILABLE_SQLSTATES,
} from '../src/database-failure.js';

// Difetto del 15/11/2026: con PostgreSQL spento il registro dell'API conteneva l'intero DrizzleQueryError, con la
// query e i parametri (un indirizzo email). Qui la regola pura: che cosa è «database non raggiungibile» e che cosa di
// un errore del database si può scrivere. Indirizzi e valori di fantasia.

const EMAIL = 'proprietario.finto@example.test';

/** Come lo costruisce Drizzle 0.45: messaggio con query e parametri, proprietà `query` e `params` enumerabili. */
class DrizzleQueryError extends Error {
  constructor(
    readonly query: string,
    readonly params: unknown[],
    cause?: unknown,
  ) {
    super(`Failed query: ${query}\nparams: ${params.join(',')}`, { cause });
  }
}

const withCode = (code: string, message = 'errore') => Object.assign(new Error(message), { code });
const pgError = (code: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error('errore di PostgreSQL'), { code, severity: 'ERROR', ...extra });
const login = (cause: unknown) =>
  new DrizzleQueryError('select "id", "organization_id" from "users" where lower("users"."email") = $1 limit $2', [EMAIL, 1], cause);

describe('database non raggiungibile: riconoscimento', () => {
  it.each([...NETWORK_CODES, ...DRIVER_CODES, ...UNAVAILABLE_SQLSTATES])('codice %s ⇒ riconosciuto', (code) => {
    expect(databaseUnavailableCode(withCode(code))).toBe(code);
    expect(databaseUnavailableCode(login(withCode(code)))).toBe(code);
  });

  it.each(['08000', '08001', '08003', '08004', '08006', '08007', '08P01'])('classe 08 (%s) ⇒ riconosciuto', (code) => {
    expect(databaseUnavailableCode(login(pgError(code)))).toBe(code);
  });

  it('il caso osservato: DrizzleQueryError ← AggregateError [ECONNREFUSED] con i due indirizzi', () => {
    const v6 = Object.assign(new Error('connect ECONNREFUSED ::1:5432'), { code: 'ECONNREFUSED', address: '::1', port: 5432 });
    const v4 = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED', address: '127.0.0.1' });
    const aggregate = Object.assign(new AggregateError([v6, v4], ''), { code: 'ECONNREFUSED' });
    expect(databaseUnavailableCode(login(aggregate))).toBe('ECONNREFUSED');
    // anche senza il codice sull'AggregateError: si guarda dentro `errors`
    expect(databaseUnavailableCode(login(new AggregateError([v6, v4], '')))).toBe('ECONNREFUSED');
  });

  it('cause a più livelli e chiusura del driver che porta la causa del server', () => {
    const closed = Object.assign(withCode('CONNECTION_CLOSED'), { cause: pgError('57P01') });
    expect(databaseUnavailableCode(new Error('esterno', { cause: new Error('medio', { cause: login(closed) }) }))).toBe(
      'CONNECTION_CLOSED',
    );
    expect(databaseUnavailableCode(new Error('a', { cause: new Error('b', { cause: new Error('c', { cause: withCode('ETIMEDOUT') }) }) }))).toBe(
      'ETIMEDOUT',
    );
  });

  it.each([
    ['violazione di unicità', login(pgError('23505', { constraint_name: 'clients_vat_uq' }))],
    ['violazione di vincolo', pgError('23514')],
    ['errore di sintassi', login(pgError('42601'))],
    ['tabella inesistente', login(pgError('42P01'))],
    ['istruzione annullata', pgError('57014')],
    ['errore qualunque', new Error('qualcosa non va')],
    ['TypeError', new TypeError('x is not a function')],
    ['valore non oggetto', 'stringa'],
    ['null', null],
    ['codice simile ma non elencato', withCode('ECONNABORTED_X')],
  ])('%s ⇒ non è «database non raggiungibile»', (_name, error) => {
    expect(databaseUnavailableCode(error)).toBeNull();
  });

  it('una catena con un ciclo non blocca il riconoscimento', () => {
    const a = new Error('a') as Error & { cause?: unknown };
    const b = new Error('b', { cause: a });
    a.cause = b;
    expect(databaseUnavailableCode(a)).toBeNull();
  });
});

describe('errore inatteso del database: che cosa va nel registro', () => {
  it('SQLSTATE, tabella, query con i segnaposto e numero dei parametri; mai i valori', () => {
    const error = login(pgError('42P01', { table_name: 'users', routine: 'parserOpenTable', detail: `Key (email)=(${EMAIL})` }));
    const summary = summarizeDatabaseFailure(error);
    expect(summary).toMatchObject({ sqlstate: '42P01', table: 'users', routine: 'parserOpenTable', paramCount: 2, queryOmitted: false });
    const line = describeDatabaseFailure(summary!, 'POST /api/v1/auth/login');
    expect(line).toContain('SQLSTATE 42P01');
    expect(line).toContain('$1');
    expect(line).toContain('2 parametri (valori non registrati)');
    expect(line).toContain('POST /api/v1/auth/login');
    expect(line).not.toContain(EMAIL);
    expect(line).not.toContain('params');
  });

  it('vincolo e colonna quando ci sono', () => {
    const summary = summarizeDatabaseFailure(pgError('23502', { constraint_name: 'x_ck', column_name: 'due_on', table_name: 'tax_payments' }));
    expect(describeDatabaseFailure(summary!, 'GET /x')).toMatch(/vincolo x_ck · tabella tax_payments · colonna due_on/);
  });

  it('un valore che compare nel testo della query (sql.raw) ⇒ la query non si scrive', () => {
    const raw = new DrizzleQueryError(`select * from users where email = '${EMAIL}' and id = $1`, [EMAIL], pgError('42601'));
    const summary = summarizeDatabaseFailure(raw)!;
    expect(summary.query).toBeNull();
    expect(summary.queryOmitted).toBe(true);
    const line = describeDatabaseFailure(summary, 'GET /x');
    expect(line).not.toContain(EMAIL);
    expect(line).toContain('query non registrata');
  });

  it('errori che non vengono dal database ⇒ nessun riassunto (strada di sempre)', () => {
    expect(summarizeDatabaseFailure(new Error('altro'))).toBeNull();
    expect(summarizeDatabaseFailure(withCode('ERR_SOMETHING'))).toBeNull();
  });

  it('la traccia: solo le righe «at» dell\'applicazione, mai la prima riga col messaggio', () => {
    const error = login(pgError('42P01'));
    error.stack = [
      `Error: Failed query: select … params: ${EMAIL},1`,
      '    at PgPreparedQuery.queryWithCache (/repo/node_modules/drizzle-orm/pg-core/session.js:41:15)',
      '    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)',
      '    at async AuthService.login (/repo/apps/api/dist/auth/auth.service.js:80:20)',
    ].join('\n');
    const frames = applicationStack(error);
    expect(frames).toEqual(['at async AuthService.login (/repo/apps/api/dist/auth/auth.service.js:80:20)']);
    expect(frames.join('\n')).not.toContain(EMAIL);
  });

  it('metodo e percorso senza la stringa di ricerca', () => {
    expect(requestLabel({ method: 'GET', originalUrl: `/api/v1/clients?q=${EMAIL}` })).toBe('GET /api/v1/clients');
    expect(requestLabel(undefined)).toBe('? ?');
  });
});
