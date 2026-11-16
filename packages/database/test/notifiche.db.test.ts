import { createHash, randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Vincoli delle notifiche Telegram (migrazione 0017), su PostgreSQL reale: preferenze con versioni in fila e riepilogo
// fuori dal silenzio; stato del collegamento con la prima attivazione fissa; messaggi con l'azione logica derivata e
// collegati solo alla loro riga del registro; avvisi con chiave unica per azienda, formata dal solo tipo e
// identificativo, transizioni ammesse, nessuna cancellazione e isolamento tra aziende.

let testDb: TestDatabase;
let sql: postgres.Sql;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', notifier: '' };
const B = { org: '', user: '', notifier: '' };

const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 1 });
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(connection.db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    const [agent] = await sql`select id from agents where organization_id = ${target.org} and key = 'notifier'`;
    target.notifier = agent?.id as string;
  }
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

const settings = (owner = A, fields: Record<string, unknown> = {}) => ({
  organization_id: owner.org,
  approvals_enabled: true,
  uncertain_enabled: true,
  failures_enabled: true,
  digest_enabled: true,
  quiet_start_minute: 1260,
  quiet_end_minute: 420,
  digest_minute: 450,
  version: 1,
  updated_by: owner.user,
  ...fields,
});

async function message(owner = A): Promise<string> {
  const id = randomUUID();
  await sql`insert into notification_messages ${sql({ id, organization_id: owner.org, logical_action_id: `notification:${id}` })}`;
  return id;
}

async function notice(owner = A, fields: Record<string, unknown> = {}): Promise<string> {
  const subject = randomUUID();
  const [row] = await sql`insert into notifications ${sql({
    organization_id: owner.org,
    kind: 'approval_pending',
    key: `approval:${subject}`,
    subject_id: subject,
    status: 'pending',
    matured_at: new Date('2026-11-16T09:00:00Z'),
    due_at: new Date('2026-11-16T09:00:00Z'),
    ...fields,
  })} returning id`;
  return row?.id as string;
}

async function ledgerRow(owner = A, logicalActionId = `notification:${randomUUID()}`, operation = 'telegram.notification.send'): Promise<string> {
  const [row] = await sql`insert into external_action_ledger ${sql({
    organization_id: owner.org,
    logical_action_id: logicalActionId,
    idempotency_key: hex(),
    operation_type: operation,
    provider: operation === 'telegram.notification.send' ? 'telegram' : 'google-calendar',
    agent_id: owner.notifier,
    payload: sql.json({ chat: 'telegram:proprietario', text: 'Iconweave OS' }),
    payload_hash: hex(),
    risk_level: 'L0',
    policy_version: 1,
  })} returning id`;
  return row?.id as string;
}

describe('schema', () => {
  it('la migrazione aggiunge le quattro tabelle', async () => {
    const tables = await sql`select table_name from information_schema.tables where table_schema = 'public'
      and table_name in ('notification_settings', 'notification_channel', 'notification_messages', 'notifications') order by 1`;
    expect(tables.map((r) => r.table_name)).toEqual(['notification_channel', 'notification_messages', 'notification_settings', 'notifications']);
  });
});

describe('preferenze', () => {
  it('prima versione 1, poi in fila; azienda fissa; nessuna cancellazione', async () => {
    await expect(sql`insert into notification_settings ${sql(settings(A, { version: 2 }))}`).rejects.toThrow(/la prima versione è 1/);
    await sql`insert into notification_settings ${sql(settings(A))}`;
    await expect(sql`update notification_settings set digest_enabled = false where organization_id = ${A.org}`).rejects.toThrow(/versione nuova/);
    await expect(sql`update notification_settings set digest_enabled = false, version = 3 where organization_id = ${A.org}`).rejects.toThrow(/versione nuova/);
    await sql`update notification_settings set digest_enabled = false, version = 2 where organization_id = ${A.org}`;
    await expect(sql`delete from notification_settings where organization_id = ${A.org}`).rejects.toThrow(/non si cancellano/);
    await expect(sql`insert into notification_settings ${sql(settings(A))}`).rejects.toThrow(/duplicate key|notification_settings_pkey/);
  });

  it('il riepilogo non cade nel silenzio notturno; minuti entro il giorno', async () => {
    for (const fields of [
      { digest_minute: 360 },
      { digest_minute: 1260 },
      { digest_minute: 0 },
      { quiet_start_minute: 60, quiet_end_minute: 360, digest_minute: 120 },
      { quiet_start_minute: 1440 },
      { digest_minute: -1 },
    ]) {
      await expect(sql`insert into notification_settings ${sql(settings(B, fields))}`, JSON.stringify(fields)).rejects.toThrow(/check constraint/);
    }
    await sql`insert into notification_settings ${sql(settings(B, { quiet_start_minute: 0, quiet_end_minute: 0, digest_minute: 30 }))}`;
  });

  it("l'autore è un utente della stessa azienda", async () => {
    const [org] = await sql`insert into organizations (name) values ('C') returning id`;
    await expect(sql`insert into notification_settings ${sql(settings({ ...A, org: org?.id as string }))}`).rejects.toMatchObject({
      constraint_name: 'notification_settings_updated_by_fkey',
    });
  });
});

