import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type {
  CommissionAgreementDetailResponse,
  CommissionResponse,
  CommissionReviewDetailResponse,
  CommissionReviewResponse,
  CommissionSummaryResponse,
  FinanceDashboardResponse,
  ListResponse,
} from '@iconweave/contracts';
import { commissionAgentDebt, parseAmountCents } from '@iconweave/core';
import { schema, seedOwner } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, NOW, startHarness } from '../testing/crm-harness.js';

// Provvigioni da pagare nel cruscotto dell'amministrazione, via HTTP su PostgreSQL reale. Dati (oggi = 13/11/2026):
// - Alfa: accordo sul fatturato di un cliente (una fattura saldata ⇒ liquidabile 100, pagata in parte per 40; una non
//   saldata ⇒ maturato 50 non pagabile) e accordo sull'incassato di un altro cliente (una rata pagata ⇒ liquidabile 20);
// - Beta: accordo sul fatturato (fattura saldata, 100 pagati per intero, poi una nota di credito e uno storno di 30 su
//   quella riga già pagata ⇒ 30 da restituire) e accordo sul valore di un contratto firmato (maturato 100, non
//   dichiarato liquidabile); una seconda nota di credito lascia un esame aperto;
// - azienda B con un suo agente (isolamento), azienda C senza provvigioni (blocco a zero).
// Si controlla che il blocco coincida con `GET /commissions/summary` e con `cashOutlook.commissionsPayable`.

let h: Harness;
let api: Api;
let body: FinanceDashboardResponse;
let summary: CommissionSummaryResponse;
let emptySession = '';
const ids: Record<string, string> = {};

const idOf = (rows: { id: string }[]) => rows[0]?.id ?? '';
const dashboard = (session?: string) =>
  api<FinanceDashboardResponse>('/finance/dashboard?year=2026', session === undefined ? undefined : { session });

async function sessionFor(organizationId: string, userId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await h.db.insert(schema.ownerSessions).values({
    organizationId,
    userId,
    tokenHash: createHash('sha256').update(token).digest('hex'),
    status: 'active',
    verifiedAt: NOW,
    expiresAt: '2026-11-13T20:00:00.000Z',
    createdAt: NOW,
    updatedAt: NOW,
  });
  return token;
}

async function agent(name: string, organizationId = h.organizationA) {
  return idOf(await h.db.insert(schema.suppliers).values({ organizationId, kind: 'sales_agent', name }).returning({ id: schema.suppliers.id }));
}

async function client(name: string, organizationId = h.organizationA) {
  return idOf(
    await h.db.insert(schema.clients).values({ organizationId, kind: 'company', name, status: 'active' }).returning({ id: schema.clients.id }),
  );
}

async function issued(clientId: string, fields: Partial<typeof schema.invoices.$inferInsert> = {}, organizationId = h.organizationA) {
  return idOf(
    await h.db
      .insert(schema.invoices)
      .values({
        organizationId,
        direction: 'issued',
        ficDocumentId: randomUUID(),
        number: `F-${randomUUID().slice(0, 6)}`,
        issueDate: '2026-03-01',
        clientId,
        netAmount: '1000.00',
        vatAmount: '220.00',
        totalAmount: '1220.00',
        sourceHash: 'h',
        ...fields,
      })
      .returning({ id: schema.invoices.id }),
  );
}

async function installment(invoiceId: string, fields: Partial<typeof schema.invoicePayments.$inferInsert> = {}, organizationId = h.organizationA) {
  await h.db.insert(schema.invoicePayments).values({
    organizationId,
    invoiceId,
    ficPaymentId: randomUUID(),
    amount: '1220.00',
    status: 'not_paid',
    dueDate: '2026-04-01',
    sourceHash: 'h',
    ...fields,
  });
}

async function agreement(payload: Record<string, unknown>, session?: string) {
  const reply = await api<CommissionAgreementDetailResponse>('/commission-agreements', {
    body: { ratePercent: '10', validFrom: '2026-01-01', ...payload },
    ...(session === undefined ? {} : { session }),
  });
  if (reply.status !== 201) throw new Error(`accordo: ${reply.status} ${JSON.stringify(reply.body)}`);
  return reply.body;
}

async function pay(supplierId: string, commissionId: string, amount: string, session?: string) {
  const reply = await api('/commission-payments', {
    body: { supplierId, paidOn: '2026-11-10', amount, proofRef: `CRO-${randomUUID()}`, items: [{ commissionId, amount }] },
    ...(session === undefined ? {} : { session }),
  });
  if (reply.status !== 201) throw new Error(`pagamento: ${reply.status} ${JSON.stringify(reply.body)}`);
}

