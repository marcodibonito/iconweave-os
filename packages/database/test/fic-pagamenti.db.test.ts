import { randomBytes, randomUUID } from 'node:crypto';
import { FIC_PAYMENT_OPERATIONS, FIC_PAYMENT_PRECONDITION_CODES, ficPaymentPayload } from '@iconweave/contracts';
import { payloadHash } from '@iconweave/core';
import { sql as dsql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkFicPaymentUpdate,
  createDatabase,
  readActiveFicPaymentUpdate,
  readFicPaymentAccounts,
  readFicPaymentInstallment,
  readFicPaymentMatch,
  saveFicPaymentAccounts,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Incassi, pagamenti e storni su Fatture in Cloud (migrazione 0056), su PostgreSQL reale: conti di pagamento letti da
// Fatture in Cloud (mai cancellati, identificativo fisso), collegamento dei conti bancari nella stessa azienda,
// richieste nate solo con il consenso in attesa della stessa azione e con il payload esatto, rata aperta, al più una
// richiesta attiva per rata, richieste immutabili, rata locale aggiornata solo quando la scrittura è COMPLETED e
// condizione del Gateway. Dati inventati.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: ReturnType<typeof createDatabase>['db'];
let closeDb: () => Promise<void>;

interface Org {
  org: string;
  user: string;
  cfo: string;
  cmo: string;
  client: string;
  supplier: string;
  bank: string;
  ficAccount: string;
  ficAccountRef: string;
  profile: string;
}
const A = {} as Org;
const B = {} as Org;
const hex = () => randomBytes(32).toString('hex');
const digits = () => String(Math.floor(Math.random() * 1e12) + 1);

async function seed(t: Org, name: string) {
  const seeded = await seedOwner(db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
  t.org = seeded.organizationId;
  t.user = seeded.userId;
  const agents = await sql`select id, key from agents where organization_id = ${t.org}`;
  t.cfo = agents.find((r) => r.key === 'cfo')?.id as string;
  t.cmo = agents.find((r) => r.key === 'cmo')?.id as string;
  [{ id: t.client }] = await sql`insert into clients (organization_id, kind, name) values (${t.org}, 'company', 'Cliente') returning id`;
  [{ id: t.supplier }] = await sql`insert into suppliers (organization_id, kind, name) values (${t.org}, 'supplier', 'Fornitore') returning id`;
  [{ id: t.bank }] = await sql`
    insert into bank_accounts (organization_id, name, iban, created_by)
    values (${t.org}, 'Conto', ${name === 'A' ? 'IT60X0542811101000000123456' : 'IT02A0301503200000003517230'}, ${t.user}) returning id`;
  t.ficAccountRef = digits();
  [{ id: t.ficAccount }] = await sql`
    insert into fic_payment_accounts (organization_id, fic_account_id, name, type) values (${t.org}, ${t.ficAccountRef}, 'Banca', 'standard') returning id`;
  const config = {
    format: 'csv', delimiter: ',', encoding: 'utf-8', headerRow: 1, skipTop: 0, skipBottom: 0, dateFormat: 'dd/mm/yyyy',
    decimalSeparator: ',', thousandsSeparator: '.',
    columns: { bookingDate: { kind: 'header', header: 'Data' }, valueDate: null, amount: { mode: 'single', amount: { kind: 'header', header: 'Importo' } }, description: null, counterparty: null, reference: null },
  };
  [{ id: t.profile }] = await sql`
    insert into bank_import_profiles (organization_id, account_id, format, version, config, created_by)
    values (${t.org}, ${t.bank}, 'csv', 1, ${sql.json(config as postgres.JSONValue)}, ${t.user}) returning id`;
}

/** Documento con una rata (o più); restituisce documento e rate con i loro identificativi remoti. */
async function document(t: Org, options: { direction?: 'issued' | 'received'; amounts?: string[]; status?: string; dueDate?: string | null } = {}) {
  const direction = options.direction ?? 'issued';
  const ficDocumentId = digits();
  const [invoice] = await sql`
    insert into invoices ${sql({
      organization_id: t.org,
      direction,
      fic_document_id: ficDocumentId,
      number: `F${randomBytes(2).toString('hex')}`,
      issue_date: '2026-10-01',
      client_id: direction === 'issued' ? t.client : null,
      supplier_id: direction === 'received' ? t.supplier : null,
      net_amount: '100',
      vat_amount: '22',
      total_amount: '122',
      source_hash: 'h',
    } as never)} returning id`;
  const rates: Array<{ id: string; ref: string; amount: string }> = [];
  for (const amount of options.amounts ?? ['122.00']) {
    const ref = digits();
    const status = options.status ?? 'not_paid';
    const [row] = await sql`
      insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, paid_on, source_hash)
      values (${t.org}, ${invoice?.id}, ${ref}, ${options.dueDate === undefined ? '2026-11-01' : options.dueDate}, ${amount}, ${status},
        ${status === 'paid' ? '2026-10-15' : null}, 'h') returning id`;
    rates.push({ id: row?.id as string, ref, amount });
  }
  return { invoice: invoice?.id as string, ficDocumentId, rates, direction };
}

type Doc = Awaited<ReturnType<typeof document>>;

interface Prepare {
  action?: 'paid' | 'reversed';
  rate?: number;
  paidOn?: string;
  origin?: 'manual' | 'match';
  matchId?: string | null;
  agent?: string;
  approvalStatus?: string;
  payload?: Record<string, unknown>;
  row?: Record<string, unknown>;
}

/** Consenso in attesa e richiesta nella stessa transazione, come l'API. */
async function prepare(t: Org, doc: Doc, options: Prepare = {}) {
  const action = options.action ?? 'paid';
  const rate = doc.rates[options.rate ?? 0];
  if (!rate) throw new Error('rata mancante');
  const id = randomUUID();
  const logical = `fic:payment:${id}`;
  const [due] = await sql`select due_date::text as due from invoice_payments where id = ${rate.id}`;
  const payload =
    options.payload ??
    ficPaymentPayload({
      documentId: doc.ficDocumentId,
      paymentId: rate.ref,
      action,
      amount: rate.amount,
      dueDate: (due?.due as string | null) ?? null,
      paidDate: action === 'paid' ? (options.paidOn ?? '2026-10-20') : null,
      paymentAccountId: action === 'paid' ? t.ficAccountRef : null,
    });
  const hash = payloadHash(payload);
  // un minuto prima: i passi dopo (decisione, registro) usano now() del database, che può essere indietro rispetto a Node
  const presentedAt = new Date(Date.now() - 60_000);
  return sql.begin(async (tx) => {
    const [a] = await tx`insert into approvals ${tx({
      organization_id: t.org,
      logical_action_id: logical,
      idempotency_key: hex(),
      operation_type: FIC_PAYMENT_OPERATIONS[doc.direction],
      provider: 'fatture-in-cloud',
      agent_id: options.agent ?? t.cfo,
      payload: tx.json(payload as postgres.JSONValue),
      payload_hash: hash,
      risk_level: 'L2',
      policy_version: 1,
      max_cost_cents: 0,
      // stesso istante per richiesta e presentazione: l'orologio di Node e quello del database possono differire
      requested_at: presentedAt,
      presented_at: presentedAt,
      presentation: 'urgent',
    })} returning id`;
    const approvalId = a?.id as string;
    await tx`insert into invoice_payment_updates ${tx({
      id,
      organization_id: t.org,
      invoice_id: doc.invoice,
      invoice_payment_id: rate.id,
      direction: doc.direction,
      operation_type: FIC_PAYMENT_OPERATIONS[doc.direction],
      action,
      paid_on: action === 'paid' ? (options.paidOn ?? '2026-10-20') : null,
      fic_payment_account_id: action === 'paid' ? t.ficAccount : null,
      fic_account_ref: action === 'paid' ? t.ficAccountRef : null,
      origin: options.origin ?? 'manual',
      payment_match_id: options.matchId ?? null,
      fic_document_id: doc.ficDocumentId,
      fic_payment_id: rate.ref,
      amount: rate.amount,
      currency: 'EUR',
      due_date: (due?.due as string | null) ?? null,
      logical_action_id: logical,
      approval_id: approvalId,
      payload_hash: hash,
      created_by: t.user,
      ...options.row,
    } as never)}`;
    return { id, approvalId, logical, payload, rate };
  });
}

type Prepared = Awaited<ReturnType<typeof prepare>>;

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

const approve = (p: Prepared, t: Org) =>
  sql`update approvals set status = 'APPROVED', version = 2, decided_by = ${t.user}, decided_at = now(),
    expires_at = now() + interval '48 hours' where id = ${p.approvalId}`;

async function reserve(p: Prepared): Promise<string> {
  return sql.begin(async (tx) => {
    const [a] = await tx`select * from approvals where id = ${p.approvalId} for update`;
    const [row] = await tx`insert into external_action_ledger ${tx({
      organization_id: a?.organization_id,
      logical_action_id: a?.logical_action_id,
      idempotency_key: a?.idempotency_key,
      operation_type: a?.operation_type,
      provider: a?.provider,
      agent_id: a?.agent_id,
      payload: tx.json(a?.payload),
      payload_hash: a?.payload_hash,
      risk_level: 'L2',
      policy_version: 1,
      approval_id: p.approvalId,
    })} returning id`;
    await tx`update approvals set status = 'CONSUMED', version = 3, consumed_at = now() where id = ${p.approvalId}`;
    return row?.id as string;
  });
}

const ledgerSet = (id: string, fields: Record<string, unknown>) => sql`update external_action_ledger set ${sql(fields as never)} where id = ${id}`;
const executing = { status: 'EXECUTING', lease_owner: 'w1', lease_expires_at: new Date(Date.now() + 60_000), attempt_count: 1 };
const rateRow = async (id: string) => {
  const [row] = await sql`select status, paid_on::text as paid_on, source_hash from invoice_payments where id = ${id}`;
  return row as { status: string; paid_on: string | null; source_hash: string };
};

async function movement(t: Org, amount: string, bookingDate = '2026-10-18'): Promise<string> {
  return sql.begin(async (tx) => {
    const [imp] = await tx`
      insert into bank_statement_imports (organization_id, account_id, file_name, file_sha256, statement_index, statement_count,
        period_from, period_to, entries_read, entries_new, entries_existing, pending_skipped, uploaded_by, format, profile_id)
      values (${t.org}, ${t.bank}, 'e.csv', ${hex()}, 0, 1, '2026-10-01', '2026-10-31', 1, 1, 0, 0, ${t.user}, 'csv', ${t.profile})
      returning id`;
    const [row] = await tx`
      insert into bank_transactions (organization_id, account_id, import_id, booking_date, amount, direction, dedup_key, entry_kind)
      values (${t.org}, ${t.bank}, ${imp?.id}, ${bookingDate}, ${amount}, ${amount.startsWith('-') ? 'outgoing' : 'incoming'},
        ${`hash:${hex()}`}, 'transaction')
      returning id`;
    return row?.id as string;
  });
}

const confirmMatch = (t: Org, tx: string, pay: string, amount: string) =>
  sql.begin(async (q) => {
    const [match] = await q`insert into payment_matches (organization_id, confirmed_by) values (${t.org}, ${t.user}) returning id`;
    await q`insert into payment_match_allocations (organization_id, match_id, bank_transaction_id, invoice_payment_id, amount, currency)
      values (${t.org}, ${match?.id}, ${tx}, ${pay}, ${amount}, 'EUR')`;
    return match?.id as string;
  });

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 2, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 2 });
  db = connection.db;
  closeDb = connection.close;
  await seed(A, 'A');
  await seed(B, 'B');
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

