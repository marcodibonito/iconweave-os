import { randomBytes, randomUUID } from 'node:crypto';
import { NOTIFICATION_KIND_VALUES } from '@iconweave/contracts';
import { CONNECTION_KEYS, type ConnectionKey, NOTIFICATION_KINDS } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database, readConnectionHealth, readConnectionNotices } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Collegamenti da rinnovare (puntata 97, migrazione 0079) su PostgreSQL reale: la serie letta da esecuzioni e registro, una
// sola per la posta, l'altra azienda che non conta, chiusure a mano e sincronizzazioni senza chiamate, e i vincoli degli
// avvisi. Le righe nascono già finite, con gli istanti scelti dalla prova: per questo i trigger di quelle tabelle sono spenti
// in questo database usa e getta (le transizioni hanno le loro prove); CHECK, chiavi esterne e guardiani degli avvisi no.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
interface Owner { org: string; user: string; cfo: string }
const at = (day: number, hour = 6) => new Date(Date.UTC(2026, 10, day, hour)).toISOString();
const LONG_AGO = '2020-01-01T00:00:00.000Z';

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
  for (const table of ['import_runs', 'mail_runs', 'calendar_sync_runs', 'external_action_ledger', 'notification_messages']) await sql`alter table ${sql(table)} disable trigger user`;
});
afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

let sequence = 0;
async function owner(): Promise<Owner> {
  const n = ++sequence;
  const seeded = await seedOwner(db, { organizationName: `Collegamenti ${n}`, email: `coll-${n}@example.test`, fullName: `C${n}` });
  const [agent] = await sql`select id from agents where organization_id = ${seeded.organizationId} and key = 'cfo'`;
  return { org: seeded.organizationId, user: seeded.userId, cfo: agent?.id as string };
}

type RunTable = 'import_runs' | 'mail_runs' | 'calendar_sync_runs';
/** Esecuzione già finita: `code` null ⇒ riuscita. */
async function run(o: Owner, table: RunTable, finishedAt: string, code: string | null, fields: Record<string, unknown> = {}): Promise<string> {
  const kind = table === 'import_runs' ? { source: 'fatture_in_cloud', window_from: '2026-01-01' } : table === 'mail_runs' ? { purpose: 'leads', window_from: LONG_AGO, window_to: finishedAt, scan_before: finishedAt } : { deadlines_examined: code === null ? 3 : 0 };
  const [row] = await sql`insert into ${sql(table)} ${sql({
    organization_id: o.org, trigger: 'schedule', status: code === null ? 'completed' : 'failed', outcome_code: code, message: code === null ? null : 'Prova',
    requested_at: finishedAt, started_at: finishedAt, finished_at: finishedAt, ...kind, ...fields,
  } as never)} returning id`;
  return row?.id as string;
}

/** Riga del registro già chiusa (livello L1: il consenso ha le sue prove). */
async function action(o: Owner, operation: string, when: string, lastError: string | null, fields: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql`insert into external_action_ledger ${sql({
    organization_id: o.org, logical_action_id: `prova:${randomUUID()}`, idempotency_key: randomBytes(32).toString('hex'), operation_type: operation, provider: 'finto',
    agent_id: o.cfo, payload: sql.json({}), payload_hash: randomBytes(32).toString('hex'), risk_level: 'L1', policy_version: 1,
    status: lastError === null ? 'COMPLETED' : 'FAILED', last_error: lastError, remote_operation_id: lastError === null ? 'remoto' : null,
    result: lastError === null ? sql.json({ ok: true }) : null, attempt_count: 1, created_at: when, claimed_at: when, updated_at: when, ...fields,
  } as never)} returning id`;
  return row?.id as string;
}

const healthOf = async (o: Owner, connection: ConnectionKey) => (await readConnectionHealth(db, o.org)).find((row) => row.connection === connection)?.health;

