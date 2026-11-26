import { randomUUID } from 'node:crypto';
import { FIC_PAYMENT_OPERATIONS, FIC_RESOURCE, ficPaymentPayload } from '@iconweave/contracts';
import { and, checkFicPaymentUpdate, eq, insertInvoicePaymentUpdate, schema, sql } from '@iconweave/database';
import type { ActionRequest } from '@iconweave/governor';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  decideApproval,
  FattureInCloudWriteProvider,
  type GatewayResult,
  type Precondition,
  proposeApprovalAction,
  revokeApproval,
  ToolGateway,
} from '../src/index.js';
import { FakeFattureInCloud, issuedDocument } from '../src/testing/index.js';
import { type Bench, grant, ownerGrant, presentIfQueued, START, startBench } from './setup.js';

// Registrazione di incassi, pagamenti e storni su Fatture in Cloud nel Tool Gateway (puntata 58), su PostgreSQL reale,
// con il fornitore di scrittura vero contro Fatture in Cloud finto e le condizioni vere del dominio
// (`checkFicPaymentUpdate`). Il Governor non si simula. Catalogo della baseline (sezione 27): T01 (L2 senza consenso),
// T03 (consenso scaduto), T04 (riconsegna, un solo effetto), T05 (risposta persa dopo l'effetto ⇒ UNKNOWN e
// riconciliazione con prova), T07 (stessa azione, contenuto diverso). In più: rifiuto e revoca, condizioni fallite
// (consenso non consumato), rata locale cambiata solo a COMPLETED. Dati inventati.

let bench: Bench;
const { approvals, externalActionLedger: ledger, invoicePayments } = schema;
const READ = 'tok-lettura-FINTO';
const WRITE = 'tok-scrittura-FINTO-NON-DEVE-USCIRE';
const COMPANY = '424242';
let client = '';
let ficAccount = '';
let documentSeq = 700;

const precondition: Precondition = (tx, input) =>
  checkFicPaymentUpdate(tx, input.organizationId, input.logicalActionId, input.operationType, input.payload);

beforeAll(async () => {
  bench = await startBench();
  for (const operationType of Object.values(FIC_PAYMENT_OPERATIONS)) {
    await ownerGrant(bench, bench.orgA, bench.userA, grant({ operationType, agentKey: 'cfo', allowedResources: [FIC_RESOURCE] }));
  }
  const rows = await bench.db.execute<{ id: string }>(sql`
    insert into clients (organization_id, kind, name) values (${bench.orgA}, 'company', 'Cliente di prova') returning id`);
  client = rows[0]?.id as string;
  const accounts = await bench.db.execute<{ id: string }>(sql`
    insert into fic_payment_accounts (organization_id, fic_account_id, name) values (${bench.orgA}, '7', 'Banca') returning id`);
  ficAccount = accounts[0]?.id as string;
});

afterEach(() => {
  bench.clock.set(START);
});

afterAll(async () => {
  await bench?.close();
});

function setup() {
  const fake = new FakeFattureInCloud({ token: READ, companyId: COMPANY, writeToken: WRITE });
  const provider = new FattureInCloudWriteProvider({
    credentials: { accessToken: WRITE, companyId: COMPANY },
    fetch: fake.fetch,
    timeoutMs: 300,
    sleep: async () => undefined,
  });
  const gw = new ToolGateway({
    db: bench.db,
    providers: [provider],
    executorId: 'worker-1',
    clock: bench.clock,
    leaseMs: 60_000,
    timeoutMs: 2_000,
    preconditions: {
      [FIC_PAYMENT_OPERATIONS.issued]: precondition,
      [FIC_PAYMENT_OPERATIONS.received]: precondition,
    },
  });
  return { fake, gw };
}

/** Fattura emessa con una rata, in Iconweave OS e su Fatture in Cloud finto. */
async function invoice(fake: FakeFattureInCloud) {
  const id = ++documentSeq;
  fake.put('issued', issuedDocument({ id, payments: [{ amount: 122, due_date: '2026-12-31' }] }));
  const [inv] = await bench.db.execute<{ id: string }>(sql`
    insert into invoices (organization_id, direction, fic_document_id, number, issue_date, client_id, net_amount, vat_amount, total_amount, source_hash)
    values (${bench.orgA}, 'issued', ${String(id)}, ${String(id)}, '2026-11-01', ${client}, 100, 22, 122, 'h') returning id`);
  const [rate] = await bench.db.execute<{ id: string }>(sql`
    insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, source_hash)
    values (${bench.orgA}, ${inv?.id}, ${String(id * 10)}, '2026-12-31', '122.00', 'not_paid', 'h') returning id`);
  return { documentId: String(id), paymentId: String(id * 10), invoiceId: inv?.id as string, rateId: rate?.id as string, fic: id };
}

