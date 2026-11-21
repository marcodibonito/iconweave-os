import { OVERRIDE_TTL_MS } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database, loadNotificationSettings } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Avviso Telegram della forzatura dei modelli in scadenza (migrazione 0037), su PostgreSQL reale: gruppo spegnibile
// acceso per difetto, tipo e chiave `model-override-expiring:<forzatura>`, una sola chiave per forzatura, guardia del
// soggetto (forzatura di questa azienda, non revocata, che alla maturazione scade entro 168 ore e non è già scaduta).
// Istanti sempre espliciti: nessun confronto con `now()` del database.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agents: {} as Record<string, string> };
const B = { org: '', user: '', agents: {} as Record<string, string> };
const HOUR = 3_600_000;
const T0 = new Date('2026-11-20T10:00:00.000Z');

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 2 });
  db = connection.db;
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    const rows = await sql`select key, id from agents where organization_id = ${target.org}`;
    for (const row of rows) target.agents[row.key as string] = row.id as string;
  }
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

/** Messaggio dell'errore del database con il nome del vincolo. */
async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const inner = (error as { cause?: unknown }).cause ?? error;
    const { message, constraint_name: constraint } = inner as { message?: string; constraint_name?: string };
    return `${message ?? ''} ${constraint ?? ''}`;
  }
  throw new Error('Nessun errore: era atteso un rifiuto');
}

let sequence = 0;