describe('lettura dello stato', () => {
  it('nessuna esecuzione ⇒ tutti non noti, nell’ordine fisso', async () => {
    const rows = await readConnectionHealth(db, (await owner()).org);
    expect(rows.map((row) => row.connection)).toEqual([...CONNECTION_KEYS]);
    expect(rows.every((row) => row.health.state === 'unknown')).toBe(true);
  });

  it('il guasto vero: dieci rifiuti del calendario dopo l’ultima riuscita ⇒ una serie; l’altra azienda non conta', async () => {
    const [a, b] = [await owner(), await owner()];
    await run(a, 'calendar_sync_runs', at(18), null);
    await run(a, 'calendar_sync_runs', at(19), null);
    const first = await run(a, 'calendar_sync_runs', at(20), 'UNAUTHORIZED');
    await run(a, 'calendar_sync_runs', at(20, 9), 'NETWORK');
    for (let i = 1; i < 10; i++) await run(a, 'calendar_sync_runs', at(20 + i), 'UNAUTHORIZED');
    await run(b, 'calendar_sync_runs', at(30), null);
    expect(await healthOf(a, 'calendar')).toEqual({
      state: 'to_renew',
      refusals: { firstId: first, since: new Date(at(20)), lastAt: new Date(at(29)), lastCode: 'UNAUTHORIZED', attempts: 10 },
      lastWorkedAt: new Date(at(19)),
    });
    expect(await healthOf(b, 'calendar')).toMatchObject({ state: 'working', restored: null });
  });

  it('una sincronizzazione senza scadenze non prova nulla: non chiude la serie', async () => {
    const o = await owner();
    await run(o, 'calendar_sync_runs', at(20), 'CALENDAR_NOT_FOUND');
    await run(o, 'calendar_sync_runs', at(21), null, { deadlines_examined: 0 });
    expect(await healthOf(o, 'calendar')).toMatchObject({ state: 'to_renew', refusals: { attempts: 1, lastCode: 'CALENDAR_NOT_FOUND' } });
  });

  it('posta: lead e F24 sono una serie sola; ritorno con una lettura qualunque, poi rottura nuova', async () => {
    const o = await owner();
    const first = await run(o, 'mail_runs', at(20), 'UNAUTHORIZED');
    await run(o, 'mail_runs', at(20, 7), 'MAILBOX_MISMATCH', { purpose: 'f24' });
    expect(await healthOf(o, 'mail')).toMatchObject({ state: 'to_renew', refusals: { firstId: first, attempts: 2, lastCode: 'MAILBOX_MISMATCH' }, lastWorkedAt: null });
    await run(o, 'mail_runs', at(21), null, { purpose: 'f24' });
    await run(o, 'mail_runs', at(22), null);
    expect(await healthOf(o, 'mail')).toMatchObject({
      state: 'working', lastWorkedAt: new Date(at(22)), restored: { at: new Date(at(21)), refusals: { firstId: first, attempts: 2 } },
    });
    const second = await run(o, 'mail_runs', at(23), 'FORBIDDEN');
    expect(await healthOf(o, 'mail')).toMatchObject({ state: 'to_renew', refusals: { firstId: second, attempts: 1 }, lastWorkedAt: new Date(at(22)) });
  });

  it('registro: conta il codice in testa all’errore; altri errori e chiusure a mano non dicono nulla', async () => {
    const o = await owner();
    await action(o, 'mail.message.send', at(18), null);
    const first = await action(o, 'mail.message.send', at(20), 'UNAUTHORIZED: Google ha rifiutato il token');
    await action(o, 'mail.message.send', at(21), 'REQUEST_REJECTED: UNAUTHORIZED: non in testa');
    await action(o, 'mail.message.send', at(22), 'Mancata esecuzione verificata presso il fornitore');
    expect(await healthOf(o, 'mail_send')).toMatchObject({ state: 'to_renew', refusals: { firstId: first, attempts: 1 }, lastWorkedAt: new Date(at(18)) });
    // la lettura della posta è un altro token
    expect(await healthOf(o, 'mail')).toEqual({ state: 'unknown' });

    // scrittura su Fatture in Cloud: i due versi insieme; il 403 dipende dal documento
    await action(o, 'fic.issued_invoice.payment.update', at(20), 'FORBIDDEN: manca il permesso');
    expect(await healthOf(o, 'fic_write')).toEqual({ state: 'unknown' });
    const refused = await action(o, 'fic.issued_invoice.payment.update', at(21), 'UNAUTHORIZED: token');
    expect(await healthOf(o, 'fic_write')).toMatchObject({ state: 'to_renew', refusals: { firstId: refused } });
    await action(o, 'fic.received_invoice.payment.update', at(22), null);
    expect(await healthOf(o, 'fic_write')).toMatchObject({ state: 'working', restored: { refusals: { firstId: refused } } });
    // un'altra operazione non conta
    await action(o, 'calendar.event.create', at(25), 'UNAUTHORIZED: altro');
    expect(await healthOf(o, 'calendar')).toEqual({ state: 'unknown' });
  });

  it('una riuscita dichiarata a mano dal proprietario non prova le credenziali', async () => {
    const o = await owner();
    await action(o, 'mail.message.send', at(20), 'UNAUTHORIZED: token');
    await action(o, 'mail.message.send', at(21), null, {
      reconciled_by: o.user, result: null, remote_operation_id: 'riferimento',
      reconciliation_evidence: sql.json({
        manual: true, outcome: 'occurred', checked: 'visto', remoteReference: 'riferimento', decidedBy: o.user, decidedAt: at(22), previousVerification: 'inconclusive',
      }),
    });
    expect(await healthOf(o, 'mail_send')).toMatchObject({ state: 'to_renew', refusals: { attempts: 1 } });
  });
});

