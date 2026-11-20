import { randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, readOfferDraftFacts, readOfferEstimateFacts } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { migrationsFolder } from '../src/testing.js';

// Tipo delle voci del listino e delle righe d'offerta (migrazione 0032) su PostgreSQL reale. Il database nasce migrato
// fino alla 0031, riceve voci e righe «di prima», poi riceve la 0032: le righe esistenti restano senza tipo (nessun
// riempimento nel database), le nuove lo dichiarano; il tipo si cambia anche su una voce usata ma non torna nullo; le
// righe di una versione che non è più una bozza non cambiano, tipo compreso.

const adminUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://iconweave:iconweave@localhost:5432/iconweave';
const name = `iconweave_test_${randomBytes(6).toString('hex')}`;
let admin: postgres.Sql;
let sql: postgres.Sql;
let url: string;
let closeDb: () => Promise<void>;
let db: ReturnType<typeof createDatabase>['db'];
let partialFolder: string;
const A = { org: '', user: '' };
const legacy = { item: '', usedItem: '', opportunity: '', draft: '', sent: '' };

/** Migrazioni fino a `lastTag` compreso, in una cartella temporanea con il registro accorciato. */
function foldersUpTo(lastTag: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'iconweave-migr-'));
  cpSync(migrationsFolder, folder, { recursive: true });
  const journalPath = join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: Array<{ tag: string }> };
  const index = journal.entries.findIndex((entry) => entry.tag === lastTag);
  if (index < 0) throw new Error(`Migrazione ${lastTag} non trovata`);
  journal.entries = journal.entries.slice(0, index + 1);
  writeFileSync(journalPath, JSON.stringify(journal));
  return folder;
}

async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const inner = (error as { cause?: unknown }).cause ?? error;
    const { message, constraint_name: constraint, code } = inner as { message?: string; constraint_name?: string; code?: string };
    return `${message ?? ''} ${constraint ?? ''} ${code ?? ''}`;
  }
  throw new Error('Nessun errore: era atteso un rifiuto');
}

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  await admin.unsafe(`create database ${name}`);
  const target = new URL(adminUrl);
  target.pathname = `/${name}`;
  url = target.toString();
  sql = postgres(url, { max: 1, onnotice: () => undefined });
  partialFolder = foldersUpTo('0031_stima_margine');
  await migrate(drizzle(sql), { migrationsFolder: partialFolder });

  // Dati di prima della 0032 (senza la colonna `kind`).
  const connection = createDatabase(url, { max: 2 });
  const seeded = await seedOwner(connection.db, { organizationName: 'Azienda A', email: 'a@example.test', fullName: 'A' });
  await connection.close();
  A.org = seeded.organizationId;
  A.user = seeded.userId;
  const [item] = await sql`insert into service_catalog_items (organization_id, code, description, unit_amount, unit, created_by, updated_by)
    values (${A.org}, 'BANQ-PRO', 'Banqueting Pro', '2400.00', 'anno', ${A.user}, ${A.user}) returning id`;
  const [used] = await sql`insert into service_catalog_items (organization_id, code, description, unit_amount, unit, created_by, updated_by)
    values (${A.org}, 'CONF', 'Configurazione', '450.00', 'giorno', ${A.user}, ${A.user}) returning id`;
  legacy.item = item?.id as string;
  legacy.usedItem = used?.id as string;
  const [client] = await sql`insert into clients (organization_id, kind, name) values (${A.org}, 'company', 'Sala Srl') returning id`;
  const [opportunity] = await sql`insert into opportunities (organization_id, client_id, title, stage)
    values (${A.org}, ${client?.id as string}, 'Banqueting', 'open') returning id`;
  legacy.opportunity = opportunity?.id as string;
  for (const [version, key] of [[1, 'draft'], [2, 'sent']] as const) {
    await sql.begin(async (tx) => {
      const [row] = await tx`insert into proposals (organization_id, opportunity_id, version, amount)
        values (${A.org}, ${legacy.opportunity}, ${version}, '3300.00') returning id`;
      legacy[key] = row?.id as string;
      await tx`insert into proposal_items (organization_id, proposal_id, position, catalog_item_id, code, description, quantity, unit, unit_amount, line_amount)
        values (${A.org}, ${legacy[key]}, 1, ${legacy.usedItem}, 'CONF', 'Configurazione', '2', 'giorno', '450.00', '900.00'),
               (${A.org}, ${legacy[key]}, 2, null, null, 'Licenza annuale', '1', 'anno', '2400.00', '2400.00')`;
    });
  }
  await sql`update proposals set status = 'sent', sent_at = now() where id = ${legacy.sent}`;

  // La 0032 sui dati esistenti (e le successive: dalla 0035 una riga nuova ha l'aliquota, qui 0 con la natura N2.2, così
  // l'IVA delle versioni di prova è zero e il totale è l'imponibile).
  await migrate(drizzle(sql), { migrationsFolder });
  await sql`update service_catalog_items set vat_rate = 0, vat_nature = 'N2.2' where organization_id = ${A.org}`;
  const full = createDatabase(url, { max: 2 });
  db = full.db;
  closeDb = full.close;
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await admin?.unsafe(`drop database if exists ${name} with (force)`);
  await admin?.end();
  if (partialFolder) rmSync(partialFolder, { recursive: true, force: true });
});

