import { createHash, randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, enqueueCalendarSyncRun } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Calendario delle scadenze nel database (migrazione 0011), su PostgreSQL reale: registro delle sincronizzazioni e
// collegamento scadenza ↔ evento, con i vincoli di coerenza, l'isolamento tra aziende e la sola aggiunta.

let testDb: TestDatabase;
let sql: postgres.Sql;
let connection: ReturnType<typeof createDatabase>;
const A = { org: '', user: '', agent: '' };
const B = { org: '', user: '', agent: '' };

const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');
const EVENT = () => `scad${randomBytes(13).toString('hex').replace(/[w-z]/g, 'a').slice(0, 26)}`;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  connection = createDatabase(testDb.url, { max: 2 });
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(connection.db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    const [agent] = await sql`select id from agents where organization_id = ${target.org} and key = 'cfo'`;
    target.agent = agent?.id as string;
  }
});

afterAll(async () => {
  await sql?.end();
  await connection?.close();
  await testDb?.drop();
});

const deadline = async (org = A.org) => {
  const [row] = await sql`
    insert into deadlines (organization_id, kind, title, due_on) values (${org}, 'manual', 'Prova', '2026-11-20') returning id`;
  return row?.id as string;
};

const run = (fields: Record<string, unknown> = {}) => sql`
  insert into calendar_sync_runs ${sql({ organization_id: A.org, trigger: 'manual', requested_by: A.user, ...fields })} returning *`;

const start = (id: string) =>
  sql`update calendar_sync_runs set status = 'running', started_at = now(), heartbeat_at = now(), executor = 'w' where id = ${id} returning *`;
const finish = (id: string) => sql`update calendar_sync_runs set status = 'completed', finished_at = now() where id = ${id}`;

const link = async (fields: Record<string, unknown> = {}) =>
  sql`insert into calendar_event_links ${sql({ organization_id: A.org, deadline_id: await deadline(), event_id: EVENT(), ...fields })}
    returning *`;

const reserve = async (org = A.org, agent = A.agent) => {
  const [row] = await sql`
    insert into external_action_ledger ${sql({
      organization_id: org,
      logical_action_id: `calendar:create:${randomBytes(4).toString('hex')}:1`,
      idempotency_key: hex(),
      operation_type: 'calendar.event.create',
      provider: 'google-calendar',
      agent_id: agent,
      payload: sql.json({ calendarId: 'calendar:scadenze' }),
      payload_hash: hex(),
      risk_level: 'L1',
      policy_version: 1,
    })} returning id`;
  return row?.id as string;
};

describe('scadenze', () => {
  it('il vecchio riferimento all\'evento non c\'è più; (azienda, id) è unico per le chiavi composte', async () => {
    const columns = await sql`select column_name from information_schema.columns where table_name = 'deadlines'`;
    expect(columns.map((c) => c.column_name)).not.toContain('calendar_event_ref');
    const [constraint] = await sql`select conname from pg_constraint where conname = 'deadlines_organization_id_id_uq'`;
    expect(constraint?.conname).toBe('deadlines_organization_id_id_uq');
  });
});