describe('migrazione 0056', () => {
  it('due tabelle nuove (74) e la colonna del collegamento', async () => {
    const [{ n }] = await sql`select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`;
    expect(n).toBeGreaterThanOrEqual(74);
    const [col] = await sql`select 1 as ok from information_schema.columns where table_name = 'bank_accounts' and column_name = 'fic_payment_account_id'`;
    expect(col?.ok).toBe(1);
  });
});

describe('conti di pagamento di Fatture in Cloud', () => {
  it('identificativo remoto di sole cifre, nome non vuoto, IBAN normalizzato', async () => {
    expect(await rejection(sql`insert into fic_payment_accounts (organization_id, fic_account_id, name) values (${A.org}, 'x1', 'Banca')`)).toContain(
      'fic_payment_accounts_remote_ck',
    );
    expect(await rejection(sql`insert into fic_payment_accounts (organization_id, fic_account_id, name) values (${A.org}, '7', ' ')`)).toContain(
      'fic_payment_accounts_name_ck',
    );
    expect(
      await rejection(sql`insert into fic_payment_accounts (organization_id, fic_account_id, name, iban) values (${A.org}, '8', 'B', 'it60 x054')`),
    ).toContain('fic_payment_accounts_iban_ck');
    expect(await rejection(sql`insert into fic_payment_accounts (organization_id, fic_account_id, name) values (${A.org}, ${A.ficAccountRef}, 'Doppio')`)).toContain(
      'fic_payment_accounts_remote_uq',
    );
  });

  it('mai cancellati; identificativo remoto e azienda fissi', async () => {
    expect(await rejection(sql`delete from fic_payment_accounts where id = ${A.ficAccount}`)).toContain('non si cancella');
    expect(await rejection(sql`update fic_payment_accounts set fic_account_id = '999' where id = ${A.ficAccount}`)).toContain('non cambiano');
    await sql`update fic_payment_accounts set name = 'Banca principale' where id = ${A.ficAccount}`;
  });

  it('saveFicPaymentAccounts inserisce, aggiorna e segna quelli che non tornano', async () => {
    const t = {} as Org;
    await seed(t, 'C');
    const seenAt = new Date('2026-11-20T10:00:00Z');
    const first = await saveFicPaymentAccounts(db, t.org, [
      { ficAccountId: t.ficAccountRef, name: 'Banca rinominata', type: 'bank', iban: 'IT60X0542811101000000123456' },
      { ficAccountId: '424242', name: 'Cassa', type: 'cash', iban: null },
    ], seenAt);
    expect(first).toEqual({ created: 1, updated: 1, missing: 0 });
    const second = await saveFicPaymentAccounts(db, t.org, [{ ficAccountId: '424242', name: 'Cassa', type: 'cash', iban: null }], new Date('2026-11-21T10:00:00Z'));
    expect(second).toEqual({ created: 0, updated: 1, missing: 1 });
    const rows = await readFicPaymentAccounts(db, t.org);
    expect(rows.map((row) => [row.ficAccountId, row.missingSince !== null])).toEqual([
      ['424242', false],
      [t.ficAccountRef, true],
    ]);
    // tornato nell'elenco: di nuovo presente
    await saveFicPaymentAccounts(db, t.org, [{ ficAccountId: t.ficAccountRef, name: 'Banca', type: 'bank', iban: null }], new Date());
    expect((await readFicPaymentAccounts(db, t.org)).find((row) => row.ficAccountId === t.ficAccountRef)?.missingSince).toBeNull();
  });

  it('un conto bancario si collega solo a un conto della stessa azienda', async () => {
    await sql`update bank_accounts set fic_payment_account_id = ${A.ficAccount} where id = ${A.bank}`;
    expect(await rejection(sql`update bank_accounts set fic_payment_account_id = ${B.ficAccount} where id = ${A.bank}`)).toContain(
      'bank_accounts_fic_payment_account_fkey',
    );
    await sql`update bank_accounts set fic_payment_account_id = null where id = ${A.bank}`;
  });
});