describe('migrazione 0032 sui dati esistenti', () => {
  it('voci e righe di prima restano da indicare: nessun riempimento nel database', async () => {
    const items = await sql`select code, kind from service_catalog_items where organization_id = ${A.org} order by code`;
    expect(items.map((row) => [row.code, row.kind])).toEqual([
      ['BANQ-PRO', null],
      ['CONF', null],
    ]);
    const rows = await sql`select kind from proposal_items where organization_id = ${A.org}`;
    expect(rows).toHaveLength(4);
    expect(rows.every((row) => row.kind === null)).toBe(true);
  });
});

describe('tipo della voce del listino', () => {
  it('una voce nuova lo dichiara; valori fuori dall’insieme respinti', async () => {
    const insert = (kind: string | null) =>
      sql`insert into service_catalog_items (organization_id, code, description, unit_amount, unit, kind, vat_rate, created_by, updated_by)
        values (${A.org}, ${`NUOVA-${randomBytes(3).toString('hex').toUpperCase()}`}, 'Voce', '10', 'pezzo', ${kind}, 22, ${A.user}, ${A.user})`;
    expect(await rejection(insert(null))).toMatch(/una voce nuova dichiara il tipo.*23514/);
    expect(await rejection(insert('servizio'))).toMatch(/service_catalog_items_kind_ck/);
    await insert('product');
    await insert('work');
  });

  it('si indica su una voce di prima e si cambia anche se usata; non torna da indicare', async () => {
    await sql`update service_catalog_items set kind = 'product' where id = ${legacy.item}`;
    // La voce è usata in due righe: il tipo si cambia lo stesso (non è un prezzo)…
    await sql`update service_catalog_items set kind = 'product' where id = ${legacy.usedItem}`;
    await sql`update service_catalog_items set kind = 'work' where id = ${legacy.usedItem}`;
    // …mentre l'importo resta bloccato.
    expect(await rejection(sql`update service_catalog_items set unit_amount = '500.00' where id = ${legacy.usedItem}`)).toMatch(/23001/);
    expect(await rejection(sql`update service_catalog_items set kind = null where id = ${legacy.item}`)).toMatch(
      /non torna da indicare.*23514/,
    );
  });
});

