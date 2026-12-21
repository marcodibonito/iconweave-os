import { FIC_CONTACT_OPERATIONS, FIC_EMAIL_STATES } from '@iconweave/contracts';
import { FIC_EMAIL_STATES as CORE_STATES, OPERATIONS } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { applyFicContactEmails, createDatabase, type FicContactEmailRecord, type FicContactKind } from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Indirizzi da Fatture in Cloud (migrazione 0081, puntata 102) su PostgreSQL reale: vincoli, scrittura solo dove manca,
// aggancio per identificativo nella stessa azienda, modifiche del proprietario in corsa.

let testDb: TestDatabase;
let sql: postgres.Sql;
let connection: ReturnType<typeof createDatabase>;
let org: string;
let otherOrg: string;
const NOW = '2026-12-21T09:00:00.000Z';

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 3, onnotice: () => undefined });
  connection = createDatabase(testDb.url);
  [{ id: org }] = await sql`insert into organizations (name) values ('Prova') returning id`;
  [{ id: otherOrg }] = await sql`insert into organizations (name) values ('Altra') returning id`;
});

afterAll(async () => {
  await connection?.close();
  await sql?.end();
  await testDb?.drop();
});

beforeEach(async () => {
  await sql`delete from clients`;
  await sql`delete from suppliers`;
});

const apply = (contacts: FicContactEmailRecord[], kind: FicContactKind = 'clients') =>
  applyFicContactEmails(connection.db, { organizationId: org, kind, contacts, now: NOW });
const contact = (ficId: string, email: string | null, hasCertifiedEmail = false): FicContactEmailRecord => ({ ficId, email, hasCertifiedEmail });
const addClient = async (ficId: string | null, email: string | null = null, organizationId = org) =>
  (await sql`insert into clients (organization_id, kind, name, email, fic_client_id, updated_at)
    values (${organizationId}, 'company', 'C', ${email}, ${ficId}, '2026-01-01') returning id`)[0]!.id as string;
const read = async (id: string) => (await sql`select email, fic_email, fic_email_state, fic_email_options, updated_at from clients where id = ${id}`)[0]!;
const none = { filled: 0, invalid: 0, multiple: 0, onlyCertified: 0 };

describe('vincoli della migrazione 0081', () => {
  it.each(['clients', 'suppliers'])('%s.fic_email: un solo indirizzo in minuscolo, senza spazi né a capo, al più 254', async (table) => {
    const insert = (value: string | null) =>
      sql`insert into ${sql(table)} ${sql({ organization_id: org, kind: table === 'clients' ? 'company' : 'supplier', name: 'X', fic_email: value })}`;
    for (const ok of [null, 'a@b.example', "o'neil+x@sub.b.example"]) await insert(ok);
    for (const bad of ['', 'a', 'a@b', 'A@b.example', ' a@b.example', 'a@b.example\r\nBcc: x', 'a@b.example,c@d.example', '<a@b.example>', 'a@b@c.example', `${'x'.repeat(250)}@b.example`]) {
      await expect(insert(bad)).rejects.toMatchObject({ code: '23514', constraint_name: `${table}_fic_email_ck` });
    }
  });

  it('import_runs: predefiniti a zero e falso, mai negativo', async () => {
    const [row] = await sql`insert into import_runs (organization_id, source, trigger) values (${org}, 'fatture_in_cloud', 'schedule') returning id, emails_filled, client_emails_read`;
    expect(row).toMatchObject({ emails_filled: 0, client_emails_read: false });
    await expect(sql`update import_runs set status = 'running', started_at = now(), heartbeat_at = now(), window_from = '2026-01-01', window_to = '2026-02-01',
      executor = 'x', emails_filled = -1 where id = ${row!.id}`).rejects.toMatchObject({ code: '23514', constraint_name: 'import_runs_emails_filled_ck' });
  });

  it('le due operazioni sono nel registro: letture L0 sulla risorsa dell’azienda', () => {
    for (const type of Object.values(FIC_CONTACT_OPERATIONS)) {
      expect(OPERATIONS.find((o) => o.type === type)).toMatchObject({ baseLevel: 'L0', effect: 'read', provider: 'fatture-in-cloud', resourceField: 'companyId', requiredFields: ['companyId'] });
    }
  });
});

