import { randomBytes } from 'node:crypto';
import {
  type ApprovalDetailResponse,
  type ErrorResponse,
  FIC_PAYMENT_OPERATIONS,
  FIC_RESOURCE,
  type FicPaymentAccountsResponse,
  type FicPaymentBlockerResponse,
  type FicWriteConnectionResponse,
  type InvoicePaymentUpdateCreateResponse,
  type InvoicePaymentUpdateListResponse,
  type InvoicePaymentUpdateResponse,
} from '@iconweave/contracts';
import { sql } from '@iconweave/database';
import { changePolicy, currentPolicy } from '@iconweave/integrations';
import { presentIfQueuedForTests } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Incassi, pagamenti e storni su Fatture in Cloud (puntata 58), via HTTP su PostgreSQL reale: senza capability la
// richiesta non nasce (422 con la regola, solo l'audit); con la capability nascono richiesta e consenso in attesa nella
// stessa transazione, payload esatto, nessuna riga nel registro; T07 una sola richiesta attiva per rata; blocchi in
// parole (data nel futuro, storno con la data, rata già pagata); dall'abbinamento data e conto dal movimento; rifiuto ⇒
// la rata torna libera; conti di Fatture in Cloud con la proposta per IBAN e il collegamento; stato onesto del
// collegamento; altra azienda ⇒ 404. Dati inventati; nessuna chiamata a Fatture in Cloud (l'API non scrive mai).

let h: Harness;
let api: Api;

const digits = () => String(Number.parseInt(randomBytes(4).toString('hex'), 16));
const hex = () => randomBytes(32).toString('hex');

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

async function one<T extends Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T> {
  const rows = await h.db.execute<T>(query);
  return rows[0] as T;
}

async function grant(organizationId: string, userId: string) {
  for (const operationType of Object.values(FIC_PAYMENT_OPERATIONS)) {
    const { version } = await currentPolicy(h.db, organizationId);
    await changePolicy(h.db, {
      organizationId,
      actor: { kind: 'owner', userId },
      expectedVersion: version,
      command: {
        kind: 'grant',
        capability: {
          agentKey: 'cfo',
          operationType,
          maxLevel: 'L2',
          allowedResources: [FIC_RESOURCE],
          allowedRecipients: null,
          maxCostCentsPerAction: 0,
          expiresAt: null,
        },
      },
      reason: 'Prova',
      evidence: 'Banco di prova',
      now: new Date(NOW),
    });
  }
}

const IBAN = 'IT07X0542811101000000654321';
let client: string;
let supplier: string;
let bank: string;
let paypal: string;
let ficAccount: string;
let ficAccountRef: string;
let missingAccount: string;

async function invoice(direction: 'issued' | 'received', options: { status?: string; organizationId?: string; clientId?: string } = {}) {
  const organizationId = options.organizationId ?? h.organizationA;
  const counterpart = direction === 'issued' ? sql`${options.clientId ?? client}::uuid, null` : sql`null, ${supplier}::uuid`;
  const doc = await one<{ id: string }>(sql`
    insert into invoices (organization_id, direction, document_type, fic_document_id, number, issue_date, client_id, supplier_id,
      net_amount, vat_amount, total_amount, source_hash)
    values (${organizationId}, ${direction}, 'invoice', ${digits()}, ${`${digits()}/2026`}, '2026-10-01',
      ${counterpart}, 100, 22, 122, 'h') returning id`);
  const status = options.status ?? 'not_paid';
  const rate = await one<{ id: string }>(sql`
    insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, paid_on, source_hash)
    values (${organizationId}, ${doc.id}, ${digits()}, '2026-10-31', '122.00', ${status}, ${status === 'paid' ? '2026-10-20' : null}, 'h')
    returning id`);
  return { invoiceId: doc.id, rateId: rate.id };
}