describe('richieste di registrazione', () => {
  it('nasce con il consenso in attesa e il payload esatto; mai modificata né cancellata', async () => {
    const doc = await document(A);
    const p = await prepare(A, doc);
    expect(await readActiveFicPaymentUpdate(db, A.org, p.rate.id)).toEqual({ id: p.id, approvalId: p.approvalId });
    expect(await rejection(sql`update invoice_payment_updates set note = 'x' where id = ${p.id}`)).toContain('non cambia');
    expect(await rejection(sql`delete from invoice_payment_updates where id = ${p.id}`)).toContain('non si cancella');
  });

  it('payload diverso, agente diverso o operazione del verso sbagliato ⇒ rifiutata', async () => {
    const doc = await document(A);
    const wrong = ficPaymentPayload({
      documentId: doc.ficDocumentId,
      paymentId: doc.rates[0]?.ref as string,
      action: 'paid',
      amount: '1.00',
      dueDate: '2026-11-01',
      paidDate: '2026-10-20',
      paymentAccountId: A.ficAccountRef,
    });
    expect(await rejection(prepare(A, doc, { payload: { ...wrong } }))).toContain('non corrisponde al consenso');
    expect(await rejection(prepare(A, doc, { agent: A.cmo }))).toContain('non corrisponde al consenso');
    expect(await rejection(prepare(A, doc, { row: { direction: 'received' } }))).toContain('invoice_payment_updates_direction_ck');
    expect(await rejection(prepare(A, doc, { row: { paid_on: null } }))).toContain('invoice_payment_updates_action_ck');
  });

  it('storno senza data né conto; con data ⇒ rifiutato', async () => {
    const doc = await document(A, { dueDate: null });
    const p = await prepare(A, doc, { action: 'reversed' });
    expect((p.payload as Record<string, unknown>).dueDate).toBeNull();
    const other = await document(A);
    expect(await rejection(prepare(A, other, { action: 'reversed', row: { paid_on: '2026-10-20' } }))).toContain('invoice_payment_updates_action_ck');
  });

  it('solo su una rata aperta: pagata, stornata, rimossa o documento non presente ⇒ rifiutata', async () => {
    expect(await rejection(prepare(A, await document(A, { status: 'paid' })))).toContain('installment_not_open');
    const removed = await document(A);
    await sql`update invoice_payments set removed_at = now() where id = ${removed.rates[0]?.id}`;
    expect(await rejection(prepare(A, removed))).toContain('installment_not_open');
    const missing = await document(A);
    await sql`update invoices set missing_since = now() where id = ${missing.invoice}`;
    expect(await rejection(prepare(A, missing))).toContain('installment_not_open');
    const reversedDoc = await document(A, { amounts: ['100.00', '22.00'] });
    await sql`update invoice_payments set status = 'reversed' where id = ${reversedDoc.rates[1]?.id}`;
    expect(await rejection(prepare(A, reversedDoc))).toContain('installment_not_open');
  });

  it('al più una richiesta attiva per rata; dopo un rifiuto se ne crea una nuova', async () => {
    const doc = await document(A);
    const first = await prepare(A, doc);
    expect(await rejection(prepare(A, doc))).toContain('invoice_payment_updates_active_uq');
    await sql`update approvals set status = 'REJECTED', version = 2, decided_by = ${A.user}, decided_at = now(), decision_reason = 'No'
      where id = ${first.approvalId}`;
    expect(await readActiveFicPaymentUpdate(db, A.org, doc.rates[0]?.id as string)).toBeNull();
    const second = await prepare(A, doc);
    await approve(second, A);
    expect(await rejection(prepare(A, doc))).toContain('invoice_payment_updates_active_uq');
    const ledger = await reserve(second);
    expect(await rejection(prepare(A, doc))).toContain('invoice_payment_updates_active_uq');
    await ledgerSet(ledger, executing);
    await ledgerSet(ledger, { status: 'FAILED', last_error: 'FORBIDDEN' });
    // scrittura fallita con un errore certo: la rata torna libera
    await prepare(A, doc);
  });

  it('isolamento: la rata di un\'altra azienda non si usa', async () => {
    const doc = await document(B);
    expect(await rejection(prepare(A, doc))).toMatch(/foreign key|invoice_payment_updates_(invoice|payment)_fkey|23503/);
  });

  it('dall\'abbinamento: confermato e con l\'intera rata, altrimenti rifiutata', async () => {
    const doc = await document(A, { amounts: ['50.00'] });
    const rate = doc.rates[0]?.id as string;
    const partial = await confirmMatch(A, await movement(A, '30.00'), rate, '30.00');
    expect(await rejection(prepare(A, doc, { origin: 'match', matchId: partial }))).toContain('non copre l');
    expect(await rejection(prepare(A, doc, { origin: 'match', matchId: null }))).toContain('invoice_payment_updates_origin_ck');
    const doc2 = await document(A, { amounts: ['70.00'] });
    const full = await confirmMatch(A, await movement(A, '70.00', '2026-10-19'), doc2.rates[0]?.id as string, '70.00');
    await sql`update bank_accounts set fic_payment_account_id = ${A.ficAccount} where id = ${A.bank}`;
    const match = await readFicPaymentMatch(db, A.org, full, doc2.rates[0]?.id as string);
    expect(match).toMatchObject({ status: 'confirmed', allocated: '70.00', bookingDate: '2026-10-19', ficPaymentAccountIds: [A.ficAccount] });
    const installment = await readFicPaymentInstallment(db, A.org, doc2.rates[0]?.id as string);
    expect(installment).toMatchObject({ allocated: '70.00', status: 'not_paid', ficDocumentId: doc2.ficDocumentId });
    await prepare(A, doc2, { origin: 'match', matchId: full, paidOn: '2026-10-19' });
    await sql`update bank_accounts set fic_payment_account_id = null where id = ${A.bank}`;
  });
});

