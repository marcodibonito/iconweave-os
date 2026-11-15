import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';
import { seedGraph } from './fixture.js';

// Tipo del fornitore (migrazione 0015), su PostgreSQL reale: un agente di vendita torna fornitore semplice solo se non
// ha nulla che appartiene a un agente (accordi, righe di provvigione, pagamenti, trattative seguite); accordi, righe,
// pagamenti e trattative nascono solo su un agente di vendita. Da fornitore ad agente si passa sempre.

let testDb: TestDatabase;
let sql: postgres.Sql;
let other: postgres.Sql;
let org: string;
let client: string;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  other = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  [{ id: org }] = await sql`insert into organizations (name) values ('Prova') returning id`;
  [{ id: client }] = await sql`insert into clients (organization_id, kind, name) values (${org}, 'company', 'Cliente') returning id`;
});

afterAll(async () => {
  await other?.end();
  await sql?.end();
  await testDb?.drop();
});

async function supplier(kind: 'supplier' | 'sales_agent'): Promise<string> {
  const [row] = await sql`insert into suppliers (organization_id, kind, name) values (${org}, ${kind}, 'S') returning id`;
  return row?.id as string;
}

const agreement = (executor: postgres.Sql | postgres.TransactionSql, agent: string) => executor`
  insert into commission_agreements (organization_id, supplier_id, scope, client_id, base, rate_percent, valid_from)
  values (${org}, ${agent}, 'client_invoices', ${client}, 'invoiced', 10, '2026-01-01') returning id`;

const opportunity = (agent: string) => sql`
  insert into opportunities (organization_id, client_id, sales_agent_id, title)
  values (${org}, ${client}, ${agent}, 'Trattativa') returning id`;

const setKind = (id: string, kind: string) => sql`update suppliers set kind = ${kind} where id = ${id}`;
const kindOf = async (id: string) => (await sql`select kind from suppliers where id = ${id}`)[0]?.kind as string;

describe('cambio di tipo', () => {
  it('da fornitore ad agente: sempre; agente senza nulla ⇒ di nuovo fornitore', async () => {
    const id = await supplier('supplier');
    await setKind(id, 'sales_agent');
    expect(await kindOf(id)).toBe('sales_agent');
    await setKind(id, 'supplier');
    expect(await kindOf(id)).toBe('supplier');
  });

  it('agente con un accordo (anche chiuso) ⇒ resta agente; gli altri campi si modificano', async () => {
    const agent = await supplier('sales_agent');
    const [created] = await agreement(sql, agent);
    await expect(setKind(agent, 'supplier')).rejects.toThrow(/suppliers_kind_guard/);
    await sql`update commission_agreements set status = 'ended', valid_to = '2026-06-30' where id = ${created?.id as string}`;
    await expect(setKind(agent, 'supplier')).rejects.toThrow(/suppliers_kind_guard/);
    await sql`update suppliers set name = 'Rinominato', status = 'inactive' where id = ${agent}`;
    expect(await kindOf(agent)).toBe('sales_agent');
  });

  it('agente con una trattativa seguita ⇒ resta agente', async () => {
    const agent = await supplier('sales_agent');
    await opportunity(agent);
    await expect(setKind(agent, 'supplier')).rejects.toThrow(/suppliers_kind_guard/);
  });

  it('agente con righe di provvigione, storni e pagamenti ⇒ resta agente; fatture e abbonamenti non contano', async () => {
    const graph = await seedGraph(sql, 'Grafo');
    const agent = graph.suppliers as string;
    await expect(sql`update suppliers set kind = 'supplier' where id = ${agent}`).rejects.toThrow(/suppliers_kind_guard/);
    // un altro agente con solo fatture ricevute e un abbonamento acquistato: torna fornitore
    const [{ id: plain }] = await sql`
      insert into suppliers (organization_id, kind, name) values (${graph.organizations ?? null}, 'sales_agent', 'Solo fatture')
      returning id`;
    await sql`
      insert into invoices (organization_id, direction, fic_document_id, number, issue_date, supplier_id, net_amount,
        vat_amount, total_amount, source_hash)
      values (${graph.organizations ?? null}, 'received', 'R-9', '9', '2026-11-01', ${plain}, 10, 0, 10, 'h')`;
    await sql`
      insert into subscriptions (organization_id, direction, supplier_id, service_name, period, amount, starts_on,
        next_renewal_on)
      values (${graph.organizations ?? null}, 'purchased', ${plain}, 'Servizio', 'monthly', 10, '2026-11-01', '2026-12-01')`;
    await sql`update suppliers set kind = 'supplier' where id = ${plain}`;
    expect(await kindOf(plain)).toBe('supplier');
  });
});