const rowsOf = async (query: string, session?: string) =>
  (await api<ListResponse<CommissionResponse>>(`/commissions?${query}`, session === undefined ? undefined : { session })).body.items;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;

  // --- Alfa: fatturato (liquidabile pagato in parte + maturato non pagabile) e incassato
  ids.alfa = await agent('Agente Alfa');
  const rossi = await client('Rossi Srl');
  const paidInvoice = await issued(rossi, { issueDate: '2026-02-10' });
  await installment(paidInvoice, { status: 'paid', paidOn: '2026-03-01' });
  await issued(rossi, { issueDate: '2026-04-10', netAmount: '500.00', vatAmount: '110.00', totalAmount: '610.00' }); // non saldata
  const invoiced = await agreement({ supplierId: ids.alfa, scope: 'client_invoices', clientId: rossi, base: 'invoiced' });
  const alfaPayable = (await rowsOf(`agreementId=${invoiced.id}&status=payable`))[0];
  await pay(ids.alfa, alfaPayable?.id ?? '', '40.00');
  const verdi = await client('Verdi Snc');
  const collectedInvoice = await issued(verdi, { issueDate: '2026-05-10', netAmount: '200.00', vatAmount: '44.00', totalAmount: '244.00' });
  await installment(collectedInvoice, { amount: '244.00', status: 'paid', paidOn: '2026-06-01' });
  await agreement({ supplierId: ids.alfa, scope: 'client_invoices', clientId: verdi, base: 'collected' });

  // --- Beta: fatturato pagato per intero e poi stornato in parte; valore del contratto maturato e non liquidabile
  ids.beta = await agent('Agente Beta');
  const bianchi = await client('Bianchi Spa');
  const betaInvoice = await issued(bianchi, { issueDate: '2026-02-20' });
  await installment(betaInvoice, { status: 'paid', paidOn: '2026-03-10' });
  const betaAgreement = await agreement({ supplierId: ids.beta, scope: 'client_invoices', clientId: bianchi, base: 'invoiced' });
  const betaRow = (await rowsOf(`agreementId=${betaAgreement.id}`))[0];
  await pay(ids.beta, betaRow?.id ?? '', '100.00');
  await issued(bianchi, { documentType: 'credit_note', issueDate: '2026-09-01', netAmount: '300.00', vatAmount: '66.00', totalAmount: '366.00' });
  await api('/commissions/recalculate', { method: 'POST' });
  const review = (await api<ListResponse<CommissionReviewResponse>>(`/commission-reviews?clientId=${bianchi}&status=open`)).body.items[0];
  const closed = await api<CommissionReviewDetailResponse>(`/commission-reviews/${review?.id}/close`, {
    body: { outcome: 'reversed', reversals: [{ commissionId: betaRow?.id, amount: '30.00' }] },
  });
  if (closed.status !== 200) throw new Error(`storno: ${closed.status} ${JSON.stringify(closed.body)}`);
  const contract = await api<{ id: string }>('/contracts', { body: { clientId: bianchi, code: 'C-PROVV-1', title: 'Gestionale', kind: 'one_off' } });
  await agreement({ supplierId: ids.beta, scope: 'contract', contractId: contract.body.id, base: 'contract_value', ratePercent: '5' });
  await api(`/contracts/${contract.body.id}`, { method: 'PATCH', body: { totalAmount: '2000.00' } });
  await api(`/contracts/${contract.body.id}/status`, { body: { status: 'active', signedOn: '2026-07-01' } });
  // seconda nota di credito: un esame resta aperto
  await issued(bianchi, { documentType: 'credit_note', issueDate: '2026-10-01', netAmount: '100.00', vatAmount: '22.00', totalAmount: '122.00' });
  await api('/commissions/recalculate', { method: 'POST' });

  // --- azienda B: un agente con 100 liquidabili, che A non deve vedere
  const agentB = await agent('Agente di B', h.organizationB);
  const clientB = await client('Cliente di B', h.organizationB);
  const invoiceB = await issued(clientB, {}, h.organizationB);
  await installment(invoiceB, { status: 'paid', paidOn: '2026-03-01' }, h.organizationB);
  await agreement({ supplierId: agentB, scope: 'client_invoices', clientId: clientB, base: 'invoiced' }, h.sessionB);

  // --- azienda C: nessuna provvigione
  const c = await seedOwner(h.db, { organizationName: 'Azienda C', email: 'c-provv@example.test', fullName: 'Proprietario C' });
  emptySession = await sessionFor(c.organizationId, c.userId);

  const reply = await dashboard();
  if (reply.status !== 200) throw new Error(`cruscotto: ${reply.status} ${JSON.stringify(reply.body)}`);
  body = reply.body;
  summary = (await api<CommissionSummaryResponse>('/commissions/summary')).body;
});

afterAll(async () => {
  await h?.close();
});