/** Voce, assegnazione del CEO e forzatura del briefing che scade all'istante dato. */
async function forced(owner: typeof A, expiresAt: Date): Promise<string> {
  const [entry] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, active, version, created_by)
    values (${owner.org}, ${`voce-${++sequence}`}, 'Modello di prova', 'anthropic_api', 'claude-opus-5-5', '{}'::jsonb, 'standard', true,
      '5', '25', 'USD', '2026-11-17', '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, true, 1, ${owner.user})
    returning id`;
  const agentId = owner.agents.ceo as string;
  const [last] = await sql`select coalesce(max(version), 0)::int as v from model_assignments
    where organization_id = ${owner.org} and agent_id = ${agentId}`;
  const [assignment] = await sql`
    insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
    values (${owner.org}, ${agentId}, ${(last?.v as number) + 1}, ${entry?.id as string}, 'medium', ${owner.user})
    returning id`;
  const createdAt = new Date(expiresAt.getTime() - OVERRIDE_TTL_MS);
  const [row] = await sql`
    insert into model_data_class_overrides (organization_id, agent_id, task_key, entry_id, assignment_id, reason, created_by,
      created_at, expires_at)
    values (${owner.org}, ${agentId}, 'ceo.briefing', ${entry?.id as string}, ${assignment?.id as string}, 'Serve', ${owner.user},
      ${createdAt}, ${expiresAt})
    returning id`;
  return row?.id as string;
}

const notice = (owner: typeof A, overrideId: string, maturedAt: Date = T0) => ({
  organization_id: owner.org,
  kind: 'model_override_expiring',
  key: `model-override-expiring:${overrideId}`,
  subject_id: overrideId,
  status: 'pending',
  matured_at: maturedAt,
  due_at: maturedAt,
});

describe('preferenze', () => {
  it('il gruppo delle forzature è acceso per difetto, anche sulle righe già salvate', async () => {
    const [column] = await sql`select column_default, is_nullable from information_schema.columns
      where table_name = 'notification_settings' and column_name = 'model_overrides_enabled'`;
    expect(column).toMatchObject({ column_default: 'true', is_nullable: 'NO' });
    await sql`insert into notification_settings (organization_id, approvals_enabled, uncertain_enabled, failures_enabled,
      digest_enabled, quiet_start_minute, quiet_end_minute, digest_minute, version, updated_by)
      values (${A.org}, true, true, true, true, 1260, 420, 450, 1, ${A.user})`;
    expect((await loadNotificationSettings(db, A.org)).settings.enabled.model_overrides).toBe(true);
    await sql`update notification_settings set model_overrides_enabled = false, version = 2 where organization_id = ${A.org}`;
    expect((await loadNotificationSettings(db, A.org)).settings.enabled.model_overrides).toBe(false);
    // Senza riga: valori predefiniti, acceso.
    expect((await loadNotificationSettings(db, B.org)).settings.enabled.model_overrides).toBe(true);
  });
});

describe('avviso della forzatura in scadenza', () => {
  it('tipo ammesso, chiave della forzatura, una sola volta, immutabile', async () => {
    const id = await forced(A, new Date(T0.getTime() + 3 * 24 * HOUR));
    expect(await rejection(sql`insert into notifications ${sql({ ...notice(A, id), key: `override:${id}` })}`)).toMatch(/notifications_key_ck/);
    // Senza soggetto: la guardia (trigger prima dei vincoli) lo rifiuta già.
    expect(await rejection(sql`insert into notifications ${sql({ ...notice(A, id), subject_id: null })}`)).toMatch(/notifications_override_guard/);
    expect(await rejection(sql`insert into notifications ${sql({ ...notice(A, id), kind: 'model_override_expired' })}`)).toMatch(/notifications_kind_ck/);
    const [row] = await sql`insert into notifications ${sql(notice(A, id))} returning id`;
    expect(await rejection(sql`insert into notifications ${sql(notice(A, id))}`)).toMatch(/key_uq|duplicate key/);
    const other = await forced(A, new Date(T0.getTime() + 2 * 24 * HOUR));
    await expect(
      sql`update notifications set subject_id = ${other}, key = ${`model-override-expiring:${other}`} where id = ${row?.id as string}`,
    ).rejects.toThrow(/non cambiano/);
  });

  it('la finestra è di 168 ore esatte prima della scadenza, mai dopo la scadenza', async () => {
    const edge = await forced(A, new Date(T0.getTime() + 168 * HOUR));
    await sql`insert into notifications ${sql(notice(A, edge))}`;
    const early = await forced(A, new Date(T0.getTime() + 168 * HOUR + 1000));
    expect(await rejection(sql`insert into notifications ${sql(notice(A, early))}`)).toMatch(/scade entro 7 giorni/);
    const expired = await forced(A, T0);
    expect(await rejection(sql`insert into notifications ${sql(notice(A, expired))}`)).toMatch(/scade entro 7 giorni/);
    // La stessa, maturata un'ora prima della scadenza: ammessa.
    await sql`insert into notifications ${sql(notice(A, expired, new Date(T0.getTime() - HOUR)))}`;
  });

  it('forzatura revocata, di un\'altra azienda o inesistente ⇒ rifiutato', async () => {
    const revoked = await forced(A, new Date(T0.getTime() + 24 * HOUR));
    await sql`update model_data_class_overrides set revoked_at = ${T0}, revoked_by = ${A.user} where id = ${revoked}`;
    expect(await rejection(sql`insert into notifications ${sql(notice(A, revoked))}`)).toMatch(/notifications_override_guard/);
    const other = await forced(B, new Date(T0.getTime() + 24 * HOUR));
    expect(await rejection(sql`insert into notifications ${sql(notice(A, other))}`)).toMatch(/notifications_override_guard/);
    await sql`insert into notifications ${sql(notice(B, other))}`;
    const missing = '99999999-9999-4999-8999-999999999999';
    expect(await rejection(sql`insert into notifications ${sql(notice(A, missing))}`)).toMatch(/notifications_override_guard/);
  });

  it('gli altri tipi non passano dalla guardia delle forzature', async () => {
    const id = await forced(A, new Date(T0.getTime() + 30 * 24 * HOUR));
    // Un avviso di prova con lo stesso soggetto non è un avviso di forzatura: nessun controllo sulla scadenza.
    await sql`insert into notifications ${sql({ ...notice(A, id), kind: 'test', key: `test:${id}`, requested_by: A.user })}`;
  });
});
