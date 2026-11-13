import { createHash, randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Vincoli delle tabelle di accesso del proprietario, su PostgreSQL reale (database usa e getta).
let testDb: TestDatabase;
let sql: postgres.Sql;
let org: string;
let user: string;

const hash = () => createHash('sha256').update(randomBytes(32)).digest('hex');

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  [{ id: org }] = await sql`insert into organizations (name) values ('Prova') returning id`;
  [{ id: user }] = await sql`
    insert into users (organization_id, email, full_name) values (${org}, 'prova@example.test', 'Utente di prova')
    returning id`;
});

afterAll(async () => {
  await sql?.end();
  await testDb?.drop();
});

async function newSession(fields: Record<string, unknown> = {}): Promise<string> {
  const row = {
    organization_id: org,
    user_id: user,
    token_hash: hash(),
    expires_at: new Date(Date.now() + 600_000),
    ...fields,
  };
  const [created] = await sql`insert into owner_sessions ${sql(row)} returning id`;
  return created.id;
}

describe('sessioni del proprietario', () => {
  it('una sessione nuova nasce in attesa', async () => {
    const id = await newSession();
    const [row] = await sql`select status, failed_attempts from owner_sessions where id = ${id}`;
    expect(row).toEqual({ status: 'pending', failed_attempts: 0 });
  });

  it('nel database finisce solo un hash SHA-256 esadecimale', async () => {
    await expect(newSession({ token_hash: 'token-in-chiaro' })).rejects.toThrow(/owner_sessions_token_hash_ck/);
  });

  it('lo stesso hash non apre due sessioni', async () => {
    const same = hash();
    await newSession({ token_hash: same });
    await expect(newSession({ token_hash: same })).rejects.toThrow(/owner_sessions_token_hash_uq/);
  });

  it('una sessione attiva richiede la verifica del secondo fattore', async () => {
    await expect(newSession({ status: 'active' })).rejects.toThrow(/owner_sessions_active_ck/);
    await expect(newSession({ status: 'active', verified_at: new Date() })).resolves.toBeTypeOf('string');
  });

  it('il blocco arriva con cinque errori, non prima e non oltre', async () => {
    await expect(newSession({ status: 'locked', failed_attempts: 4 })).rejects.toThrow(/owner_sessions_locked_ck/);
    await expect(newSession({ status: 'pending', failed_attempts: 5 })).rejects.toThrow(/owner_sessions_locked_ck/);
    await expect(newSession({ status: 'locked', failed_attempts: 6 })).rejects.toThrow(/owner_sessions_attempts_ck/);
    await expect(newSession({ status: 'locked', failed_attempts: 5 })).resolves.toBeTypeOf('string');
  });

  it('una sessione revocata porta la data di revoca', async () => {
    await expect(newSession({ status: 'revoked' })).rejects.toThrow(/owner_sessions_revoked_ck/);
    await expect(newSession({ revoked_at: new Date() })).rejects.toThrow(/owner_sessions_revoked_ck/);
    await expect(newSession({ status: 'revoked', revoked_at: new Date() })).resolves.toBeTypeOf('string');
  });

  it('la scadenza segue la creazione', async () => {
    await expect(newSession({ expires_at: new Date(Date.now() - 1000) })).rejects.toThrow(
      /owner_sessions_expiry_ck/,
    );
  });
});

describe('passo TOTP', () => {
  it('un passo vale una volta sola e non si torna indietro', async () => {
    await sql`insert into owner_totp_state (user_id, organization_id, last_used_step) values (${user}, ${org}, 100)`;
    await expect(sql`update owner_totp_state set last_used_step = 100 where user_id = ${user}`).rejects.toThrow(
      /owner_totp_state_forward_only/,
    );
    await expect(sql`update owner_totp_state set last_used_step = 99 where user_id = ${user}`).rejects.toThrow(
      /owner_totp_state_forward_only/,
    );
    await sql`update owner_totp_state set last_used_step = 101 where user_id = ${user}`;
    const [row] = await sql`select last_used_step::int as step from owner_totp_state where user_id = ${user}`;
    expect(row?.step).toBe(101);
  });

  it('un solo stato per utente', async () => {
    await expect(
      sql`insert into owner_totp_state (user_id, organization_id, last_used_step) values (${user}, ${org}, 5)`,
    ).rejects.toThrow(/owner_totp_state_pkey/);
  });
});

describe('registro degli errori', () => {
  it('gli errori si aggiungono e non si modificano né si cancellano', async () => {
    const session = await newSession();
    const [failure] = await sql`
      insert into owner_login_failures (organization_id, user_id, session_id) values (${org}, ${user}, ${session})
      returning id`;
    await expect(
      sql`update owner_login_failures set occurred_at = now() where id = ${failure.id}`,
    ).rejects.toThrow(/owner_login_failures_append_only/);
    await expect(sql`delete from owner_login_failures where id = ${failure.id}`).rejects.toThrow(
      /owner_login_failures_append_only/,
    );
  });

  it('un errore senza sessione è rifiutato', async () => {
    await expect(
      sql`insert into owner_login_failures (organization_id, user_id, session_id) values (${org}, ${user}, null)`,
    ).rejects.toThrow(/null value/);
  });
});

describe('seed del proprietario', () => {
  it('crea azienda e proprietario una volta sola', async () => {
    const { db, close } = createDatabase(testDb.url, { max: 1 });
    try {
      const input = { organizationName: 'Azienda seed', email: 'Seed@Example.test', fullName: 'Seed' };
      const first = await seedOwner(db, input);
      const second = await seedOwner(db, input);
      expect(first.created).toBe(true);
      expect(second).toEqual({ ...first, created: false });
      const [{ n }] = await sql`select count(*)::int as n from users where email = 'seed@example.test'`;
      const [{ m }] = await sql`select count(*)::int as m from organizations where name = 'Azienda seed'`;
      expect([n, m]).toEqual([1, 1]);
    } finally {
      await close();
    }
  });
});
