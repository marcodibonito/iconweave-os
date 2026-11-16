import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Vincoli del tema dell'interfaccia (migrazione 0019), su PostgreSQL reale: una riga per utente nella sua azienda, tema
// tra quelli ammessi, colori personalizzati come oggetto con nomi nella forma ammessa e valori solo `#rrggbb` minuscoli
// (finiscono dentro un `<style>`), versioni in fila, utente e azienda fissi, nessuna cancellazione.

let testDb: TestDatabase;
let sql: postgres.Sql;
let closeDb: () => Promise<void>;
const A = { org: '', user: '' };
const B = { org: '', user: '' };

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 1 });
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(connection.db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
  }
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

async function user(owner: { org: string }, email: string): Promise<string> {
  const [row] = await sql`insert into users (organization_id, email, full_name) values (${owner.org}, ${email}, 'Altro') returning id`;
  return row?.id as string;
}

/** Inserimento con `custom_colors` passato come testo JSON (così si prova anche ciò che un oggetto JS non esprime). */
const insert = (fields: { org: string; user: string; theme?: string; colors?: string; version?: number }) =>
  sql`insert into user_interface_settings (organization_id, user_id, theme, custom_colors, version)
    values (${fields.org}, ${fields.user}, ${fields.theme ?? 'green'}, ${fields.colors ?? '{}'}::text::jsonb, ${fields.version ?? 1})`;

describe('tema dell\'interfaccia', () => {
  it('la tabella esiste', async () => {
    const [row] = await sql`select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_name = 'user_interface_settings'`;
    expect(row?.n).toBe(1);
  });

  it('prima versione 1, poi in fila; utente e azienda fissi; nessuna cancellazione; una riga per utente', async () => {
    await expect(insert({ ...A, version: 2 })).rejects.toThrow(/la prima versione è 1/);
    await expect(insert({ ...A, version: 0 })).rejects.toThrow(/la prima versione è 1/);
    await insert(A);
    await expect(sql`update user_interface_settings set theme = 'blue' where user_id = ${A.user}`).rejects.toThrow(/versione nuova/);
    await expect(sql`update user_interface_settings set theme = 'blue', version = 3 where user_id = ${A.user}`).rejects.toThrow(/versione nuova/);
    await sql`update user_interface_settings set theme = 'blue', version = 2 where user_id = ${A.user}`;
    const other = await user(A, 'altro-a@example.test');
    await expect(sql`update user_interface_settings set user_id = ${other}, version = 3 where user_id = ${A.user}`).rejects.toThrow(/l'utente non cambia/);
    await expect(sql`delete from user_interface_settings where user_id = ${A.user}`).rejects.toThrow(/non si cancellano/);
    await expect(insert(A)).rejects.toThrow(/duplicate key|user_interface_settings_pkey/);
    const [row] = await sql`select theme, version from user_interface_settings where user_id = ${A.user}`;
    expect(row).toEqual({ theme: 'blue', version: 2 });
  });

  it('l\'utente appartiene all\'azienda della riga', async () => {
    await expect(insert({ org: B.org, user: A.user })).rejects.toMatchObject({ constraint_name: 'user_interface_settings_user_fkey' });
    const [org] = await sql`insert into organizations (name) values ('C') returning id`;
    await expect(insert({ org: org?.id as string, user: B.user })).rejects.toMatchObject({ constraint_name: 'user_interface_settings_user_fkey' });
  });

  it('il tema è green, blue o custom', async () => {
    const owner = { org: B.org, user: await user(B, 'tema-b@example.test') };
    for (const theme of ['red', 'Green', '', 'custom ']) {
      await expect(insert({ ...owner, theme }), theme).rejects.toMatchObject({ constraint_name: 'user_interface_settings_theme_ck' });
    }
    await insert({ ...owner, theme: 'custom' });
  });

  it('colori: oggetto con nomi nella forma ammessa e valori solo #rrggbb minuscoli', async () => {
    const owner = { org: B.org, user: await user(B, 'colori-b@example.test') };
    const rejected = [
      '[]',
      '"#000000"',
      'null',
      '1',
      '{"base": "#FFFFFF"}',
      '{"base": "#fff"}',
      '{"base": "#12345g"}',
      '{"base": "#1234567"}',
      '{"base": "#12345678"}',
      '{"base": "red"}',
      '{"base": "red;}</style><script>alert(1)</script>"}',
      '{"base": "url(https://example.test/x.png)"}',
      '{"base": "var(--text)"}',
      '{"base": "rgb(1, 2, 3)"}',
      '{"base": "#000000\\n"}',
      '{"base": "#000000;"}',
      '{"base": " #000000"}',
      '{"base": 0}',
      '{"base": null}',
      '{"base": ["#000000"]}',
      '{"base": {"v": "#000000"}}',
      '{"Base": "#000000"}',
      '{"--base": "#000000"}',
      '{"1base": "#000000"}',
      '{"base color": "#000000"}',
      '{"base}</style>": "#000000"}',
      '{"__proto__": "#000000"}',
      '{"": "#000000"}',
      `{"${'a'.repeat(41)}": "#000000"}`,
    ];
    for (const colors of rejected) {
      await expect(insert({ ...owner, colors }), colors).rejects.toMatchObject({ constraint_name: 'user_interface_settings_colors_ck' });
    }
    await insert({ ...owner, colors: `{"base": "#84a51c", "text-2": "#000000", "${'a'.repeat(40)}": "#abcdef"}` });
    // anche la modifica passa dal controllo
    await expect(
      sql`update user_interface_settings set custom_colors = '{"base": "#FFF"}'::jsonb, version = 2 where user_id = ${owner.user}`,
    ).rejects.toMatchObject({ constraint_name: 'user_interface_settings_colors_ck' });
    await sql`update user_interface_settings set custom_colors = '{}'::jsonb, version = 2 where user_id = ${owner.user}`;
  });

  it('al più 100 colori', async () => {
    const owner = { org: B.org, user: await user(B, 'cento-b@example.test') };
    const many = (n: number) => JSON.stringify(Object.fromEntries(Array.from({ length: n }, (_, i) => [`c${i}`, '#000000'])));
    await expect(insert({ ...owner, colors: many(101) })).rejects.toMatchObject({ constraint_name: 'user_interface_settings_colors_ck' });
    await insert({ ...owner, colors: many(100) });
  });
});