async function movement(amount: string, bookingDate: string): Promise<string> {
  return h.db.transaction(async (tx) => {
    const [profile] = await tx.execute<{ id: string }>(sql`select id from bank_import_profiles where account_id = ${bank} limit 1`);
    const [imp] = await tx.execute<{ id: string }>(sql`
      insert into bank_statement_imports (organization_id, account_id, file_name, file_sha256, statement_index, statement_count,
        period_from, period_to, entries_read, entries_new, entries_existing, pending_skipped, uploaded_by, format, profile_id)
      values (${h.organizationA}, ${bank}, 'e.csv', ${hex()}, 0, 1, '2026-10-01', '2026-10-31', 1, 1, 0, 0, ${h.userA}, 'csv', ${profile?.id})
      returning id`);
    const [row] = await tx.execute<{ id: string }>(sql`
      insert into bank_transactions (organization_id, account_id, import_id, booking_date, amount, direction, dedup_key, entry_kind)
      values (${h.organizationA}, ${bank}, ${imp?.id}, ${bookingDate}, ${amount}, ${amount.startsWith('-') ? 'outgoing' : 'incoming'},
        ${`hash:${hex()}`}, 'transaction') returning id`);
    return row?.id as string;
  });
}

async function match(transactionId: string, rateId: string, amount: string): Promise<string> {
  return h.db.transaction(async (tx) => {
    const [m] = await tx.execute<{ id: string }>(sql`
      insert into payment_matches (organization_id, confirmed_by) values (${h.organizationA}, ${h.userA}) returning id`);
    await tx.execute(sql`
      insert into payment_match_allocations (organization_id, match_id, bank_transaction_id, invoice_payment_id, amount, currency)
      values (${h.organizationA}, ${m?.id}, ${transactionId}, ${rateId}, ${amount}, 'EUR')`);
    return m?.id as string;
  });
}

const create = (body: Record<string, unknown>) => api<InvoicePaymentUpdateCreateResponse & ErrorResponse & { blockers?: FicPaymentBlockerResponse[]; updateId?: string }>(
  '/invoice-payment-updates',
  { body },
);

async function decide(approvalId: string, decision: 'approve' | 'reject', extra: Record<string, unknown> = {}) {
  await presentIfQueuedForTests(h.db, approvalId);
  const current = (await api<ApprovalDetailResponse>(`/approvals/${approvalId}`)).body;
  return api<ApprovalDetailResponse>(`/approvals/${approvalId}/decision`, {
    body: { decision, expectedPayloadHash: current.payloadHash, expectedVersion: current.version, ...extra },
  });
}

beforeAll(async () => {
  client = (await one<{ id: string }>(sql`insert into clients (organization_id, kind, name) values (${h.organizationA}, 'company', 'Alfa S.r.l.') returning id`)).id;
  supplier = (await one<{ id: string }>(sql`insert into suppliers (organization_id, kind, name) values (${h.organizationA}, 'supplier', 'Beta S.p.A.') returning id`)).id;
  bank = (await one<{ id: string }>(sql`
    insert into bank_accounts (organization_id, name, iban, created_by) values (${h.organizationA}, 'Conto principale', ${IBAN}, ${h.userA}) returning id`)).id;
  paypal = (await one<{ id: string }>(sql`
    insert into bank_accounts (organization_id, kind, name, created_by) values (${h.organizationA}, 'paypal', 'PayPal aziendale', ${h.userA}) returning id`)).id;
  const config = {
    format: 'csv', delimiter: ',', encoding: 'utf-8', headerRow: 1, skipTop: 0, skipBottom: 0, dateFormat: 'dd/mm/yyyy',
    decimalSeparator: ',', thousandsSeparator: '.',
    columns: { bookingDate: { kind: 'header', header: 'Data' }, valueDate: null, amount: { mode: 'single', amount: { kind: 'header', header: 'Importo' } }, description: null, counterparty: null, reference: null },
  };
  await h.db.execute(sql`
    insert into bank_import_profiles (organization_id, account_id, format, version, config, created_by)
    values (${h.organizationA}, ${bank}, 'csv', 1, ${JSON.stringify(config)}::jsonb, ${h.userA})`);
  ficAccountRef = digits();
  ficAccount = (await one<{ id: string }>(sql`
    insert into fic_payment_accounts (organization_id, fic_account_id, name, type, iban)
    values (${h.organizationA}, ${ficAccountRef}, 'Banca principale', 'standard', ${IBAN}) returning id`)).id;
  await h.db.execute(sql`
    insert into fic_payment_accounts (organization_id, fic_account_id, name, type) values (${h.organizationA}, ${digits()}, 'PayPal', 'standard')`);
  missingAccount = (await one<{ id: string }>(sql`
    insert into fic_payment_accounts (organization_id, fic_account_id, name, missing_since)
    values (${h.organizationA}, ${digits()}, 'Vecchia cassa', now()) returning id`)).id;
});

