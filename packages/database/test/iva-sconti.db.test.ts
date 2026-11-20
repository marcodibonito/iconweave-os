import { randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VAT_NATURES, VAT_RATES } from '@iconweave/contracts';
import { computeProposalAmounts, PROPOSAL_VAT_NATURES, PROPOSAL_VAT_RATES } from '@iconweave/core';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { migrationsFolder } from '../src/testing.js';

// Sconto per riga e IVA nelle offerte (migrazione 0035) su PostgreSQL reale. Il database nasce migrato fino alla 0034,
// riceve una voce, una bozza e una versione inviata «di prima», poi la 0035: le righe esistenti valgono sconto 0 e
// imponibile = importo di riga, senza aliquota; le versioni restano senza IVA. Le voci e le righe nuove dichiarano
// l'aliquota (natura con lo zero); il database ricontrolla imponibile, IVA per aliquota e totale con la stessa regola del
// codice (`computeProposalAmounts`), anche sui mezzi centesimi.

const adminUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://iconweave:iconweave@localhost:5432/iconweave';
const name = `iconweave_test_${randomBytes(6).toString('hex')}`;
let admin: postgres.Sql;
let sql: postgres.Sql;
let partialFolder: string;
const A = { org: '', user: '' };
const legacy = { item: '', opportunity: '', draft: '', sent: '' };
const catalog = { vat22: '', vat10: '', zero: '' };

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

const code = () => `V-${randomBytes(3).toString('hex').toUpperCase()}`;

async function catalogItem(vatRate: string | null, vatNature: string | null = null, kind = 'work'): Promise<string> {
  const [row] = await sql`insert into service_catalog_items (organization_id, code, description, unit_amount, unit, kind, vat_rate, vat_nature, created_by, updated_by)
    values (${A.org}, ${code()}, 'Voce', '100.00', 'ora', ${kind}, ${vatRate}, ${vatNature}, ${A.user}, ${A.user}) returning id`;
  return row?.id as string;
}

interface Line {
  quantity: string;
  unitAmount: string;
  discountPercent: string;
  vatRate: string;
  vatNature?: string | null;
}

/** Versione nuova con righe a mano; importi dal codice salvo `override`. */
async function version(lines: readonly Line[], override: { amount?: string; vatAmount?: string | null; grossAmount?: string | null; nets?: string[] } = {}) {
  const computed = computeProposalAmounts(lines);
  return sql.begin(async (tx) => {
    const [{ next }] = (await tx`select coalesce(max(version), 0) + 1 as next from proposals where opportunity_id = ${legacy.opportunity}`) as unknown as [{ next: number }];
    const vatAmount = override.vatAmount === undefined ? (computed.vat?.vatAmount ?? null) : override.vatAmount;
    const amount = override.amount ?? computed.total;
    const grossAmount = override.grossAmount === undefined ? (computed.vat?.grossAmount ?? null) : override.grossAmount;
    const [row] = await tx`insert into proposals (organization_id, opportunity_id, version, amount, vat_amount, gross_amount)
      values (${A.org}, ${legacy.opportunity}, ${next}, ${amount}, ${vatAmount}, ${grossAmount}) returning id`;
    for (const [index, line] of lines.entries()) {
      await tx`insert into proposal_items (organization_id, proposal_id, position, description, quantity, unit, unit_amount, line_amount, kind, discount_percent, line_net_amount, vat_rate, vat_nature)
        values (${A.org}, ${row?.id as string}, ${index + 1}, 'Riga', ${line.quantity}, 'ora', ${line.unitAmount}, ${computed.lines[index] as string}, 'work',
                ${line.discountPercent}, ${override.nets?.[index] ?? (computed.netLines[index] as string)}, ${line.vatRate}, ${line.vatNature ?? null})`;
    }
    return row?.id as string;
  });
}