type Invoice = Awaited<ReturnType<typeof invoice>>;

/** Come l'API: proposta e richiesta nella stessa transazione. */
async function propose(doc: Invoice, options: { action?: 'paid' | 'reversed'; agentKey?: string } = {}) {
  const action = options.action ?? 'paid';
  const id = randomUUID();
  const payload = ficPaymentPayload({
    documentId: doc.documentId,
    paymentId: doc.paymentId,
    action,
    amount: '122.00',
    dueDate: '2026-12-31',
    paidDate: action === 'paid' ? '2026-11-12' : null,
    paymentAccountId: action === 'paid' ? '7' : null,
  });
  const request: ActionRequest = {
    organizationId: bench.orgA,
    agentKey: options.agentKey ?? 'cfo',
    logicalActionId: `fic:payment:${id}`,
    operationType: FIC_PAYMENT_OPERATIONS.issued,
    payload: payload as never,
    maxCostCents: 0,
  };
  const result = await bench.db.transaction(async (tx) => {
    const proposal = await proposeApprovalAction(tx, bench.orgA, request, bench.clock.now());
    if (proposal.status !== 'APPROVAL_REQUIRED') return proposal;
    await insertInvoicePaymentUpdate(tx, {
      id,
      organizationId: bench.orgA,
      invoiceId: doc.invoiceId,
      invoicePaymentId: doc.rateId,
      direction: 'issued',
      action,
      paidOn: action === 'paid' ? '2026-11-12' : null,
      ficPaymentAccountId: action === 'paid' ? ficAccount : null,
      ficAccountRef: action === 'paid' ? '7' : null,
      origin: 'manual',
      paymentMatchId: null,
      note: null,
      ficDocumentId: doc.documentId,
      ficPaymentId: doc.paymentId,
      amount: '122.00',
      currency: 'EUR',
      dueDate: '2026-12-31',
      approvalId: proposal.approval.id,
      payloadHash: proposal.approval.payloadHash,
      createdBy: bench.userA,
    });
    return proposal;
  });
  return { request, result };
}

const approvalRow = async (id: string) => {
  const [row] = await bench.db.select().from(approvals).where(eq(approvals.id, id));
  if (!row) throw new Error('consenso non trovato');
  return row;
};

async function decide(approvalId: string, decision: 'approve' | 'reject') {
  await presentIfQueued(bench.db, bench.orgA, bench.userA, approvalId, bench.clock.now());
  const row = await approvalRow(approvalId);
  return decideApproval(
    bench.db,
    {
      organizationId: bench.orgA,
      userId: bench.userA,
      approvalId,
      decision,
      expectedPayloadHash: row.payloadHash,
      expectedVersion: row.version,
      reason: decision === 'reject' ? 'Non ora' : null,
      now: bench.clock.now(),
    },
    async () => undefined,
  );
}

async function approved(doc: Invoice, action: 'paid' | 'reversed' = 'paid') {
  const { request, result } = await propose(doc, { action });
  if (result.status !== 'APPROVAL_REQUIRED') throw new Error(`proposta non riuscita: ${result.status}`);
  await decide(result.approval.id, 'approve');
  return { ...request, approvalId: result.approval.id };
}

function expectStatus<S extends GatewayResult['status']>(result: GatewayResult, status: S): Extract<GatewayResult, { status: S }> {
  expect(result.status).toBe(status);
  return result as Extract<GatewayResult, { status: S }>;
}

const rate = async (id: string) => {
  const [row] = await bench.db.select().from(invoicePayments).where(eq(invoicePayments.id, id));
  return { status: row?.status, paidOn: row?.paidOn ?? null };
};
const remoteRate = (fake: FakeFattureInCloud, doc: Invoice) =>
  (fake.document('issued', doc.fic)?.payments_list as Array<Record<string, unknown>>)[0];
const ledgerRows = (logicalActionId: string) =>
  bench.db.select().from(ledger).where(and(eq(ledger.organizationId, bench.orgA), eq(ledger.logicalActionId, logicalActionId)));