describe('rata locale aggiornata solo a COMPLETED', () => {
  it('in esecuzione nulla cambia; a COMPLETED la rata diventa pagata con la data, una volta sola', async () => {
    const doc = await document(A);
    const p = await prepare(A, doc, { paidOn: '2026-10-21' });
    await approve(p, A);
    const ledger = await reserve(p);
    await ledgerSet(ledger, executing);
    expect(await rateRow(p.rate.id)).toMatchObject({ status: 'not_paid', paid_on: null });
    await ledgerSet(ledger, { status: 'COMPLETED', result: sql.json({ ok: true }) });
    expect(await rateRow(p.rate.id)).toMatchObject({ status: 'paid', paid_on: '2026-10-21', source_hash: 'h' });
    // l'importazione dopo ritrova gli stessi valori: nessun conflitto
    await sql`update invoice_payments set status = 'paid', paid_on = '2026-10-21' where id = ${p.rate.id}`;
  });

  it('esito incerto: la rata resta com\'era; chiusa poi come avvenuta, cambia', async () => {
    const doc = await document(A, { direction: 'received' });
    const p = await prepare(A, doc);
    await approve(p, A);
    const ledger = await reserve(p);
    await ledgerSet(ledger, executing);
    await ledgerSet(ledger, { status: 'UNKNOWN', last_error: 'NETWORK' });
    expect(await rateRow(p.rate.id)).toMatchObject({ status: 'not_paid' });
    await ledgerSet(ledger, { status: 'RECONCILING', reconciliation_evidence: sql.json({ verification: 'found' }) });
    await ledgerSet(ledger, { status: 'COMPLETED', result: sql.json({ verified: true }), reconciliation_evidence: sql.json({ verification: 'found' }) });
    expect(await rateRow(p.rate.id)).toMatchObject({ status: 'paid', paid_on: '2026-10-20' });
  });

  it('storno: a COMPLETED la rata diventa stornata senza data', async () => {
    const doc = await document(A);
    const p = await prepare(A, doc, { action: 'reversed' });
    await approve(p, A);
    const ledger = await reserve(p);
    await ledgerSet(ledger, executing);
    await ledgerSet(ledger, { status: 'COMPLETED', result: sql.json({ ok: true }) });
    expect(await rateRow(p.rate.id)).toMatchObject({ status: 'reversed', paid_on: null });
  });
});