beforeAll(async () => {
  admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  await admin.unsafe(`create database ${name}`);
  const target = new URL(adminUrl);
  target.pathname = `/${name}`;
  const url = target.toString();
  sql = postgres(url, { max: 1, onnotice: () => undefined });
  partialFolder = foldersUpTo('0034_offerta_pdf');
  await migrate(drizzle(sql), { migrationsFolder: partialFolder });

  const connection = createDatabase(url, { max: 2 });
  const seeded = await seedOwner(connection.db, { organizationName: 'Azienda A', email: 'a@example.test', fullName: 'A' });
  await connection.close();
  A.org = seeded.organizationId;
  A.user = seeded.userId;
  const [item] = await sql`insert into service_catalog_items (organization_id, code, description, unit_amount, unit, kind, created_by, updated_by)
    values (${A.org}, 'CONF', 'Configurazione', '450.00', 'giorno', 'work', ${A.user}, ${A.user}) returning id`;
  legacy.item = item?.id as string;
  const [client] = await sql`insert into clients (organization_id, kind, name) values (${A.org}, 'company', 'Sala Srl') returning id`;
  const [opportunity] = await sql`insert into opportunities (organization_id, client_id, title, stage)
    values (${A.org}, ${client?.id as string}, 'Banqueting', 'open') returning id`;
  legacy.opportunity = opportunity?.id as string;
  for (const [index, key] of [[1, 'draft'], [2, 'sent']] as const) {
    await sql.begin(async (tx) => {
      const [row] = await tx`insert into proposals (organization_id, opportunity_id, version, amount)
        values (${A.org}, ${legacy.opportunity}, ${index}, '1050.50') returning id`;
      legacy[key] = row?.id as string;
      await tx`insert into proposal_items (organization_id, proposal_id, position, catalog_item_id, code, description, quantity, unit, unit_amount, line_amount, kind)
        values (${A.org}, ${legacy[key]}, 1, ${legacy.item}, 'CONF', 'Configurazione', '2', 'giorno', '450.00', '900.00', 'work'),
               (${A.org}, ${legacy[key]}, 2, null, null, 'Supporto', '1.5', 'ora', '100.33', '150.50', 'work')`;
    });
  }
  await sql`update proposals set status = 'sent', sent_at = now() where id = ${legacy.sent}`;

  // La 0035 sui dati esistenti.
  await migrate(drizzle(sql), { migrationsFolder });
  catalog.vat22 = await catalogItem('22');
  catalog.vat10 = await catalogItem('10');
  catalog.zero = await catalogItem('0', 'N2.2');
});

afterAll(async () => {
  await sql?.end();
  await admin?.unsafe(`drop database if exists ${name} with (force)`);
  await admin?.end();
  if (partialFolder) rmSync(partialFolder, { recursive: true, force: true });
});

describe('migrazione 0035 sui dati esistenti', () => {
  it('righe di prima: sconto 0, imponibile = importo di riga, aliquota da indicare; versioni senza IVA', async () => {
    const rows = await sql`select discount_percent, line_net_amount, line_amount, vat_rate, vat_nature from proposal_items
      where organization_id = ${A.org} order by proposal_id, position`;
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row.discount_percent).toBe('0.00');
      expect(row.line_net_amount).toBe(row.line_amount);
      expect(row.vat_rate).toBeNull();
      expect(row.vat_nature).toBeNull();
    }
    const versions = await sql`select status, amount, vat_amount, gross_amount from proposals where organization_id = ${A.org} order by version`;
    expect(versions.map((row) => [row.status, row.amount, row.vat_amount, row.gross_amount])).toEqual([
      ['draft', '1050.50', null, null],
      ['sent', '1050.50', null, null],
    ]);
    const [voce] = await sql`select vat_rate from service_catalog_items where id = ${legacy.item}`;
    expect(voce?.vat_rate).toBeNull();
  });

  it('una versione inviata resta immutabile: righe, IVA e totale non si scrivono', async () => {
    expect(await rejection(sql`update proposal_items set vat_rate = 22 where proposal_id = ${legacy.sent}`)).toMatch(/non è più una bozza/);
    expect(await rejection(sql`update proposals set vat_amount = 0, gross_amount = amount where id = ${legacy.sent}`)).toMatch(/il contenuto non cambia/);
  });
});