describe('tipo della riga d’offerta', () => {
  async function draftWith(items: Array<Record<string, unknown>>, amount: string): Promise<string> {
    return sql.begin(async (tx) => {
      const [max] = await tx`select coalesce(max(version), 0) + 1 as next from proposals where opportunity_id = ${legacy.opportunity}`;
      const [row] = await tx`insert into proposals (organization_id, opportunity_id, version, amount, vat_amount, gross_amount)
        values (${A.org}, ${legacy.opportunity}, ${max?.next as number}, ${amount}, '0.00', ${amount}) returning id`;
      let position = 0;
      for (const item of items) {
        position += 1;
        const vat = { vat_rate: 0, vat_nature: 'N2.2', line_net_amount: item.line_amount };
        await tx`insert into proposal_items ${tx({ organization_id: A.org, proposal_id: row?.id as string, position, ...vat, ...item } as never)}`;
      }
      return row?.id as string;
    }) as Promise<string>;
  }
  const manual = (kind: string | null) => ({
    description: 'Formazione',
    quantity: '2',
    unit: 'ora',
    unit_amount: '80.00',
    line_amount: '160.00',
    kind,
  });

  it('una riga scritta a mano dichiara il tipo', async () => {
    expect(await rejection(draftWith([manual(null)], '160.00'))).toMatch(/una riga scritta a mano dichiara il tipo.*23514/);
    expect(await rejection(draftWith([manual('altro')], '160.00'))).toMatch(/proposal_items_kind_ck/);
    await draftWith([manual('work')], '160.00');
  });

  it('una riga dal listino copia il tipo della voce, anche nullo se la voce è ancora da indicare', async () => {
    const conf = { catalog_item_id: legacy.usedItem, code: 'CONF', description: 'Configurazione', quantity: '1', unit: 'giorno', unit_amount: '450.00', line_amount: '450.00' };
    expect(await rejection(draftWith([{ ...conf, kind: 'product' }], '450.00'))).toMatch(/copia codice, descrizione, unità, importo, tipo/);
    expect(await rejection(draftWith([{ ...conf, kind: null }], '450.00'))).toMatch(/copia codice, descrizione, unità, importo, tipo/);
    await draftWith([{ ...conf, kind: 'work' }], '450.00');

    const [pending] = await sql`insert into service_catalog_items (organization_id, code, description, unit_amount, unit, kind, vat_rate, vat_nature, created_by, updated_by)
      values (${A.org}, 'DA-INDICARE', 'Voce da indicare', '10', 'pezzo', 'product', 0, 'N2.2', ${A.user}, ${A.user}) returning id`;
    // Una voce da indicare può nascere solo prima della 0032: qui la si simula togliendo il tipo con il guardiano spento.
    await sql`alter table service_catalog_items disable trigger service_catalog_items_guard`;
    await sql`update service_catalog_items set kind = null where id = ${pending?.id as string}`;
    await sql`alter table service_catalog_items enable trigger service_catalog_items_guard`;
    const fromPending = { catalog_item_id: pending?.id as string, code: 'DA-INDICARE', description: 'Voce da indicare', quantity: '1', unit: 'pezzo', unit_amount: '10.00', line_amount: '10.00' };
    expect(await rejection(draftWith([{ ...fromPending, kind: 'work' }], '10.00'))).toMatch(/copia codice/);
    await draftWith([{ ...fromPending, kind: null }], '10.00');
  });

  it('in bozza il tipo di una riga di prima si indica, poi non torna nullo', async () => {
    const [free] = await sql`select id from proposal_items where proposal_id = ${legacy.draft} and catalog_item_id is null`;
    await sql`update proposal_items set kind = 'product' where id = ${free?.id as string}`;
    expect(await rejection(sql`update proposal_items set kind = null where id = ${free?.id as string}`)).toMatch(/non torna da indicare/);
    // Riga dal listino: il tipo, se scritto, è quello della voce (oggi `work`).
    const [fromCatalog] = await sql`select id from proposal_items where proposal_id = ${legacy.draft} and catalog_item_id is not null`;
    expect(await rejection(sql`update proposal_items set kind = 'product' where id = ${fromCatalog?.id as string}`)).toMatch(/copia codice/);
    await sql`update proposal_items set kind = 'work' where id = ${fromCatalog?.id as string}`;
  });

  it('versione non più in bozza: le righe non cambiano, tipo compreso (la 0032 non apre il contenuto)', async () => {
    const rows = await sql`select id from proposal_items where proposal_id = ${legacy.sent}`;
    for (const row of rows) {
      expect(await rejection(sql`update proposal_items set kind = 'work' where id = ${row.id as string}`)).toMatch(/non è più una bozza.*23514/);
    }
    expect(await rejection(sql`update proposals set amount = '1.00' where id = ${legacy.sent}`)).toMatch(/non è più una bozza/);
  });
});