describe('vincoli della migrazione 0082', () => {
  const insert = (table: string, state: string | null, options: Array<string | null> | null) =>
    sql`insert into ${sql(table)} (organization_id, kind, name, fic_email_state, fic_email_options)
      values (${org}, ${table === 'clients' ? 'company' : 'supplier'}, 'X', ${state}, ${options}::text[])`;

  it.each(['clients', 'suppliers'])('%s: stato in un insieme chiuso, uguale in core, contratti e database', async (table) => {
    expect(FIC_EMAIL_STATES).toEqual(CORE_STATES);
    for (const state of [null, ...FIC_EMAIL_STATES.filter((s) => s !== 'multiple')]) await insert(table, state, null);
    await expect(insert(table, 'altro', null)).rejects.toMatchObject({ code: '23514', constraint_name: `${table}_fic_email_state_ck` });
  });

  it.each(['clients', 'suppliers'])('%s: da una a dieci opzioni diverse e ben formate, solo con più indirizzi', async (table) => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => `i${i}@b.example`);
    for (const ok of [1, 2, 10]) await insert(table, 'multiple', many(ok));
    const bad: Array<[string | null, Array<string | null> | null]> = [
      ['multiple', null],
      ['multiple', []],
      ['multiple', many(11)],
      ['multiple', ['a@b.example', 'a@b.example']],
      ['multiple', ['a@b.example', null]],
      ['multiple', ['A@b.example']],
      ['multiple', ['a@b.example\r\nBcc: x']],
      ['multiple', ['a@b']],
      ['multiple', [`${'x'.repeat(250)}@b.example`]],
      ['valid', many(1)],
      [null, many(1)],
    ];
    for (const [state, options] of bad) {
      await expect(insert(table, state, options), JSON.stringify([state, options])).rejects.toMatchObject({ code: '23514', constraint_name: `${table}_fic_email_options_ck` });
    }
    await expect(sql`insert into ${sql(table)} (organization_id, kind, name, fic_email_state, fic_email_options)
      values (${org}, ${table === 'clients' ? 'company' : 'supplier'}, 'X', 'multiple', array[array['a@b.example']])`).rejects.toMatchObject({ code: '23514' });
  });
});

describe('com’era il campo e tra che cosa scegliere (puntata 103)', () => {
  it('stato e opzioni a ogni lettura, anche con la nostra email; ripetuta uguale non scrive; chi manca nella risposta non cambia', async () => {
    const id = await addClient('1');
    const own = await addClient('2', 'mia@x.example');
    const absent = await addClient('3');
    const page = [contact('1', 'B@x.example; a@x.example, b@x.example'), contact('2', 'c@x.example d@x.example')];
    expect(await apply(page)).toEqual({ ...none, multiple: 1 });
    expect(await read(id)).toMatchObject({ email: null, fic_email: null, fic_email_state: 'multiple', fic_email_options: ['b@x.example', 'a@x.example'] });
    expect(await read(own)).toMatchObject({ email: 'mia@x.example', fic_email_state: 'multiple', fic_email_options: ['c@x.example', 'd@x.example'] });
    expect(await read(absent)).toMatchObject({ fic_email_state: null, fic_email_options: null, updated_at: new Date('2026-01-01') });
    const before = await sql`select xmin::text, id from clients order by id`;
    expect(await apply(page)).toEqual({ ...none, multiple: 1 });
    expect(await sql`select xmin::text, id from clients order by id`).toEqual(before);
    // Una sola opzione in meno è un cambio.
    await apply([contact('1', 'b@x.example; c@x.example'), page[1]!]);
    expect((await read(id)).fic_email_options).toEqual(['b@x.example', 'c@x.example']);
  });

  it('lo stesso indirizzo due volte riempie; da più indirizzi a uno solo, e poi solo la PEC', async () => {
    const twice = await addClient('1');
    const id = await addClient('2');
    expect(await apply([contact('1', 'a@x.example, A@x.example'), contact('2', 'a@x.example; b@x.example')])).toEqual({ ...none, filled: 1, multiple: 1 });
    expect(await read(twice)).toMatchObject({ email: 'a@x.example', fic_email_state: 'valid', fic_email_options: null });
    expect(await apply([contact('2', 'b@x.example')])).toEqual({ ...none, filled: 1 });
    expect(await read(id)).toMatchObject({ email: 'b@x.example', fic_email: 'b@x.example', fic_email_state: 'valid', fic_email_options: null });
    await apply([contact('2', '', true)]);
    expect(await read(id)).toMatchObject({ email: 'b@x.example', fic_email: null, fic_email_state: 'only_certified' });
  });
});