describe('registro delle sincronizzazioni', () => {
  it('nasce in coda con contatori a zero; origine della richiesta controllata', async () => {
    const [row] = await run();
    expect(row).toMatchObject({ status: 'queued', events_created: 0, writes_deferred: 0, warnings: [] });
    await expect(run({ status: 'running' })).rejects.toThrow(/calendar_sync_runs_insert_guard/);
    await expect(run({ trigger: 'tutto', requested_by: null })).rejects.toMatchObject({ constraint_name: 'calendar_sync_runs_trigger_ck' });
    await expect(run({ requested_by: null })).rejects.toMatchObject({ constraint_name: 'calendar_sync_runs_requested_by_ck' });
    for (const trigger of ['schedule', 'import', 'resume']) {
      await expect(run({ trigger, requested_by: null })).resolves.toHaveLength(1);
      await expect(run({ trigger })).rejects.toMatchObject({ constraint_name: 'calendar_sync_runs_requested_by_ck' });
    }
    await expect(run({ requested_by: B.user })).rejects.toMatchObject({ constraint_name: 'calendar_sync_runs_requested_by_fkey' });
  });

  it('una sola in corso per azienda; l\'altra azienda in parallelo', async () => {
    const [first] = await run();
    const [second] = await run();
    const [other] = await run({ organization_id: B.org, requested_by: B.user });
    await start(first.id);
    await expect(start(second.id)).rejects.toMatchObject({ code: '23505', constraint_name: 'calendar_sync_runs_one_running_uq' });
    await expect(start(other.id)).resolves.toHaveLength(1);
    await finish(first.id);
    await finish(other.id);
    await start(second.id);
    await finish(second.id);
  });

  it('transizioni ammesse; conclusa non cambia; nessuna cancellazione; esito obbligatorio se non completata', async () => {
    const [row] = await run();
    await expect(finish(row.id)).rejects.toThrow(/calendar_sync_runs_transition/);
    await expect(sql`update calendar_sync_runs set trigger = 'schedule', requested_by = null where id = ${row.id}`).rejects.toThrow(
      /calendar_sync_runs_transition/,
    );
    await expect(sql`update calendar_sync_runs set status = 'failed', finished_at = now() where id = ${row.id}`).rejects.toMatchObject({
      constraint_name: 'calendar_sync_runs_outcome_ck',
    });
    await expect(
      sql`update calendar_sync_runs set status = 'failed', finished_at = now(), outcome_code = 'INVENTATO', message = 'x' where id = ${row.id}`,
    ).rejects.toMatchObject({ constraint_name: 'calendar_sync_runs_outcome_code_ck' });
    await start(row.id);
    await expect(sql`update calendar_sync_runs set events_created = -1 where id = ${row.id}`).rejects.toMatchObject({
      constraint_name: 'calendar_sync_runs_counts_ck',
    });
    await expect(sql`update calendar_sync_runs set warnings = '{}'::jsonb where id = ${row.id}`).rejects.toMatchObject({
      constraint_name: 'calendar_sync_runs_warnings_ck',
    });
    await sql`update calendar_sync_runs set status = 'failed', finished_at = now(), outcome_code = 'DENIED', rule_code = 'EMERGENCY_STOP',
      message = 'Arresto di emergenza' where id = ${row.id}`;
    await expect(sql`update calendar_sync_runs set events_created = 1 where id = ${row.id}`).rejects.toThrow(/calendar_sync_runs_transition/);
    await expect(sql`delete from calendar_sync_runs where id = ${row.id}`).rejects.toThrow(/calendar_sync_runs_append_only/);
  });

  it('accodamento: riga e lavoro nella stessa transazione; una attiva ⇒ nessuna nuova; il lavoro fallito annulla la riga', async () => {
    const seeded = await seedOwner(connection.db, { organizationName: 'Accodamento', email: 'acc@example.test', fullName: 'C' });
    const input = {
      organizationId: seeded.organizationId,
      trigger: 'schedule' as const,
      requestedBy: null,
      now: new Date('2026-11-14T07:00:00Z'),
      staleSeconds: 240,
      queuedExpirySeconds: 3600,
    };
    await expect(
      enqueueCalendarSyncRun(connection.db, input, async () => {
        throw new Error('coda non disponibile');
      }),
    ).rejects.toThrow('coda non disponibile');
    expect(await sql`select id from calendar_sync_runs where organization_id = ${seeded.organizationId}`).toHaveLength(0);
    const jobs: string[] = [];
    const first = await enqueueCalendarSyncRun(connection.db, input, async (_tx, job) => void jobs.push(job.runId));
    const again = await enqueueCalendarSyncRun(connection.db, input, async (_tx, job) => void jobs.push(job.runId));
    expect(first.alreadyActive).toBe(false);
    expect(again).toMatchObject({ alreadyActive: true, run: { id: first.run.id } });
    expect(jobs).toEqual([first.run.id]);
    // accodata da troppo: non è più attiva
    const later = await enqueueCalendarSyncRun(connection.db, { ...input, now: new Date('2026-11-14T09:00:00Z') }, async () => undefined);
    expect(later.alreadyActive).toBe(false);
  });
});