describe('richiesta di registrazione', () => {
  it('senza capability: 422 FIC_PAYMENT_DENIED con la regola; nessuna richiesta né consenso, resta l’audit', async () => {
    const { rateId } = await invoice('issued');
    const reply = await create({ invoicePaymentId: rateId, action: 'paid', paidOn: '2026-10-20', ficPaymentAccountId: ficAccount });
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({ code: 'FIC_PAYMENT_DENIED', ruleCode: 'CAPABILITY_MISSING' });
    expect((await one<{ n: number }>(sql`select count(*)::int as n from invoice_payment_updates`)).n).toBe(0);
    expect((await one<{ n: number }>(sql`select count(*)::int as n from approvals where organization_id = ${h.organizationA}`)).n).toBe(0);
    const audit = await one<{ n: number }>(sql`select count(*)::int as n from audit_events
      where organization_id = ${h.organizationA} and kind = 'governor_decision' and rule_code = 'CAPABILITY_MISSING'
        and operation_type = ${FIC_PAYMENT_OPERATIONS.issued}`);
    expect(audit.n).toBe(1);
  });

  it('T01: con la capability nascono richiesta e consenso in attesa; payload esatto; nessuna riga nel registro', async () => {
    await grant(h.organizationA, h.userA);
    const { invoiceId, rateId } = await invoice('issued');
    const reply = await create({ invoicePaymentId: rateId, action: 'paid', paidOn: '2026-10-20', ficPaymentAccountId: ficAccount, note: ' Bonifico ' });
    expect(reply.status).toBe(201);
    const update = reply.body.update;
    expect(update).toMatchObject({
      invoiceId,
      invoicePaymentId: rateId,
      direction: 'issued',
      counterpartyName: 'Alfa S.r.l.',
      action: 'paid',
      paidOn: '2026-10-20',
      amount: '122.00',
      dueDate: '2026-10-31',
      origin: 'manual',
      note: 'Bonifico',
      operationType: FIC_PAYMENT_OPERATIONS.issued,
      approvalStatus: 'PENDING',
      ledgerId: null,
      ficPaymentAccount: { id: ficAccount, ficAccountId: ficAccountRef, name: 'Banca principale' },
    });
    expect(['awaiting_approval', 'queued_for_review']).toContain(update.state.code);
    expect(update.logicalActionId).toBe(`fic:payment:${update.id}`);
    const approval = (await api<ApprovalDetailResponse>(`/approvals/${reply.body.approvalId}`)).body;
    expect(approval.payload).toEqual({
      companyId: FIC_RESOURCE,
      documentId: update.ficDocumentId,
      paymentId: update.ficPaymentId,
      action: 'paid',
      amount: '122.00',
      dueDate: '2026-10-31',
      paidDate: '2026-10-20',
      paymentAccountId: ficAccountRef,
    });
    expect(approval).toMatchObject({ operationType: FIC_PAYMENT_OPERATIONS.issued, agentKey: 'cfo', riskLevel: 'L2' });
    expect((await one<{ n: number }>(sql`select count(*)::int as n from external_action_ledger where approval_id = ${reply.body.approvalId}`)).n).toBe(0);
    // la rata locale non cambia finché Fatture in Cloud non conferma
    expect(await one(sql`select status, paid_on from invoice_payments where id = ${rateId}`)).toMatchObject({ status: 'not_paid', paid_on: null });

    // T07: una sola richiesta attiva per rata
    const again = await create({ invoicePaymentId: rateId, action: 'reversed' });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'FIC_PAYMENT_PENDING', field: 'invoicePaymentId', updateId: update.id });

    // rifiuto ⇒ la rata torna libera, la richiesta resta con lo stato in parole
    expect((await decide(reply.body.approvalId, 'reject', { reason: 'Data sbagliata' })).status).toBe(200);
    const read = await api<InvoicePaymentUpdateResponse>(`/invoice-payment-updates/${update.id}`);
    expect(read.body.state).toMatchObject({ code: 'rejected', final: true, active: false });
    const storno = await create({ invoicePaymentId: rateId, action: 'reversed' });
    expect(storno.status).toBe(201);
    expect(storno.body.update).toMatchObject({ action: 'reversed', paidOn: null, ficPaymentAccount: null });
    const stornoPayload = (await api<ApprovalDetailResponse>(`/approvals/${storno.body.approvalId}`)).body.payload;
    expect(Object.keys(stornoPayload as object).sort()).toEqual(['action', 'amount', 'companyId', 'documentId', 'dueDate', 'paymentId']);

    // elenco con i filtri
    const byInvoice = await api<InvoicePaymentUpdateListResponse>(`/invoice-payment-updates?invoiceId=${invoiceId}`);
    expect(byInvoice.body.total).toBe(2);
    expect(byInvoice.body.items.map((item) => item.action)).toEqual(['reversed', 'paid']);
    const active = await api<InvoicePaymentUpdateListResponse>(`/invoice-payment-updates?invoiceId=${invoiceId}&state=active`);
    expect(active.body.items.map((item) => item.id)).toEqual([storno.body.update.id]);
    const notRegistered = await api<InvoicePaymentUpdateListResponse>(`/invoice-payment-updates?invoiceId=${invoiceId}&state=not_registered`);
    expect(notRegistered.body.items.map((item) => item.id)).toEqual([update.id]);
    const byApproval = await api<InvoicePaymentUpdateListResponse>(`/invoice-payment-updates?approvalId=${storno.body.approvalId}`);
    expect(byApproval.body.items).toHaveLength(1);
  });

  it('blocchi in parole: data nel futuro, prima dell’emissione, storno con data o conto, rata già pagata, conto sparito', async () => {
    const { rateId } = await invoice('received');
    const future = await create({ invoicePaymentId: rateId, action: 'paid', paidOn: '2026-12-01', ficPaymentAccountId: ficAccount });
    expect(future.status).toBe(422);
    expect(future.body).toMatchObject({ code: 'FIC_PAYMENT_NOT_ALLOWED', field: 'paidOn' });
    expect(future.body.blockers?.map((b) => b.code)).toEqual(['DATE_IN_FUTURE']);
    const early = await create({ invoicePaymentId: rateId, action: 'paid', paidOn: '2026-09-30', ficPaymentAccountId: ficAccount });
    expect(early.body.blockers?.map((b) => b.code)).toEqual(['DATE_BEFORE_ISSUE']);
    const noAccount = await create({ invoicePaymentId: rateId, action: 'paid', paidOn: '2026-10-20' });
    expect(noAccount.body.blockers?.map((b) => b.code)).toEqual(['ACCOUNT_MISSING']);
    const gone = await create({ invoicePaymentId: rateId, action: 'paid', paidOn: '2026-10-20', ficPaymentAccountId: missingAccount });
    expect(gone.body.blockers?.map((b) => b.code)).toEqual(['ACCOUNT_MISSING']);
    const reversed = await create({ invoicePaymentId: rateId, action: 'reversed', paidOn: '2026-10-20', ficPaymentAccountId: ficAccount });
    expect(reversed.body.blockers?.map((b) => b.code).sort()).toEqual(['ACCOUNT_NOT_ALLOWED', 'DATE_NOT_ALLOWED']);
    const paid = await invoice('received', { status: 'paid' });
    const already = await create({ invoicePaymentId: paid.rateId, action: 'reversed' });
    expect(already.body.blockers?.map((b) => b.code)).toEqual(['INSTALLMENT_PAID_IN_FIC']);
    // riferimenti inesistenti
    expect((await create({ invoicePaymentId: missingId(), action: 'reversed' })).body).toMatchObject({ code: 'REFERENCE_INVALID', field: 'invoicePaymentId' });
    expect((await create({ invoicePaymentId: rateId, action: 'paid', paidOn: '2026-10-20', ficPaymentAccountId: missingId() })).body).toMatchObject({
      code: 'REFERENCE_INVALID',
      field: 'ficPaymentAccountId',
    });
    // forma: azione sconosciuta, campi in più
    expect((await create({ invoicePaymentId: rateId, action: 'cancelled' })).status).toBe(400);
    expect((await create({ invoicePaymentId: rateId, action: 'reversed', amount: '1.00' })).status).toBe(400);
    expect((await one<{ n: number }>(sql`select count(*)::int as n from invoice_payment_updates where invoice_payment_id = ${rateId}`)).n).toBe(0);
  });

  it('dall’abbinamento: data dal movimento e conto dal collegamento; senza collegamento o abbinamento parziale ⇒ blocco', async () => {
    const { rateId } = await invoice('issued');
    const movementId = await movement('122.00', '2026-10-18');
    const matchId = await match(movementId, rateId, '122.00');
    const unlinked = await create({ invoicePaymentId: rateId, action: 'paid', paymentMatchId: matchId });
    expect(unlinked.status).toBe(422);
    expect(unlinked.body.blockers?.map((b) => b.code)).toEqual(['MATCH_ACCOUNT_NOT_LINKED']);
    expect((await api(`/bank-accounts/${bank}/fic-payment-account`, { method: 'PUT', body: { ficPaymentAccountId: ficAccount } })).status).toBe(200);
    const reply = await create({ invoicePaymentId: rateId, action: 'paid', paymentMatchId: matchId });
    expect(reply.status).toBe(201);
    expect(reply.body.update).toMatchObject({ origin: 'match', paymentMatchId: matchId, paidOn: '2026-10-18', ficPaymentAccount: { id: ficAccount } });
    // con l'abbinamento non si scrivono data né conto
    expect((await create({ invoicePaymentId: rateId, action: 'paid', paymentMatchId: matchId, paidOn: '2026-10-18' })).status).toBe(400);

    const partial = await invoice('issued');
    const other = await movement('100.00', '2026-10-19');
    const partialMatch = await match(other, partial.rateId, '100.00');
    const half = await create({ invoicePaymentId: partial.rateId, action: 'paid', paymentMatchId: partialMatch });
    expect(half.body.blockers?.map((b) => b.code)).toEqual(['INSTALLMENT_PARTIALLY_MATCHED', 'MATCH_NOT_FULL']);
    // e uno storno di una rata abbinata
    const storno = await create({ invoicePaymentId: partial.rateId, action: 'reversed' });
    expect(storno.body.blockers?.map((b) => b.code)).toEqual(['INSTALLMENT_MATCHED']);
  });

  it('altra azienda ⇒ 404 sulla richiesta, 422 sulla rata; identificativo malformato ⇒ 404', async () => {
    const { rateId } = await invoice('issued');
    const reply = await create({ invoicePaymentId: rateId, action: 'reversed' });
    expect(reply.status).toBe(201);
    expect((await api(`/invoice-payment-updates/${reply.body.update.id}`, { session: h.sessionB })).status).toBe(404);
    expect((await api('/invoice-payment-updates/non-un-id')).status).toBe(404);
    const clientB = (await one<{ id: string }>(sql`insert into clients (organization_id, kind, name) values (${h.organizationB}, 'company', 'Gamma') returning id`)).id;
    const foreign = await invoice('issued', { organizationId: h.organizationB, clientId: clientB });
    expect((await create({ invoicePaymentId: foreign.rateId, action: 'reversed' })).body).toMatchObject({ code: 'REFERENCE_INVALID' });
    const listB = await api<InvoicePaymentUpdateListResponse>('/invoice-payment-updates', { session: h.sessionB });
    expect(listB.body.total).toBe(0);
  });
});