describe('stato del collegamento', () => {
  it('configurato ⇒ prima attivazione presente e mai cambiata; da riconfigurare con il suo istante; nessuna cancellazione', async () => {
    await expect(
      sql`insert into notification_channel (organization_id, configured, link_configured, declared_at) values (${A.org}, true, false, now())`,
    ).rejects.toThrow(/notification_channel_active_ck/);
    const since = new Date('2026-11-16T08:00:00Z');
    await sql`insert into notification_channel (organization_id, configured, link_configured, declared_at, active_since)
      values (${A.org}, true, true, now(), ${since})`;
    await expect(sql`update notification_channel set active_since = now() where organization_id = ${A.org}`).rejects.toThrow(/prima attivazione/);
    await expect(sql`update notification_channel set reconfigure_code = 'BOT_BLOCKED' where organization_id = ${A.org}`).rejects.toThrow(
      /notification_channel_reconfigure_ck/,
    );
    await expect(
      sql`update notification_channel set reconfigure_code = 'bot bloccato', reconfigure_at = now() where organization_id = ${A.org}`,
    ).rejects.toThrow(/notification_channel_code_ck/);
    await sql`update notification_channel set reconfigure_code = 'BOT_BLOCKED', reconfigure_at = now(), configured = false where organization_id = ${A.org}`;
    await expect(sql`delete from notification_channel where organization_id = ${A.org}`).rejects.toThrow(/non si cancella/);
  });
});

