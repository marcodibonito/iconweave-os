import { createHash, randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';
import { type Graph, seedGraph } from './fixture.js';

// Isolamento tra aziende nel database (migrazione 0003): ogni riferimento è una chiave esterna composta
// (organization_id, <colonna>), quindi un record non può puntare a un record di un'altra azienda.

let testDb: TestDatabase;
let sql: postgres.Sql;
let a: Graph;
let b: Graph;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  a = await seedGraph(sql, 'Azienda A');
  b = await seedGraph(sql, 'Azienda B');
  // Le provvigioni non si modificano liberamente (trigger della 0009: accordi con righe fissi, importi e origine
  // fissi, pagamenti in sola aggiunta, esami chiusi finali; provati in provvigioni.db.test.ts). Qui si prova solo la
  // chiave esterna composta: i trigger scritti da noi si spengono in questo database usa e getta; restano attivi
  // quelli interni delle chiavi esterne.
  const guarded = [
    'commission_agreements',
    'commissions',
    'commission_payments',
    'commission_payment_items',
    'commission_credit_note_reviews',
    'mail_runs',
    'mail_lead_candidates',
    // 0029: la versione di un'offerta è fissa (guardiano); qui serve cambiarla per la prova.
    'proposals',
  ];
  for (const table of guarded) {
    await sql`alter table ${sql(table)} disable trigger user`;
  }
  // versione diversa da quella di B: il vincolo (opportunity_id, version) non interferisce con la prova
  await sql`update proposals set version = 2 where id = ${a.proposals ?? null}`;
});

afterAll(async () => {
  await sql?.end();
  await testDb?.drop();
});

const id = (graph: Graph, key: string): string => {
  const value = graph[key];
  if (!value) throw new Error(`manca ${key} nel grafo di prova`);
  return value;
};

/** [tabella, chiave della riga in A, colonna, chiave del record di B a cui puntare] */
const references: Array<[string, string, string, string]> = [
  ['client_contacts', 'client_contacts', 'client_id', 'clients'],
  ['leads', 'leads', 'client_id', 'clients'],
  ['opportunities', 'opportunities', 'client_id', 'clients'],
  ['opportunities', 'opportunities', 'lead_id', 'leads'],
  ['opportunities', 'opportunities', 'sales_agent_id', 'suppliers'],
  ['proposals', 'proposals', 'opportunity_id', 'opportunities'],
  ['contracts', 'contracts', 'client_id', 'clients'],
  ['contracts', 'contracts', 'proposal_id', 'proposals'],
  ['subscriptions', 'subscriptions.sold', 'client_id', 'clients'],
  ['subscriptions', 'subscriptions.sold', 'contract_id', 'contracts'],
  ['subscriptions', 'subscriptions.purchased', 'supplier_id', 'suppliers'],
  ['invoices', 'invoices.issued', 'client_id', 'clients'],
  ['invoices', 'invoices.issued', 'contract_id', 'contracts'],
  ['invoices', 'invoices.issued', 'subscription_id', 'subscriptions.sold'],
  ['invoices', 'invoices.received', 'supplier_id', 'suppliers'],
  ['invoice_payments', 'invoice_payments', 'invoice_id', 'invoices.issued'],
  ['commission_agreements', 'commission_agreements', 'supplier_id', 'suppliers'],
  ['commission_agreements', 'commission_agreements', 'contract_id', 'contracts'],
  ['commission_agreements', 'commission_agreements', 'subscription_id', 'subscriptions.sold'],
  ['commission_agreements', 'commission_agreements', 'client_id', 'clients'],
  ['commissions', 'commissions.accrual', 'agreement_id', 'commission_agreements'],
  ['commissions', 'commissions.accrual', 'supplier_id', 'suppliers'],
  ['commissions', 'commissions.accrual', 'invoice_id', 'invoices.issued'],
  ['commissions', 'commissions.accrual', 'invoice_payment_id', 'invoice_payments'],
  ['commissions', 'commissions.accrual', 'contract_id', 'contracts'],
  // la riga di B che non è ancora stornata: lo storno unico per riga non interferisce
  ['commissions', 'commissions.reversal', 'reverses_id', 'commissions.reversal'],
  ['commissions', 'commissions.reversal', 'credit_note_review_id', 'commission_credit_note_reviews'],
  ['commissions', 'commissions.contract', 'payable_declared_by', 'users'],
  ['commission_credit_note_reviews', 'commission_credit_note_reviews', 'credit_note_id', 'invoices.credit_note'],
  ['commission_credit_note_reviews', 'commission_credit_note_reviews', 'client_id', 'clients'],
  ['commission_credit_note_reviews', 'commission_credit_note_reviews', 'closed_by', 'users'],
  ['commission_payments', 'commission_payments', 'supplier_id', 'suppliers'],
  ['commission_payments', 'commission_payments', 'supplier_invoice_id', 'invoices.received'],
  ['commission_payments', 'commission_payments', 'invoice_payment_id', 'invoice_payments'],
  ['commission_payments', 'commission_payments', 'confirmed_by', 'users'],
  ['deadlines', 'deadlines', 'owner_user_id', 'users'],
  ['deadlines', 'deadlines', 'closed_by', 'users'],
  ['tax_payments', 'tax_payments', 'confirmed_by', 'users'],
  ['owner_sessions', 'owner_sessions', 'user_id', 'users'],
  ['mail_runs', 'mail_runs', 'requested_by', 'users'],
  ['mail_lead_candidates', 'mail_lead_candidates', 'run_id', 'mail_runs'],
  ['mail_lead_candidates', 'mail_lead_candidates', 'lead_id', 'leads'],
  ['mail_lead_candidates', 'mail_lead_candidates', 'decided_by', 'users'],
];