describe('provvigioni nel cruscotto', () => {
  it('da pagare adesso, maturato non ancora pagabile e da restituire restano distinti', () => {
    expect(body.commissions.toPay).toEqual({ amount: '80.00', rows: 2, agents: 1, link: { list: 'commissions', query: { status: 'payable' } } });
    expect(body.commissions.pending).toEqual({ amount: '150.00', rows: 2, agents: 2, link: { list: 'commissions', query: { status: 'accrued' } } });
    expect(body.commissions.toRecover).toEqual({ amount: '30.00', agents: 1 });
    expect(body.commissions.openReviews).toEqual({ count: 1, link: { list: 'commission_reviews', query: { status: 'open' } } });
    expect(body.commissions.links).toEqual({ commissions: { list: 'commissions', query: {} }, payments: { list: 'commission_payments', query: {} } });
    expect(body.commissions.otherAgents).toEqual({ count: 0, toPay: '0.00', pending: '0.00', toRecover: '0.00' });
    expect(body.commissions.basis.codes).toEqual(expect.arrayContaining(['COMMISSIONS_SAME_AS_SUMMARY', 'COMMISSIONS_ACCRUED_NOT_PAYABLE', 'COMMISSIONS_NOT_COMPENSATED']));
    expect(body.commissions.basis.counted).toBe(5);
  });

  it('per agente: prima chi ha da pagare; il residuo negativo di Beta non si compensa con Alfa', () => {
    expect(body.commissions.agents.map((item) => [item.name, item.accrued, item.reversed, item.paid, item.payable, item.pending, item.residual, item.toPay, item.toRecover])).toEqual([
      ['Agente Alfa', '170.00', '0.00', '40.00', '80.00', '50.00', '130.00', '80.00', '0.00'],
      ['Agente Beta', '200.00', '30.00', '100.00', '0.00', '100.00', '70.00', '0.00', '30.00'],
    ]);
    expect(body.commissions.agents[0]).toMatchObject({ supplierId: ids.alfa, rows: 3, payableRows: 2, pendingRows: 1, link: { list: 'commissions', query: { supplierId: ids.alfa } } });
    expect(body.commissions.agents[1]).toMatchObject({ supplierId: ids.beta, rows: 2, payableRows: 0, pendingRows: 1 });
  });

  it('coincide con GET /commissions/summary: stessi totali per agente, stesso da pagare e stesso maturato in attesa', () => {
    const eur = summary.items.filter((item) => item.currency === 'EUR');
    expect(eur).toHaveLength(2);
    for (const item of eur) {
      const agentInBlock = body.commissions.agents.find((entry) => entry.supplierId === item.supplierId);
      expect(agentInBlock).toMatchObject({
        accrued: item.accrued,
        reversed: item.reversed,
        paid: item.paid,
        payable: item.payable,
        pending: item.pending,
        residual: item.residual,
        rows: item.rows,
        anomalies: item.anomalies,
      });
      const debt = commissionAgentDebt({ payable: parseAmountCents(item.payable), pending: parseAmountCents(item.pending), residual: parseAmountCents(item.residual) });
      expect(parseAmountCents(agentInBlock?.toPay ?? '')).toBe(debt.toPay);
      expect(parseAmountCents(agentInBlock?.toRecover ?? '')).toBe(debt.toRecover);
    }
    const sum = (pick: (item: (typeof eur)[number]) => string) => eur.reduce((total, item) => total + parseAmountCents(pick(item)), 0n);
    expect(parseAmountCents(body.commissions.toPay.amount)).toBe(sum((item) => item.payable)); // nessun liquidabile negativo qui
    expect(parseAmountCents(body.commissions.pending.amount)).toBe(sum((item) => item.pending));
  });

  it('coincide con la cassa attesa: stesso importo e stesse righe, contato una volta sola in ogni finestra', () => {
    expect(body.cashOutlook.commissionsPayable).toEqual({ amount: body.commissions.toPay.amount, rows: body.commissions.toPay.rows, link: body.commissions.toPay.link });
    for (const window of body.cashOutlook.windows) {
      expect(window.outflows.commissions).toBe('80.00');
      expect(parseAmountCents(window.outflows.total)).toBe(
        parseAmountCents(window.outflows.supplierInstallments) + parseAmountCents(window.outflows.taxPayments) + parseAmountCents(window.outflows.commissions),
      );
    }
  });

  it('isolamento tra aziende: B vede solo il suo agente, A non vede quello di B', async () => {
    expect(body.commissions.agents.some((item) => item.name === 'Agente di B')).toBe(false);
    const b = await dashboard(h.sessionB);
    expect(b.status).toBe(200);
    expect(b.body.commissions.toPay).toMatchObject({ amount: '100.00', rows: 1, agents: 1 });
    expect(b.body.commissions.agents.map((item) => item.name)).toEqual(['Agente di B']);
    expect(b.body.commissions.openReviews.count).toBe(0);
    expect(b.body.cashOutlook.commissionsPayable.amount).toBe('100.00');
  });

  it('azienda senza provvigioni: blocco a zero, senza errori', async () => {
    const reply = await dashboard(emptySession);
    expect(reply.status).toBe(200);
    expect(reply.body.commissions).toMatchObject({
      toPay: { amount: '0.00', rows: 0, agents: 0 },
      pending: { amount: '0.00', rows: 0, agents: 0 },
      toRecover: { amount: '0.00', agents: 0 },
      agents: [],
      openReviews: { count: 0 },
      anomalies: 0,
    });
    expect(reply.body.cashOutlook.commissionsPayable).toMatchObject({ amount: '0.00', rows: 0 });
  });
});