describe('condizione del Gateway', () => {
  const check = (p: Prepared, direction: 'issued' | 'received' = 'issued', payload: Record<string, unknown> = p.payload as Record<string, unknown>) =>
    checkFicPaymentUpdate(db, A.org, p.logical, FIC_PAYMENT_OPERATIONS[direction], payload);

  it('richiesta uguale, rata aperta, documento e conto presenti ⇒ ammessa', async () => {
    const p = await prepare(A, await document(A));
    expect(await check(p)).toEqual({ ok: true });
  });

  it('azione sconosciuta o payload diverso ⇒ non ammessa', async () => {
    const p = await prepare(A, await document(A));
    expect(await checkFicPaymentUpdate(db, A.org, 'fic:payment:altro', FIC_PAYMENT_OPERATIONS.issued, {})).toMatchObject({
      ok: false,
      code: FIC_PAYMENT_PRECONDITION_CODES.notFound,
    });
    expect(await check(p, 'issued', { ...(p.payload as Record<string, unknown>), amount: '1.00' })).toMatchObject({
      code: FIC_PAYMENT_PRECONDITION_CODES.mismatch,
    });
    expect(await check(p, 'received')).toMatchObject({ code: FIC_PAYMENT_PRECONDITION_CODES.mismatch });
  });

  it('rata pagata nel frattempo, documento sparito, conto non più presente ⇒ non ammessa', async () => {
    const paid = await prepare(A, await document(A));
    await sql`update invoice_payments set status = 'paid', paid_on = '2026-10-22' where id = ${paid.rate.id}`;
    expect(await check(paid)).toMatchObject({ code: FIC_PAYMENT_PRECONDITION_CODES.notOpen });

    const doc = await document(A);
    const gone = await prepare(A, doc);
    await sql`update invoices set missing_since = now() where id = ${doc.invoice}`;
    expect(await check(gone)).toMatchObject({ code: FIC_PAYMENT_PRECONDITION_CODES.documentMissing });

    const t = {} as Org;
    await seed(t, 'D');
    const docD = await document(t);
    const p = await prepare(t, docD);
    await db.execute(dsql`update fic_payment_accounts set missing_since = now() where id = ${t.ficAccount}`);
    expect(await checkFicPaymentUpdate(db, t.org, p.logical, FIC_PAYMENT_OPERATIONS.issued, p.payload as Record<string, unknown>)).toMatchObject({
      code: FIC_PAYMENT_PRECONDITION_CODES.accountNotLinked,
    });
  });

  it('dall\'abbinamento: annullato o conto scollegato ⇒ non ammessa', async () => {
    const t = {} as Org;
    await seed(t, 'E');
    await sql`update bank_accounts set fic_payment_account_id = ${t.ficAccount} where id = ${t.bank}`;
    const doc = await document(t, { amounts: ['40.00'] });
    const matchId = await confirmMatch(t, await movement(t, '40.00'), doc.rates[0]?.id as string, '40.00');
    const p = await prepare(t, doc, { origin: 'match', matchId, paidOn: '2026-10-18' });
    const run = () => checkFicPaymentUpdate(db, t.org, p.logical, FIC_PAYMENT_OPERATIONS.issued, p.payload as Record<string, unknown>);
    expect(await run()).toEqual({ ok: true });
    await sql`update bank_accounts set fic_payment_account_id = null where id = ${t.bank}`;
    expect(await run()).toMatchObject({ code: FIC_PAYMENT_PRECONDITION_CODES.accountNotLinked });
    await sql`update bank_accounts set fic_payment_account_id = ${t.ficAccount} where id = ${t.bank}`;
    await sql`update payment_matches set status = 'cancelled', cancelled_by = ${t.user}, cancelled_at = now(), cancel_reason = 'Prova' where id = ${matchId}`;
    expect(await run()).toMatchObject({ code: FIC_PAYMENT_PRECONDITION_CODES.accountNotLinked });
  });
});