describe('applyFicContactEmails', () => {
  it('riempie solo chi non ha un indirizzo; ripetuta uguale non scrive', async () => {
    const empty = await addClient('1');
    const own = await addClient('2', 'mia@x.example');
    const page = [contact('1', ' Info@A.example '), contact('2', 'altra@x.example'), contact('99', 'nessuno@x.example')];
    expect(await apply(page)).toEqual({ ...none, filled: 1 });
    expect(await read(empty)).toMatchObject({ email: 'info@a.example', fic_email: 'info@a.example', updated_at: new Date(NOW) });
    expect(await read(own)).toMatchObject({ email: 'mia@x.example', fic_email: 'altra@x.example' });
    expect((await sql`select count(*)::int as n from clients`)[0]!.n).toBe(2);
    const before = await sql`select xmin::text, id from clients order by id`;
    expect(await apply(page)).toEqual(none);
    expect(await sql`select xmin::text, id from clients order by id`).toEqual(before);
  });

  it('quella tolta dal proprietario non torna; un indirizzo nuovo in Fatture in Cloud sì', async () => {
    const id = await addClient('1');
    await apply([contact('1', 'a@x.example')]);
    await sql`update clients set email = null where id = ${id}`;
    expect(await apply([contact('1', 'a@x.example')])).toEqual(none);
    expect(await read(id)).toMatchObject({ email: null, fic_email: 'a@x.example' });
    expect(await apply([contact('1', 'b@x.example')])).toEqual({ ...none, filled: 1 });
    // Cambia di nuovo, o sparisce, in Fatture in Cloud: la nostra resta.
    await apply([contact('1', 'c@x.example')]);
    expect(await read(id)).toMatchObject({ email: 'b@x.example', fic_email: 'c@x.example' });
    await apply([contact('1', '')]);
    expect(await read(id)).toMatchObject({ email: 'b@x.example', fic_email: null });
  });

  it('inutilizzabili contati solo per chi è in anagrafica senza indirizzo', async () => {
    await addClient('1');
    await addClient('2');
    await addClient('3');
    await addClient('4', 'mia@x.example');
    expect(await apply([contact('1', 'boh'), contact('2', 'a@x.example; b@x.example'), contact('3', null, true), contact('4', 'boh'), contact('9', 'boh')])).toEqual({
      filled: 0,
      invalid: 1,
      multiple: 1,
      onlyCertified: 1,
    });
    expect((await sql`select count(*)::int as n from clients where fic_email is not null`)[0]!.n).toBe(0);
  });

  it('mai un’altra azienda, né un cliente con l’identificativo di un fornitore', async () => {
    const other = await addClient('1', null, otherOrg);
    const mine = await addClient('1');
    const [supplier] = await sql`insert into suppliers (organization_id, kind, name, fic_supplier_id) values (${org}, 'supplier', 'F', '1') returning id`;
    await apply([contact('1', 'fornitore@x.example')], 'suppliers');
    expect((await sql`select email from suppliers where id = ${supplier!.id}`)[0]).toMatchObject({ email: 'fornitore@x.example' });
    expect(await read(other)).toMatchObject({ email: null, fic_email: null });
    expect(await read(mine)).toMatchObject({ email: null, fic_email: null });
  });

  it('modifica del proprietario in corsa: prevale la sua', async () => {
    const id = await addClient('1');
    let pending: Promise<unknown> | undefined;
    await sql.begin(async (tx) => {
      await tx`update clients set email = 'mia@x.example' where id = ${id}`;
      pending = apply([contact('1', 'a@x.example')]);
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(await pending).toEqual(none);
    expect(await read(id)).toMatchObject({ email: 'mia@x.example', fic_email: 'a@x.example' });
  });
});