describe('messaggi', () => {
  it("l'azione logica è `notification:<id>`; nasce in invio senza registro", async () => {
    const id = randomUUID();
    await expect(
      sql`insert into notification_messages ${sql({ id, organization_id: A.org, logical_action_id: 'notification:altro' })}`,
    ).rejects.toThrow(/notification_messages_logical_action_ck/);
    await expect(
      sql`insert into notification_messages ${sql({ id, organization_id: A.org, logical_action_id: `notification:${id}`, status: 'sent', finished_at: new Date() })}`,
    ).rejects.toThrow(/nasce in invio/);
  });

  it('base del link: solo https o localhost, senza parametri', async () => {
    for (const link of ['http://os.example.it', 'https://os.example.it/?t=1', 'https://user@os.example.it', 'javascript:alert(1)']) {
      const id = randomUUID();
      await expect(
        sql`insert into notification_messages ${sql({ id, organization_id: A.org, logical_action_id: `notification:${id}`, link_base: link })}`,
        link,
      ).rejects.toThrow(/notification_messages_link_ck/);
    }
    const id = randomUUID();
    await sql`insert into notification_messages ${sql({ id, organization_id: A.org, logical_action_id: `notification:${id}`, link_base: 'https://os.example.it/app' })}`;
  });

  it("si collega solo alla riga del registro del suo invio, una volta; poi l'esito; transizioni ammesse", async () => {
    const id = await message();
    const other = await ledgerRow(A);
    await expect(sql`update notification_messages set ledger_id = ${other} where id = ${id}`).rejects.toThrow(/non è l'invio di questo messaggio/);
    const calendar = await ledgerRow(A, `notification:${id}`, 'calendar.event.create');
    expect(calendar).toBeTruthy();
    await expect(sql`update notification_messages set ledger_id = ${calendar} where id = ${id}`).rejects.toThrow(/non è l'invio/);
    const id2 = await message();
    const own = await ledgerRow(A, `notification:${id2}`);
    await expect(sql`update notification_messages set status = 'sent', finished_at = now() where id = ${id2}`).rejects.toThrow(
      /notification_messages_ledger_ck/,
    );
    await sql`update notification_messages set ledger_id = ${own}, status = 'uncertain', finished_at = now() where id = ${id2}`;
    await expect(sql`update notification_messages set ledger_id = ${other} where id = ${id2}`).rejects.toThrow(/non cambia/);
    await expect(sql`update notification_messages set status = 'not_sent' where id = ${id2}`).rejects.toThrow(/transizione uncertain → not_sent/);
    await sql`update notification_messages set status = 'sent' where id = ${id2}`;
    await expect(sql`update notification_messages set status = 'failed' where id = ${id2}`).rejects.toThrow(/transizione sent → failed/);
    await expect(sql`update notification_messages set error_code = 'X' where id = ${id2}`).rejects.toThrow(/non cambia/);
    await expect(sql`update notification_messages set link_base = 'https://os.example.it' where id = ${id}`).rejects.toThrow(/non cambiano/);
    await expect(sql`delete from notification_messages where id = ${id}`).rejects.toThrow(/non si cancella/);
  });
});

describe('avvisi', () => {
  it('«mai due volte»: la chiave è unica per azienda (e può ripetersi in un\'altra)', async () => {
    const subject = randomUUID();
    const row = { kind: 'approval_pending', key: `approval:${subject}`, subject_id: subject };
    await notice(A, row);
    await expect(notice(A, row)).rejects.toThrow(/notifications_key_uq/);
    await notice(B, row);
  });

  it('T08: la chiave è fatta solo di tipo e identificativo (o della data del riepilogo): nessun testo', async () => {
    const subject = randomUUID();
    for (const fields of [
      { key: `approval:Rossi S.r.l.`, subject_id: subject },
      { key: `uncertain:${subject}`, subject_id: subject },
      { kind: 'emergency_stop_activated', key: `emergency-stop:${randomUUID()}`, subject_id: subject },
      { kind: 'digest', key: 'digest:oggi', subject_id: null, digest_due_today: 0, digest_overdue: 0, digest_approvals: 0, digest_uncertain: 0 },
      { kind: 'digest', key: 'digest:2026-11-16', subject_id: subject, digest_due_today: 0, digest_overdue: 0, digest_approvals: 0, digest_uncertain: 0 },
      { kind: 'altro', key: `altro:${subject}`, subject_id: subject },
    ]) {
      await expect(notice(A, fields), JSON.stringify(fields)).rejects.toThrow(/check constraint/);
    }
  });

  it('riepilogo: solo i quattro conteggi, non negativi; la prova ha chi la chiede', async () => {
    const digest = { kind: 'digest', key: 'digest:2026-11-16', subject_id: null };
    await expect(notice(A, digest)).rejects.toThrow(/notifications_digest_ck/);
    await expect(
      notice(A, { ...digest, digest_due_today: -1, digest_overdue: 0, digest_approvals: 0, digest_uncertain: 0 }),
    ).rejects.toThrow(/notifications_digest_ck/);
    await expect(notice(A, { digest_due_today: 1 })).rejects.toThrow(/notifications_digest_ck/);
    await notice(A, { ...digest, digest_due_today: 2, digest_overdue: 1, digest_approvals: 0, digest_uncertain: 3 });
    const t = randomUUID();
    await expect(notice(A, { kind: 'test', key: `test:${t}`, subject_id: t })).rejects.toThrow(/notifications_test_ck/);
    await notice(A, { kind: 'test', key: `test:${t}`, subject_id: t, requested_by: A.user });
    const t2 = randomUUID();
    await expect(notice(A, { kind: 'test', key: `test:${t2}`, subject_id: t2, requested_by: B.user })).rejects.toMatchObject({
      constraint_name: 'notifications_requested_by_fkey',
    });
  });

  it('0018: segnali del cruscotto solo nel riepilogo, non negativi, facoltativi e mai cambiati', async () => {
    const counts = { kind: 'digest', subject_id: null, digest_due_today: 0, digest_overdue: 0, digest_approvals: 0, digest_uncertain: 0 };
    await expect(notice(A, { ...counts, key: 'digest:2026-11-20', digest_signals: -1 })).rejects.toThrow(/notifications_digest_signals_ck/);
    await expect(notice(A, { digest_signals: 2 })).rejects.toThrow(/notifications_digest_signals_ck/);
    const withSignals = await notice(A, { ...counts, key: 'digest:2026-11-21', digest_signals: 3 });
    await notice(A, { ...counts, key: 'digest:2026-11-22', digest_signals: null });
    await expect(sql`update notifications set digest_signals = 4 where id = ${withSignals}`).rejects.toThrow(/non cambiano/);
    await expect(sql`update notifications set digest_signals = null where id = ${withSignals}`).rejects.toThrow(/non cambiano/);
  });

  it('nasce in attesa o spento, senza messaggio; uno spento è già chiuso', async () => {
    await expect(notice(A, { status: 'sent', finished_at: new Date() })).rejects.toThrow(/nasce in attesa/);
    await expect(notice(A, { status: 'skipped' })).rejects.toThrow(/notifications_finished_ck/);
    await notice(A, { status: 'skipped', finished_at: new Date() });
  });

  it('transizioni: in attesa → in invio (solo in un messaggio in invio della stessa azienda) → inviato; chiuso non cambia', async () => {
    const id = await notice();
    const foreign = await message(B);
    // il messaggio di un'altra azienda non esiste per questa: il controllo lo ferma prima della chiave esterna composta
    await expect(sql`update notifications set status = 'sending', message_id = ${foreign} where id = ${id}`).rejects.toThrow(/messaggio in invio/);
    await expect(sql`update notifications set message_id = ${foreign} where id = ${id}`).rejects.toThrow(/cambia solo entrando in invio/);
    await expect(sql`update notifications set status = 'sending' where id = ${id}`).rejects.toThrow(/messaggio in invio/);
    const m = await message(A);
    await sql`update notifications set status = 'sending', message_id = ${m} where id = ${id}`;
    await expect(sql`update notifications set status = 'obsolete', finished_at = now() where id = ${id}`).rejects.toThrow(
      /transizione sending → obsolete/,
    );
    await sql`update notifications set status = 'sent', finished_at = now() where id = ${id}`;
    await expect(sql`update notifications set status = 'pending', finished_at = null where id = ${id}`).rejects.toThrow(/transizione sent → pending/);
    await expect(sql`update notifications set blocked_code = 'CAPABILITY_MISSING' where id = ${id}`).rejects.toThrow(/chiuso non cambia/);
    await expect(sql`update notifications set key = 'approval:x' where id = ${id}`).rejects.toThrow(/non cambiano/);
    await expect(sql`delete from notifications where id = ${id}`).rejects.toThrow(/non si cancella/);
  });

  it('un messaggio non più in invio non accoglie avvisi; ripresa: in invio → in attesa, tentativi che non diminuiscono', async () => {
    const m = await message(A);
    const ledger = await ledgerRow(A, `notification:${m}`);
    await sql`update notification_messages set ledger_id = ${ledger}, status = 'failed', error_code = 'RATE_LIMITED', finished_at = now() where id = ${m}`;
    const id = await notice();
    await expect(sql`update notifications set status = 'sending', message_id = ${m} where id = ${id}`).rejects.toThrow(/messaggio in invio/);
    const m2 = await message(A);
    await sql`update notifications set status = 'sending', message_id = ${m2} where id = ${id}`;
    await sql`update notifications set status = 'pending', attempts = 1, last_error_code = 'RATE_LIMITED',
      due_at = due_at + interval '1 minute' where id = ${id}`;
    await expect(sql`update notifications set attempts = 0 where id = ${id}`).rejects.toThrow(/non diminuiscono/);
    await expect(sql`update notifications set message_id = ${m} where id = ${id}`).rejects.toThrow(/cambia solo entrando in invio/);
    await expect(sql`update notifications set attempts = 11 where id = ${id}`).rejects.toThrow(/notifications_attempts_ck/);
    await expect(sql`update notifications set blocked_code = 'permesso mancante' where id = ${id}`).rejects.toThrow(/notifications_codes_ck/);
    await sql`update notifications set status = 'obsolete', finished_at = now() where id = ${id}`;
  });

  it('esito incerto → inviato o non riuscito dopo la riconciliazione; mai di nuovo in invio', async () => {
    const id = await notice();
    const m = await message(A);
    await sql`update notifications set status = 'sending', message_id = ${m} where id = ${id}`;
    await sql`update notifications set status = 'uncertain', finished_at = now() where id = ${id}`;
    const m2 = await message(A);
    await expect(sql`update notifications set status = 'sending', message_id = ${m2} where id = ${id}`).rejects.toThrow(
      /transizione uncertain → sending/,
    );
    await expect(sql`update notifications set status = 'pending', finished_at = null where id = ${id}`).rejects.toThrow(/transizione uncertain → pending/);
    await sql`update notifications set status = 'sent' where id = ${id}`;
  });
});