describe('conti di Fatture in Cloud', () => {
  it('elenco con IBAN mascherato, proposte (stesso IBAN, PayPal per nome), collegamento e scollegamento', async () => {
    await api(`/bank-accounts/${bank}/fic-payment-account`, { method: 'PUT', body: { ficPaymentAccountId: null } });
    const reply = await api<FicPaymentAccountsResponse>('/fic/payment-accounts');
    expect(reply.status).toBe(200);
    const main = reply.body.accounts.find((account) => account.id === ficAccount);
    expect(main).toMatchObject({ ibanMasked: expect.stringContaining('4321'), linkedBankAccountIds: [], proposedBankAccountIds: [bank] });
    expect(JSON.stringify(reply.body)).not.toContain(IBAN);
    const pp = reply.body.accounts.find((account) => account.name === 'PayPal');
    expect(pp?.proposedBankAccountIds).toEqual([paypal]);
    const missing = reply.body.accounts.find((account) => account.id === missingAccount);
    expect(missing?.missingSince).not.toBeNull();
    expect(missing?.proposedBankAccountIds).toEqual([]);
    // il conto sparito non si collega; quello buono sì
    expect((await api(`/bank-accounts/${bank}/fic-payment-account`, { method: 'PUT', body: { ficPaymentAccountId: missingAccount } })).status).toBe(422);
    const linked = await api<FicPaymentAccountsResponse>(`/bank-accounts/${bank}/fic-payment-account`, { method: 'PUT', body: { ficPaymentAccountId: ficAccount } });
    expect(linked.body.accounts.find((account) => account.id === ficAccount)).toMatchObject({ linkedBankAccountIds: [bank], proposedBankAccountIds: [] });
    expect((await api(`/bank-accounts/${missingId()}/fic-payment-account`, { method: 'PUT', body: { ficPaymentAccountId: null } })).status).toBe(404);
    expect((await api(`/bank-accounts/${bank}/fic-payment-account`, { method: 'PUT', body: { ficPaymentAccountId: null }, session: h.sessionB })).status).toBe(404);
    expect((await api(`/bank-accounts/${bank}/fic-payment-account`, { method: 'PUT', body: {} })).status).toBe(400);
  });

  it('stato onesto del collegamento di scrittura: non ancora noto, permessi del cfo, conteggi; poi «no» col fornitore mancante', async () => {
    const b = await api<FicWriteConnectionResponse>('/fic/write-connection', { session: h.sessionB });
    expect(b.body).toMatchObject({ resource: FIC_RESOURCE, configured: 'unknown', configuredAt: null, ficAccounts: 0, bankAccounts: 0 });
    expect(b.body.permissions.map((p) => [p.operationType, p.allowed, p.ruleCode])).toEqual([
      [FIC_PAYMENT_OPERATIONS.issued, false, 'CAPABILITY_MISSING'],
      [FIC_PAYMENT_OPERATIONS.received, false, 'CAPABILITY_MISSING'],
    ]);
    const a = await api<FicWriteConnectionResponse>('/fic/write-connection');
    expect(a.body.permissions.every((p) => p.allowed)).toBe(true);
    expect(a.body).toMatchObject({ ficAccounts: 2, linkedBankAccounts: 1, bankAccounts: 2 });
    await h.db.execute(sql`
      insert into audit_events (organization_id, kind, actor_kind, agent_key, operation_type, risk_level, payload_hash, logical_action_id, details)
      values (${h.organizationA}, 'action_result', 'system', 'cfo', ${FIC_PAYMENT_OPERATIONS.issued}, 'L2', ${hex()}, 'fic:payment:x',
        '{"status": "PROVIDER_NOT_REGISTERED"}'::jsonb)`);
    expect((await api<FicWriteConnectionResponse>('/fic/write-connection')).body.configured).toBe('no');
  });
});