describe('aliquota della voce del listino', () => {
  it('una voce nuova la dichiara; solo aliquote ammesse; natura con lo zero e solo con lo zero', async () => {
    expect(await rejection(catalogItem(null))).toMatch(/una voce nuova dichiara l'aliquota IVA.*23514/);
    expect(await rejection(catalogItem('21'))).toMatch(/service_catalog_items_vat_rate_ck/);
    expect(await rejection(catalogItem('0'))).toMatch(/service_catalog_items_vat_nature_ck/);
    expect(await rejection(catalogItem('0', 'N2'))).toMatch(/service_catalog_items_vat_nature_ck/);
    expect(await rejection(catalogItem('22', 'N4'))).toMatch(/service_catalog_items_vat_nature_ck/);
    for (const rate of ['22', '10', '5', '4']) await catalogItem(rate);
    for (const nature of VAT_NATURES) await catalogItem('0', nature);
  });

  it('si indica su una voce di prima e si cambia anche se usata; non torna da indicare', async () => {
    const id = await catalogItem('22');
    await sql`update service_catalog_items set vat_rate = 10 where id = ${id}`;
    await sql`update service_catalog_items set vat_rate = 0, vat_nature = 'N4' where id = ${id}`;
    expect(await rejection(sql`update service_catalog_items set vat_rate = null, vat_nature = null where id = ${id}`)).toMatch(
      /non torna da indicare.*23514/,
    );
    // La voce di prima è usata in due versioni: l'aliquota si indica lo stesso (le righe hanno la loro istantanea).
    await sql`update service_catalog_items set vat_rate = 22 where id = ${legacy.item}`;
    const [row] = await sql`select vat_rate from service_catalog_items where id = ${legacy.item}`;
    expect(row?.vat_rate).toBe('22.00');
  });
});

describe('righe nuove', () => {
  it('l’aliquota è obbligatoria; lo sconto tra 0 e 100; l’imponibile è quello della regola', async () => {
    const insertRow = (values: Record<string, unknown>) =>
      sql.begin(async (tx) => {
        const [{ next }] = (await tx`select coalesce(max(version), 0) + 1 as next from proposals where opportunity_id = ${legacy.opportunity}`) as unknown as [{ next: number }];
        const [row] = await tx`insert into proposals (organization_id, opportunity_id, version, amount) values (${A.org}, ${legacy.opportunity}, ${next}, ${String(values.line_net_amount ?? '100.00')}) returning id`;
        await tx`insert into proposal_items ${tx({
          organization_id: A.org,
          proposal_id: row?.id as string,
          position: 1,
          description: 'Riga',
          quantity: '1',
          unit: 'ora',
          unit_amount: '100.00',
          line_amount: '100.00',
          kind: 'work',
          line_net_amount: '100.00',
          ...values,
        } as never)}`;
      });
    expect(await rejection(insertRow({}))).toMatch(/una riga nuova ha l'aliquota IVA.*23514/);
    expect(await rejection(insertRow({ vat_rate: 21 }))).toMatch(/proposal_items_vat_rate_ck/);
    expect(await rejection(insertRow({ vat_rate: 0 }))).toMatch(/proposal_items_vat_nature_ck/);
    expect(await rejection(insertRow({ vat_rate: 22, discount_percent: '100.01', line_net_amount: '0.00' }))).toMatch(
      /proposal_items_discount_percent_ck/,
    );
    expect(await rejection(insertRow({ vat_rate: 22, discount_percent: '10', line_net_amount: '91.00' }))).toMatch(
      /proposal_items_line_net_amount_ck/,
    );
    // Senza IVA sulla versione l'IVA manca: rifiutata a fine transazione.
    expect(await rejection(insertRow({ vat_rate: 22 }))).toMatch(/IVA per aliquota 22\.00 su una versione che ne dichiara nessuna/);
  });

  it('una riga dal listino copia aliquota e natura della voce', async () => {
    const fromCatalog = (itemId: string, vatRate: number | null, vatNature: string | null) =>
      sql.begin(async (tx) => {
        const [{ next }] = (await tx`select coalesce(max(version), 0) + 1 as next from proposals where opportunity_id = ${legacy.opportunity}`) as unknown as [{ next: number }];
        const [row] = await tx`insert into proposals (organization_id, opportunity_id, version, amount, vat_amount, gross_amount)
          values (${A.org}, ${legacy.opportunity}, ${next}, '100.00', ${vatRate === 22 ? '22.00' : '0.00'}, ${vatRate === 22 ? '122.00' : '100.00'}) returning id`;
        const [item] = await tx`select code, description from service_catalog_items where id = ${itemId}`;
        await tx`insert into proposal_items (organization_id, proposal_id, position, catalog_item_id, code, description, quantity, unit, unit_amount, line_amount, kind, line_net_amount, vat_rate, vat_nature)
          values (${A.org}, ${row?.id as string}, 1, ${itemId}, ${item?.code as string}, ${item?.description as string}, '1', 'ora', '100.00', '100.00', 'work', '100.00', ${vatRate}, ${vatNature})`;
      });
    await fromCatalog(catalog.vat22, 22, null);
    await fromCatalog(catalog.zero, 0, 'N2.2');
    expect(await rejection(fromCatalog(catalog.vat22, 10, null))).toMatch(/copia codice, descrizione, unità, importo, tipo, aliquota e natura/);
    expect(await rejection(fromCatalog(catalog.zero, 0, 'N4'))).toMatch(/copia codice, descrizione, unità, importo, tipo, aliquota e natura/);
  });
});

describe('IVA e totale della versione a fine transazione', () => {
  it('la stessa regola del codice: imponibili per aliquota e natura, IVA half-up per gruppo', async () => {
    await version([
      { quantity: '2', unitAmount: '400', discountPercent: '10', vatRate: '10' },
      { quantity: '1', unitAmount: '1000', discountPercent: '0', vatRate: '22' },
      { quantity: '3', unitAmount: '33.33', discountPercent: '15', vatRate: '22' },
      { quantity: '1', unitAmount: '300', discountPercent: '0', vatRate: '0', vatNature: 'N4' },
      { quantity: '1', unitAmount: '200', discountPercent: '0', vatRate: '0', vatNature: 'N2.2' },
    ]);
    // Mezzi centesimi: 3 × 0,07 al 22% ⇒ 0,05 sul totale (riga per riga sarebbe 0,06).
    await version(Array.from({ length: 3 }, () => ({ quantity: '1', unitAmount: '0.07', discountPercent: '0', vatRate: '22' })));
    await version([{ quantity: '1', unitAmount: '0.25', discountPercent: '0', vatRate: '22' }]);
    await version([{ quantity: '1', unitAmount: '0.05', discountPercent: '50', vatRate: '10' }]);
    await version([{ quantity: '1', unitAmount: '10', discountPercent: '100', vatRate: '22' }]);
  });

  it('casi a caso: ciò che calcola il codice il database lo accetta, un centesimo in più no', async () => {
    let seed = 7;
    const next = (max: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % max;
    };
    for (let round = 0; round < 25; round += 1) {
      const lines: Line[] = Array.from({ length: 1 + next(5) }, () => {
        const rate = PROPOSAL_VAT_RATES[next(PROPOSAL_VAT_RATES.length)] as string;
        return {
          quantity: `${1 + next(20)}.${String(next(100)).padStart(2, '0')}`,
          unitAmount: `${next(5000)}.${String(next(100)).padStart(2, '0')}`,
          discountPercent: `${next(101)}.${next(2) === 0 ? '00' : String(next(100)).padStart(2, '0')}`.replace(/^100\.\d+$/, '100.00'),
          vatRate: rate,
          vatNature: rate === '0' ? (PROPOSAL_VAT_NATURES[next(PROPOSAL_VAT_NATURES.length)] as string) : null,
        };
      });
      await version(lines);
      const computed = computeProposalAmounts(lines);
      const vat = computed.vat?.vatAmount as string;
      const plusCent = (value: string) => (Math.round(Number(value) * 100) + 1) / 100;
      expect(await rejection(version(lines, { vatAmount: plusCent(vat).toFixed(2), grossAmount: plusCent(computed.vat?.grossAmount as string).toFixed(2) }))).toMatch(
        /proposals_items_total: IVA per aliquota/,
      );
    }
  });

  it('IVA mancante, IVA su una versione senza righe, totale diverso da imponibile + IVA, imponibile diverso dalle righe', async () => {
    const lines: Line[] = [{ quantity: '1', unitAmount: '100', discountPercent: '0', vatRate: '22' }];
    expect(await rejection(version(lines, { vatAmount: null, grossAmount: null }))).toMatch(/su una versione che ne dichiara nessuna/);
    expect(await rejection(version(lines, { grossAmount: '122.01' }))).toMatch(/proposals_vat_ck/);
    expect(await rejection(version(lines, { amount: '100.01', grossAmount: '122.01' }))).toMatch(/le righe sommano 100\.00/);
    const empty = sql.begin(async (tx) => {
      const [{ next }] = (await tx`select coalesce(max(version), 0) + 1 as next from proposals where opportunity_id = ${legacy.opportunity}`) as unknown as [{ next: number }];
      await tx`insert into proposals (organization_id, opportunity_id, version, amount, vat_amount, gross_amount)
        values (${A.org}, ${legacy.opportunity}, ${next}, '100.00', '22.00', '122.00')`;
    });
    expect(await rejection(empty)).toMatch(/IVA indicata su una versione senza l'aliquota di ogni riga/);
  });

  it('una versione con IVA, inviata, non cambia più', async () => {
    const id = await version([{ quantity: '1', unitAmount: '100', discountPercent: '0', vatRate: '22' }]);
    await sql`update proposals set status = 'sent', sent_at = now() where id = ${id}`;
    expect(await rejection(sql`update proposals set vat_amount = 0, gross_amount = amount where id = ${id}`)).toMatch(/il contenuto non cambia/);
    expect(await rejection(sql`update proposal_items set discount_percent = 0 where proposal_id = ${id}`)).toMatch(/non è più una bozza/);
  });
});

describe('elenchi chiusi allineati', () => {
  it('aliquote e nature uguali in core, contratti e database', async () => {
    expect([...VAT_RATES]).toEqual([...PROPOSAL_VAT_RATES]);
    expect([...VAT_NATURES]).toEqual([...PROPOSAL_VAT_NATURES]);
    const [check] = await sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'proposal_items_vat_nature_ck'`;
    for (const nature of VAT_NATURES) expect(check?.def as string).toContain(`'${nature}'::text`);
    expect((check?.def as string).match(/'N[\d.]+'::text/g)).toHaveLength(VAT_NATURES.length);
  });
});