describe('riferimenti tra aziende', () => {
  it('dentro la stessa azienda ogni riferimento vale (il grafo di prova è stato inserito)', () => {
    expect(Object.keys(a)).toHaveLength(Object.keys(b).length);
  });

  it.each(references)('%s (%s).%s non può puntare a un record di un\'altra azienda', async (table, row, column, target) => {
    await expect(
      sql`update ${sql(table)} set ${sql(column)} = ${id(b, target)} where id = ${id(a, row)}`,
    ).rejects.toMatchObject({ code: '23503', constraint_name: `${table}_${column}_fkey` });
  });

  it.each([['payment_id', 'commission_payments'], ['commission_id', 'commissions.accrual']] as const)(
    'commission_payment_items.%s non può puntare a un record di un\'altra azienda',
    async (column, target) => {
      await expect(
        sql`update commission_payment_items set ${sql(column)} = ${id(b, target)}
            where organization_id = ${id(a, 'organizations')}`,
      ).rejects.toMatchObject({ code: '23503', constraint_name: `commission_payment_items_${column}_fkey` });
    },
  );

  it('commission_payment_items porta l\'azienda: obbligatoria', async () => {
    await expect(
      sql`insert into commission_payment_items (payment_id, commission_id, amount)
          values (${id(a, 'commission_payments')}, ${id(a, 'commissions.reversal')}, 1)`,
    ).rejects.toMatchObject({ code: '23502' });
  });

  it('owner_totp_state.user_id non può puntare a un utente di un\'altra azienda', async () => {
    await expect(
      sql`insert into owner_totp_state (user_id, organization_id, last_used_step)
          values (${id(b, 'users')}, ${id(a, 'organizations')}, 1)`,
    ).rejects.toMatchObject({ code: '23503', constraint_name: 'owner_totp_state_user_id_fkey' });
    await sql`insert into owner_totp_state (user_id, organization_id, last_used_step)
              values (${id(a, 'users')}, ${id(a, 'organizations')}, 1)`;
  });

  it.each(['user_id', 'session_id'] as const)('owner_login_failures.%s non può puntare a un record di un\'altra azienda', async (column) => {
    const row = {
      organization_id: id(a, 'organizations'),
      user_id: column === 'user_id' ? id(b, 'users') : id(a, 'users'),
      session_id: column === 'session_id' ? id(b, 'owner_sessions') : id(a, 'owner_sessions'),
    };
    await expect(sql`insert into owner_login_failures ${sql(row)}`).rejects.toMatchObject({
      code: '23503',
      constraint_name: `owner_login_failures_${column}_fkey`,
    });
  });

  it('un riferimento facoltativo assente resta ammesso', async () => {
    await sql`update opportunities set lead_id = null, sales_agent_id = null where id = ${id(a, 'opportunities')}`;
    const [row] = await sql`select lead_id from opportunities where id = ${id(a, 'opportunities')}`;
    expect(row?.lead_id).toBeNull();
  });

  it('un riferimento a un record inesistente resta rifiutato', async () => {
    await expect(
      sql`update leads set client_id = ${crypto.randomUUID()} where id = ${id(a, 'leads')}`,
    ).rejects.toMatchObject({ code: '23503', constraint_name: 'leads_client_id_fkey' });
  });

  it('nessuna chiave esterna semplice resta accanto a quelle composte (tranne verso organizations e worker_instances)', async () => {
    // worker_instances (0063) è del sistema, non di un'azienda: un processo del worker lavora per tutte le aziende.
    const rows = await sql`
      select conrelid::regclass::text as tbl, conname from pg_constraint
      where contype = 'f' and connamespace = 'public'::regnamespace
        and confrelid not in ('organizations'::regclass, 'worker_instances'::regclass) and array_length(conkey, 1) = 1`;
    expect(rows).toEqual([]);
  });

  it('una sessione nuova con l\'utente giusto è ammessa', async () => {
    await sql`
      insert into owner_sessions (organization_id, user_id, token_hash, expires_at)
      values (${id(b, 'organizations')}, ${id(b, 'users')}, ${createHash('sha256').update(randomBytes(8)).digest('hex')},
              ${new Date(Date.now() + 600_000)})`;
  });
});