describe('consenso prima della scrittura', () => {
  it('T01: senza consenso nessuna scrittura; T07: stessa azione con un contenuto diverso ⇒ conflitto', async () => {
    const { fake, gw } = setup();
    const doc = await invoice(fake);
    const { request, result } = await propose(doc);
    expect(result.status).toBe('APPROVAL_REQUIRED');
    expectStatus(await gw.execute(bench.orgA, request), 'APPROVAL_REQUIRED');
    expectStatus(await gw.execute(bench.orgA, { ...request, payload: { ...request.payload, paidDate: '2026-11-11' } }), 'APPROVAL_CONFLICT');
    expect(fake.requests).toHaveLength(0);
    expect(await rate(doc.rateId)).toEqual({ status: 'not_paid', paidOn: null });
  });

  it('capability mancante ⇒ negata, la richiesta non nasce', async () => {
    const { fake } = setup();
    const doc = await invoice(fake);
    const { result } = await propose(doc, { agentKey: 'cmo' });
    expect(result).toMatchObject({ status: 'DENIED', decision: { ruleCode: 'CAPABILITY_MISSING' } });
    const rows = await bench.db.execute<{ n: number }>(sql`select count(*)::int as n from invoice_payment_updates where invoice_payment_id = ${doc.rateId}`);
    expect(rows[0]?.n).toBe(0);
  });

  it('rifiutata o revocata ⇒ negata, nulla cambia su Fatture in Cloud né qui', async () => {
    const { fake, gw } = setup();
    const doc = await invoice(fake);
    const { request, result } = await propose(doc);
    if (result.status !== 'APPROVAL_REQUIRED') throw new Error('attesa la richiesta');
    await decide(result.approval.id, 'reject');
    expectStatus(await gw.execute(bench.orgA, { ...request, approvalId: result.approval.id }), 'DENIED');

    const other = await invoice(fake);
    const action = await approved(other);
    const row = await approvalRow(action.approvalId);
    await revokeApproval(bench.db, {
      organizationId: bench.orgA,
      userId: bench.userA,
      approvalId: action.approvalId,
      expectedVersion: row.version,
      reason: 'Ci ho ripensato',
      now: bench.clock.now(),
    });
    expectStatus(await gw.execute(bench.orgA, action), 'DENIED');
    expect(fake.writes).toHaveLength(0);
    expect(await rate(other.rateId)).toEqual({ status: 'not_paid', paidOn: null });
  });

  it('T03: consenso scaduto (oltre 48 ore) ⇒ negato, nessuna scrittura', async () => {
    const { fake, gw } = setup();
    const doc = await invoice(fake);
    const action = await approved(doc);
    bench.clock.advance(49 * 3_600_000);
    expect(expectStatus(await gw.execute(bench.orgA, action), 'DENIED').decision.ruleCode).toMatch(/^APPROVAL_/);
    expect(fake.writes).toHaveLength(0);
  });
});

describe('scrittura dopo il consenso', () => {
  it('scrive una volta; la rata cambia qui solo dopo la conferma; T04: la riconsegna non riscrive', async () => {
    const { fake, gw } = setup();
    const doc = await invoice(fake);
    const action = await approved(doc);
    expect(await rate(doc.rateId)).toEqual({ status: 'not_paid', paidOn: null });
    const done = expectStatus(await gw.execute(bench.orgA, action), 'COMPLETED');
    expect(done.remoteOperationId).toBe(`${doc.documentId}:${doc.paymentId}`);
    expect(remoteRate(fake, doc)).toMatchObject({ status: 'paid', paid_date: '2026-11-12', payment_account: { id: 7 } });
    expect(await rate(doc.rateId)).toEqual({ status: 'paid', paidOn: '2026-11-12' });
    expect((await approvalRow(action.approvalId)).status).toBe('CONSUMED');
    expect(expectStatus(await gw.execute(bench.orgA, action), 'COMPLETED').replayed).toBe(true);
    expect(fake.writes).toHaveLength(1);
    const [row] = await ledgerRows(action.logicalActionId);
    expect(JSON.stringify([row?.result, row?.lastError])).not.toContain(WRITE);
  });

  it('storno: la rata diventa stornata su Fatture in Cloud e qui', async () => {
    const { fake, gw } = setup();
    const doc = await invoice(fake);
    const action = await approved(doc, 'reversed');
    expectStatus(await gw.execute(bench.orgA, action), 'COMPLETED');
    expect(remoteRate(fake, doc)).toMatchObject({ status: 'reversed' });
    expect(await rate(doc.rateId)).toEqual({ status: 'reversed', paidOn: null });
  });

  it('documento cambiato su Fatture in Cloud ⇒ FAILED con il codice, nulla scritto, rata invariata', async () => {
    const { fake, gw } = setup();
    const doc = await invoice(fake);
    const action = await approved(doc);
    fake.put('issued', issuedDocument({ id: doc.fic, payments: [{ amount: 100, due_date: '2026-12-31' }] }));
    const failed = expectStatus(await gw.execute(bench.orgA, action), 'FAILED');
    expect(failed.errorCode).toBe('FIC_DOCUMENT_CHANGED');
    expect(fake.writes).toHaveLength(0);
    expect(await rate(doc.rateId)).toEqual({ status: 'not_paid', paidOn: null });
  });
});