describe('solo su un agente di vendita', () => {
  it('accordo, trattativa con agente e riga di provvigione su un fornitore semplice ⇒ rifiutati', async () => {
    const plain = await supplier('supplier');
    await expect(agreement(sql, plain)).rejects.toThrow(/sales_agent_required/);
    await expect(opportunity(plain)).rejects.toThrow(/sales_agent_required/);
    const agent = await supplier('sales_agent');
    const [created] = await opportunity(agent);
    // spostare la trattativa su un fornitore semplice: rifiutato; toglierla dall'agente: ammesso
    await expect(sql`update opportunities set sales_agent_id = ${plain} where id = ${created?.id as string}`).rejects.toThrow(
      /sales_agent_required/,
    );
    await sql`update opportunities set sales_agent_id = null where id = ${created?.id as string}`;
    // riga di provvigione su un fornitore semplice (accordo dell'agente): rifiutata
    const [agreed] = await agreement(sql, agent);
    const [invoice] = await sql`
      insert into invoices (organization_id, direction, fic_document_id, number, issue_date, client_id, net_amount,
        vat_amount, total_amount, source_hash)
      values (${org}, 'issued', 'E-1', '1', '2026-03-01', ${client}, 1000, 220, 1220, 'h') returning id`;
    await expect(sql`
      insert into commissions (organization_id, agreement_id, supplier_id, kind, invoice_id, base_amount, amount, accrued_on)
      values (${org}, ${agreed?.id as string}, ${plain}, 'accrual', ${invoice?.id as string}, 1000, 100, '2026-03-01')`).rejects.toThrow(
      /sales_agent_required/,
    );
  });

  it('riferimento a un fornitore di un\'altra azienda: lo ferma la chiave esterna, non questa regola', async () => {
    const [{ id: otherOrg }] = await sql`insert into organizations (name) values ('Altra') returning id`;
    const [{ id: foreign }] = await sql`
      insert into suppliers (organization_id, kind, name) values (${otherOrg}, 'supplier', 'Altrove') returning id`;
    await expect(agreement(sql, foreign)).rejects.toThrow(/commission_agreements_supplier_id_fkey/);
  });
});

describe('concorrenza', () => {
  it('accordo in corso di inserimento: il cambio di tipo aspetta e, dopo il commit, è rifiutato', async () => {
    const agent = await supplier('sales_agent');
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let inserted!: () => void;
    const ready = new Promise<void>((resolve) => {
      inserted = resolve;
    });
    const creation = other.begin(async (tx) => {
      await agreement(tx, agent);
      inserted();
      await hold;
    });
    await ready;
    const change = setKind(agent, 'supplier').then(
      () => 'cambiato',
      (error: Error) => error.message,
    );
    // il cambio resta in attesa del lucchetto preso dall'inserimento
    let early: unknown;
    try {
      early = await Promise.race([change, new Promise((resolve) => setTimeout(() => resolve('in attesa'), 300))]);
    } finally {
      release();
      await creation;
    }
    expect(early).toBe('in attesa');
    expect(await change).toMatch(/suppliers_kind_guard/);
    expect(await kindOf(agent)).toBe('sales_agent');
  });

  it('cambio di tipo in corso: l\'accordo aspetta e, dopo il commit, è rifiutato', async () => {
    const agent = await supplier('sales_agent');
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let changed!: () => void;
    const ready = new Promise<void>((resolve) => {
      changed = resolve;
    });
    const change = other.begin(async (tx) => {
      await tx`update suppliers set kind = 'supplier' where id = ${agent}`;
      changed();
      await hold;
    });
    await ready;
    const creation = agreement(sql, agent).then(
      () => 'creato',
      (error: Error) => error.message,
    );
    let early: unknown;
    try {
      early = await Promise.race([creation, new Promise((resolve) => setTimeout(() => resolve('in attesa'), 300))]);
    } finally {
      release();
      await change;
    }
    expect(early).toBe('in attesa');
    expect(await creation).toMatch(/sales_agent_required/);
    expect((await sql`select count(*)::int as n from commission_agreements where supplier_id = ${agent}`)[0]?.n).toBe(0);
  });
});