describe('fatti degli avvisi', () => {
  /** Avviso inviato, con il suo messaggio (le transizioni vere le prova il worker). */
  async function markSent(o: Owner, noticeId: string): Promise<void> {
    const message = randomUUID();
    const ledger = await action(o, 'telegram.notification.send', at(21), null);
    await sql`insert into notification_messages (id, organization_id, logical_action_id, status, ledger_id, created_at, finished_at)
      values (${message}, ${o.org}, ${`notification:${message}`}, 'sent', ${ledger}, ${at(21)}, ${at(21)})`;
    await sql`alter table notifications disable trigger user`;
    await sql`update notifications set status = 'sent', finished_at = ${at(21, 7)}, message_id = ${message} where id = ${noticeId}`;
    await sql`alter table notifications enable trigger user`;
  }
  const key = (kind: 'refused' | 'restored', connection: string, id: string) => `connection-${kind}:${connection}:${id}`;
  const notice = (o: Owner, kind: 'refused' | 'restored', connection: string, subject: string, fields: Record<string, unknown> = {}) =>
    sql`insert into notifications ${sql({
      organization_id: o.org, kind: `connection_${kind}`, key: key(kind, connection, subject), subject_id: subject, status: 'pending', matured_at: at(21), due_at: at(21), ...fields,
    } as never)} returning id`;

  it('il ritorno avvisa solo se il rifiuto era stato inviato e il ritorno è recente', async () => {
    const o = await owner();
    const first = await run(o, 'import_runs', at(20), 'UNAUTHORIZED');
    expect(await readConnectionNotices(db, { organizationId: o.org, cutoff: at(29) })).toEqual({ refused: [{ connection: 'fatture_in_cloud', firstRefusedId: first }], restored: [] });
    const [row] = await notice(o, 'refused', 'fatture_in_cloud', first);
    await run(o, 'import_runs', at(22), null);
    const restored = async (cutoff: string) => (await readConnectionNotices(db, { organizationId: o.org, cutoff })).restored;
    expect(await restored(LONG_AGO)).toEqual([{ connection: 'fatture_in_cloud', firstRefusedId: first, notify: false }]);
    await markSent(o, row?.id as string);
    expect(await restored(LONG_AGO)).toMatchObject([{ notify: true }]);
    expect(await restored(at(23))).toMatchObject([{ notify: false }]);
  });

  it('guardiano: solo un tentativo non riuscito di quel collegamento e di questa azienda', async () => {
    const [a, b] = [await owner(), await owner()];
    const calendar = await run(a, 'calendar_sync_runs', at(20), 'UNAUTHORIZED');
    const done = await run(a, 'mail_runs', at(20), null);
    const sent = await action(a, 'mail.message.send', at(20), 'UNAUTHORIZED: token');
    await expect(notice(b, 'refused', 'calendar', calendar)).rejects.toThrow(/notifications_connection_guard/);
    await expect(notice(a, 'refused', 'mail', calendar)).rejects.toThrow(/notifications_connection_guard/);
    await expect(notice(a, 'refused', 'mail', done)).rejects.toThrow(/notifications_connection_guard/);
    await expect(notice(a, 'refused', 'fic_write', sent)).rejects.toThrow(/notifications_connection_guard/);
    await expect(notice(a, 'refused', 'altro', calendar)).rejects.toThrow(/notifications_connection_guard|notifications_key_ck/);
    await expect(notice(a, 'refused', 'calendar', calendar, { key: key('restored', 'calendar', calendar) })).rejects.toThrow(/notifications_key_ck/);
    await notice(a, 'refused', 'calendar', calendar);
    await notice(a, 'restored', 'calendar', calendar);
    await notice(a, 'refused', 'mail_send', sent);
    await expect(notice(a, 'refused', 'calendar', calendar)).rejects.toThrow(/unique|duplicate/);
  });

  it('riepilogo: il numero dei collegamenti solo nel riepilogo, mai negativo, immutabile', async () => {
    const o = await owner();
    const digest = (fields: Record<string, unknown>, day = '2026-11-20') =>
      sql`insert into notifications ${sql({
        organization_id: o.org, kind: 'digest', key: `digest:${day}`, subject_id: null, status: 'pending', matured_at: at(20), due_at: at(20),
        digest_due_today: 0, digest_overdue: 0, digest_approvals: 0, digest_uncertain: 0, ...fields,
      } as never)} returning id`;
    await expect(digest({ digest_connections: -1 })).rejects.toThrow(/notifications_digest_connections_ck/);
    const [row] = await digest({ digest_connections: 2 });
    await expect(sql`update notifications set digest_connections = 3 where id = ${row?.id as string}`).rejects.toThrow(/non cambiano/);
    await digest({}, '2026-11-21');
    const refused = await run(o, 'calendar_sync_runs', at(20), 'UNAUTHORIZED');
    await expect(notice(o, 'refused', 'calendar', refused, { digest_connections: 1 })).rejects.toThrow(/notifications_digest_connections_ck/);
  });

  it('tipi degli avvisi e collegamenti: codice e CHECK coincidono', async () => {
    const quoted = async (name: string, pattern: string) =>
      (await sql`select (regexp_matches(pg_get_constraintdef(oid), ${pattern}, 'g'))[1] as code from pg_constraint where conname = ${name}`).map((r) => r.code as string).sort();
    expect([...NOTIFICATION_KIND_VALUES]).toEqual([...NOTIFICATION_KINDS]);
    expect(await quoted('notifications_kind_ck', `'([a-z_0-9]+)'::text`)).toEqual([...NOTIFICATION_KINDS].sort());
    const [alternatives] = await quoted('notifications_key_ck', `'\\(([a-z_|]+)\\):'`);
    expect(alternatives?.split('|')).toEqual([...CONNECTION_KEYS]);
  });
});