describe('dati dei modelli', () => {
  it('il CTO riceve il tipo della riga, altrimenti quello attuale della voce, altrimenti unknown', async () => {
    const [pending] = await sql`select id from service_catalog_items where code = 'DA-INDICARE' and organization_id = ${A.org}`;
    await sql.begin(async (tx) => {
      const [max] = await tx`select coalesce(max(version), 0) + 1 as next from proposals where opportunity_id = ${legacy.opportunity}`;
      const [row] = await tx`insert into proposals (organization_id, opportunity_id, version, amount, vat_amount, gross_amount)
        values (${A.org}, ${legacy.opportunity}, ${max?.next as number}, '460.00', '0.00', '460.00') returning id`;
      await tx`insert into proposal_items (organization_id, proposal_id, position, catalog_item_id, code, description, quantity, unit, unit_amount, line_amount, kind, line_net_amount, vat_rate, vat_nature)
        values (${A.org}, ${row?.id as string}, 1, ${legacy.usedItem}, 'CONF', 'Configurazione', '1', 'giorno', '450.00', '450.00', 'work', '450.00', 0, 'N2.2'),
               (${A.org}, ${row?.id as string}, 2, ${pending?.id as string}, 'DA-INDICARE', 'Voce da indicare', '1', 'pezzo', '10.00', '10.00', null, '10.00', 0, 'N2.2')`;
    });
    // La voce della riga 1 cambia tipo dopo: la riga tiene la sua istantanea.
    await sql`update service_catalog_items set kind = 'product' where id = ${legacy.usedItem}`;
    const read = () => readOfferEstimateFacts(db, { organizationId: A.org, opportunityId: legacy.opportunity, now: new Date() });
    const before = await read();
    expect(before.schemaVersion).toBe(2);
    expect(before.offer?.items.map((item) => [item.code, item.kind])).toEqual([
      ['CONF', 'work'],
      ['DA-INDICARE', 'unknown'],
    ]);
    // Indicato il tipo della voce, la riga senza tipo ripiega su quello di oggi.
    await sql`update service_catalog_items set kind = 'product' where id = ${pending?.id as string}`;
    expect((await read()).offer?.items.map((item) => item.kind)).toEqual(['work', 'product']);
    await sql`update service_catalog_items set kind = 'work' where id = ${legacy.usedItem}`;
  });

  it('il CMO riceve il tipo delle voci del listino', async () => {
    const facts = await readOfferDraftFacts(db, { organizationId: A.org, opportunityId: legacy.opportunity, now: new Date() });
    expect(facts.schemaVersion).toBe(2);
    const kinds = Object.fromEntries(facts.catalog.items.map((item) => [item.code, item.kind]));
    expect(kinds).toMatchObject({ 'BANQ-PRO': 'product', CONF: 'work', 'DA-INDICARE': 'product' });
  });

  it('una voce ancora da indicare arriva al CMO come unknown', async () => {
    await sql`alter table service_catalog_items disable trigger service_catalog_items_guard`;
    await sql`update service_catalog_items set kind = null where code = 'BANQ-PRO' and organization_id = ${A.org}`;
    await sql`alter table service_catalog_items enable trigger service_catalog_items_guard`;
    const facts = await readOfferDraftFacts(db, { organizationId: A.org, opportunityId: legacy.opportunity, now: new Date() });
    expect(facts.catalog.items.find((item) => item.code === 'BANQ-PRO')?.kind).toBe('unknown');
  });
});