describe('collegamento scadenza ↔ evento', () => {
  it('nasce da scrivere; uno per scadenza e uno per evento nella stessa azienda', async () => {
    const [row] = await link();
    expect(row).toMatchObject({ status: 'pending', event_state: null, action_seq: 0, pending_action_id: null });
    await expect(sql`insert into calendar_event_links (organization_id, deadline_id, event_id) values (${A.org}, ${row.deadline_id}, ${EVENT()})`)
      .rejects.toMatchObject({ constraint_name: 'calendar_event_links_deadline_uq' });
    await expect(link({ event_id: row.event_id })).rejects.toMatchObject({ constraint_name: 'calendar_event_links_event_uq' });
  });

  it('isolamento: scadenza, azione del registro ed esecuzione della stessa azienda', async () => {
    const otherDeadline = await deadline(B.org);
    await expect(
      sql`insert into calendar_event_links (organization_id, deadline_id, event_id) values (${A.org}, ${otherDeadline}, ${EVENT()})`,
    ).rejects.toMatchObject({ constraint_name: 'calendar_event_links_deadline_id_fkey' });
    const otherLedger = await reserve(B.org, B.agent);
    await expect(link({ last_ledger_id: otherLedger })).rejects.toMatchObject({ constraint_name: 'calendar_event_links_last_ledger_id_fkey' });
    const [otherRun] = await run({ organization_id: B.org, requested_by: B.user });
    await expect(link({ last_run_id: otherRun.id })).rejects.toMatchObject({ constraint_name: 'calendar_event_links_last_run_id_fkey' });
    await expect(link({ last_ledger_id: await reserve() })).resolves.toHaveLength(1);
  });

  it('identificativo dell\'evento in base32hex; impronta esadecimale; stato scritto coerente', async () => {
    for (const event_id of ['SCAD0000', 'scad', 'scadw000000', 'scad-0000']) {
      await expect(link({ event_id })).rejects.toMatchObject({ constraint_name: 'calendar_event_links_event_id_ck' });
    }
    await expect(link({ event_state: 'present' })).rejects.toMatchObject({ constraint_name: 'calendar_event_links_written_ck' });
    await expect(link({ event_state: 'present', written_fingerprint: 'abc', written_at: new Date() })).rejects.toMatchObject({
      constraint_name: 'calendar_event_links_fingerprint_ck',
    });
    await expect(link({ event_state: 'forse', written_fingerprint: hex(), written_at: new Date() })).rejects.toMatchObject({
      constraint_name: 'calendar_event_links_event_state_ck',
    });
    await expect(link({ status: 'synced' })).rejects.toMatchObject({ constraint_name: 'calendar_event_links_synced_ck' });
    await expect(link({ status: 'synced', event_state: 'present', written_fingerprint: hex(), written_at: new Date() })).resolves.toHaveLength(1);
  });

  it('azione in volo: identificativo e istante insieme; incerto ⇒ azione registrata; errore ⇒ codice', async () => {
    await expect(link({ pending_action_id: 'calendar:create:x:1' })).rejects.toMatchObject({ constraint_name: 'calendar_event_links_pending_ck' });
    await expect(link({ pending_action_id: 'con|barra', pending_since: new Date() })).rejects.toMatchObject({
      constraint_name: 'calendar_event_links_pending_ck',
    });
    await expect(link({ status: 'uncertain' })).rejects.toMatchObject({ constraint_name: 'calendar_event_links_uncertain_ck' });
    await expect(link({ status: 'error' })).rejects.toMatchObject({ constraint_name: 'calendar_event_links_error_ck' });
    await expect(link({ error_code: 'EVENT_ID_CONFLICT' })).rejects.toMatchObject({ constraint_name: 'calendar_event_links_error_ck' });
    await expect(link({ status: 'error', error_code: 'minuscolo' })).rejects.toMatchObject({ constraint_name: 'calendar_event_links_error_text_ck' });
    await expect(link({ status: 'error', error_code: 'X', error_message: 'x'.repeat(501) })).rejects.toMatchObject({
      constraint_name: 'calendar_event_links_error_text_ck',
    });
    await expect(link({ status: 'uncertain', pending_action_id: 'calendar:create:x:1', pending_since: new Date() })).resolves.toHaveLength(1);
  });

  it('modifica manuale: tipo e istante insieme; ripristinato ⇒ modifica registrata', async () => {
    const written = { event_state: 'present', written_fingerprint: hex(), written_at: new Date() };
    await expect(link({ ...written, status: 'restored' })).rejects.toMatchObject({ constraint_name: 'calendar_event_links_restored_ck' });
    await expect(link({ manual_change_kind: 'moved' })).rejects.toMatchObject({ constraint_name: 'calendar_event_links_manual_ck' });
    await expect(link({ manual_change_kind: 'rubato', manual_change_at: new Date() })).rejects.toMatchObject({
      constraint_name: 'calendar_event_links_manual_ck',
    });
    await expect(link({ ...written, status: 'restored', manual_change_kind: 'deleted', manual_change_at: new Date() })).resolves.toHaveLength(1);
  });

  it('scadenza ed evento non cambiano; il numero delle azioni non torna indietro; nessuna cancellazione', async () => {
    const [row] = await link({ action_seq: 3 });
    await expect(sql`update calendar_event_links set event_id = ${EVENT()} where id = ${row.id}`).rejects.toThrow(/calendar_event_links_guard/);
    await expect(sql`update calendar_event_links set deadline_id = ${await deadline()} where id = ${row.id}`).rejects.toThrow(
      /calendar_event_links_guard/,
    );
    await expect(sql`update calendar_event_links set action_seq = 2 where id = ${row.id}`).rejects.toThrow(/calendar_event_links_guard/);
    await sql`update calendar_event_links set action_seq = 4 where id = ${row.id}`;
    await expect(sql`delete from calendar_event_links where id = ${row.id}`).rejects.toThrow(/calendar_event_links_append_only/);
  });
});