describe('condizioni del dominio', () => {
  it('rata pagata qui dopo il consenso ⇒ non parte, consenso non consumato, motivo nell’esito', async () => {
    const { fake, gw } = setup();
    const doc = await invoice(fake);
    const action = await approved(doc);
    await bench.db.execute(sql`update invoice_payments set status = 'paid', paid_on = '2026-11-10' where id = ${doc.rateId}`);
    const blocked = expectStatus(await gw.execute(bench.orgA, action), 'BLOCKED');
    expect(blocked.code).toBe('FIC_PAYMENT_INSTALLMENT_NOT_OPEN');
    expect((await approvalRow(action.approvalId)).status).toBe('APPROVED');
    expect(await ledgerRows(action.logicalActionId)).toHaveLength(0);
    expect(fake.requests).toHaveLength(0);
  });

  it('documento non più presente o conto sparito ⇒ non parte', async () => {
    const { fake, gw } = setup();
    const doc = await invoice(fake);
    const action = await approved(doc);
    await bench.db.execute(sql`update invoices set missing_since = now() where id = ${doc.invoiceId}`);
    expect(expectStatus(await gw.execute(bench.orgA, action), 'BLOCKED').code).toBe('FIC_PAYMENT_DOCUMENT_MISSING');

    const second = await invoice(fake);
    const next = await approved(second);
    await bench.db.execute(sql`update fic_payment_accounts set missing_since = now() where id = ${ficAccount}`);
    try {
      expect(expectStatus(await gw.execute(bench.orgA, next), 'BLOCKED').code).toBe('FIC_PAYMENT_ACCOUNT_NOT_LINKED');
    } finally {
      await bench.db.execute(sql`update fic_payment_accounts set missing_since = null where id = ${ficAccount}`);
    }
    expect(fake.writes).toHaveLength(0);
  });
});

describe('esiti incerti', () => {
  it('T05: scrittura applicata ma risposta persa ⇒ UNKNOWN, rata invariata, nessuna riscrittura; la verifica la trova', async () => {
    const { fake, gw } = setup();
    const doc = await invoice(fake);
    const action = await approved(doc);
    fake.script({ kind: 'before', before: () => undefined }, { kind: 'applied-then', status: 'network' });
    const unknown = expectStatus(await gw.execute(bench.orgA, action), 'UNKNOWN');
    expect(await rate(doc.rateId)).toEqual({ status: 'not_paid', paidOn: null });
    expectStatus(await gw.execute(bench.orgA, action), 'UNKNOWN');
    expect(fake.writes).toHaveLength(1);
    const reconciled = await gw.reconcile(bench.orgA, unknown.ledgerId);
    expect(reconciled).toMatchObject({ status: 'COMPLETED', evidence: { verification: 'found', method: 'document_read' } });
    expect(await rate(doc.rateId)).toEqual({ status: 'paid', paidOn: '2026-11-12' });
    expect(fake.writes).toHaveLength(1);
  });

  it('5xx senza effetto ⇒ UNKNOWN; la verifica trova la rata ancora da pagare ⇒ FAILED con la prova', async () => {
    const { fake, gw } = setup();
    const doc = await invoice(fake);
    const action = await approved(doc);
    fake.script({ kind: 'before', before: () => undefined }, { kind: 'status', status: 502 });
    const unknown = expectStatus(await gw.execute(bench.orgA, action), 'UNKNOWN');
    const reconciled = await gw.reconcile(bench.orgA, unknown.ledgerId);
    expect(reconciled).toMatchObject({ status: 'FAILED', evidence: { verification: 'absent' } });
    expect(await rate(doc.rateId)).toEqual({ status: 'not_paid', paidOn: null });
    expect(fake.writes).toHaveLength(0);
  });
});
