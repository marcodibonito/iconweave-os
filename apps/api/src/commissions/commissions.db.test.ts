import { randomUUID } from 'node:crypto';
import type {
  CommissionAgreementDetailResponse,
  CommissionDetailResponse,
  CommissionPaymentResponse,
  CommissionRecalcResponse,
  CommissionResponse,
  CommissionReviewDetailResponse,
  CommissionReviewResponse,
  CommissionSummaryResponse,
  ListResponse,
} from '@iconweave/contracts';
import { and, eq, schema } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, startHarness } from '../testing/crm-harness.js';

// Provvigioni via HTTP, su PostgreSQL reale. Fatture e rate si inseriscono come le scrive l'importazione da Fatture in
// Cloud (che ha le sue prove nel worker); accordi, storni e pagamenti passano dall'API.

let h: Harness;
let api: Api;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

const idOf = (rows: { id: string }[]) => rows[0]?.id ?? '';

async function agentAndClient(organizationId = h.organizationA) {
  const agent = idOf(
    await h.db
      .insert(schema.suppliers)
      .values({ organizationId, kind: 'sales_agent', name: `Agente ${randomUUID().slice(0, 4)}` })
      .returning({ id: schema.suppliers.id }),
  );
  const client = idOf(
    await h.db
      .insert(schema.clients)
      .values({ organizationId, kind: 'company', name: `Cliente ${randomUUID().slice(0, 4)}`, status: 'active' })
      .returning({ id: schema.clients.id }),
  );
  return { agent, client };
}

async function issued(client: string, fields: Partial<typeof schema.invoices.$inferInsert> = {}, organizationId = h.organizationA) {
  return idOf(
    await h.db
      .insert(schema.invoices)
      .values({
        organizationId,
        direction: 'issued',
        ficDocumentId: randomUUID(),
        number: `F-${randomUUID().slice(0, 4)}`,
        issueDate: '2026-03-01',
        clientId: client,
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
  return idOf(
    await h.db
      .insert(schema.invoicePayments)
      .values({
        organizationId,
        invoiceId,
        ficPaymentId: randomUUID(),
        amount: '1220.00',
        status: 'not_paid',
        dueDate: '2026-04-01',
        sourceHash: 'h',
        ...fields,
      })
      .returning({ id: schema.invoicePayments.id }),
  );
}

const agreementBody = (agent: string, client: string, fields: Record<string, unknown> = {}) => ({
  supplierId: agent,
  scope: 'client_invoices',
  clientId: client,
  base: 'invoiced',
  ratePercent: '10',
  validFrom: '2026-01-01',
  ...fields,
});

async function createAgreement(body: Record<string, unknown>) {
  const reply = await api<CommissionAgreementDetailResponse>('/commission-agreements', { body });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

const rowsOf = async (query: string) => (await api<ListResponse<CommissionResponse>>(`/commissions?${query}`)).body.items;

describe('accordi', () => {
  it('percentuale: matura sulle fatture del cliente in validità; ritenuta saldata ⇒ liquidabile sull\'imponibile', async () => {
    const { agent, client } = await agentAndClient();
    const withholding = await issued(client, { issueDate: '2026-02-10' });
    // ritenuta d'acconto: una rata da 1020 (totale 1220 − ritenuta 200), pagata
    await installment(withholding, { amount: '1020.00', status: 'paid', paidOn: '2026-03-01' });
    const open = await issued(client, { issueDate: '2026-03-15', netAmount: '333.33', totalAmount: '406.66' });
    await issued(client, { issueDate: '2025-12-31' }); // fuori validità
    const agreement = await createAgreement(agreementBody(agent, client));
    expect(agreement).toMatchObject({ locked: true, status: 'active', supplierId: agent, notices: [] });
    expect(agreement.totals).toMatchObject({ accrued: '133.33', payable: '100.00', pending: '33.33', residual: '133.33' });
    const rows = await rowsOf(`agreementId=${agreement.id}`);
    expect(rows.map((row) => [row.invoiceId, row.baseAmount, row.amount, row.status])).toEqual([
      [open, '333.33', '33.33', 'accrued'],
      [withholding, '1000.00', '100.00', 'payable'],
    ]);
  });

  it('importo fisso per fattura; accordo identico sovrapposto ⇒ 409; dopo la prima riga si cambia solo la fine', async () => {
    const { agent, client } = await agentAndClient();
    await issued(client);
    const agreement = await createAgreement(agreementBody(agent, client, { ratePercent: undefined, fixedAmount: '75.50', validTo: '2026-06-30' }));
    expect(agreement.totals.accrued).toBe('75.50');
    const overlap = await api('/commission-agreements', { body: agreementBody(agent, client, { validFrom: '2026-06-01' }) });
    expect(overlap).toMatchObject({ status: 409, body: { code: 'DUPLICATE', field: 'validFrom' } });
    const changeRate = await api(`/commission-agreements/${agreement.id}`, { method: 'PATCH', body: { fixedAmount: '80.00' } });
    expect(changeRate).toMatchObject({ status: 409, body: { code: 'STATE_CONFLICT', field: 'fixedAmount' } });
    const beforeFact = await api(`/commission-agreements/${agreement.id}`, { method: 'PATCH', body: { validTo: '2026-02-01' } });
    expect(beforeFact).toMatchObject({ status: 422, body: { field: 'validTo' } });
    const extend = await api<CommissionAgreementDetailResponse>(`/commission-agreements/${agreement.id}`, {
      method: 'PATCH',
      body: { validTo: '2026-12-31' },
    });
    expect(extend).toMatchObject({ status: 200, body: { validTo: '2026-12-31' } });
  });

  it('prima della prima riga si modifica tutto; chiusura con la fine; chiuso non cambia più', async () => {
    const { agent, client } = await agentAndClient();
    const agreement = await createAgreement(agreementBody(agent, client, { validFrom: '2027-01-01' }));
    expect(agreement.locked).toBe(false);
    const changed = await api<CommissionAgreementDetailResponse>(`/commission-agreements/${agreement.id}`, {
      method: 'PATCH',
      body: { ratePercent: '12.5', base: 'collected' },
    });
    expect(changed).toMatchObject({ status: 200, body: { ratePercent: '12.50', base: 'collected' } });
    const both = await api(`/commission-agreements/${agreement.id}`, { method: 'PATCH', body: { fixedAmount: '10.00' } });
    expect(both).toMatchObject({ status: 422, body: { field: 'ratePercent' } });
    const ended = await api<CommissionAgreementDetailResponse>(`/commission-agreements/${agreement.id}/end`, { body: { validTo: '2027-06-30' } });
    expect(ended).toMatchObject({ status: 200, body: { status: 'ended', validTo: '2027-06-30' } });
    expect((await api(`/commission-agreements/${agreement.id}/end`, { body: { validTo: '2027-06-30' } })).status).toBe(409);
    expect((await api(`/commission-agreements/${agreement.id}`, { method: 'PATCH', body: { validTo: null } })).status).toBe(409);
  });

  it('riferimenti: agente che non è un agente, contratto inesistente, abbonamento acquistato ⇒ 422 sul campo', async () => {
    const { client } = await agentAndClient();
    const supplier = idOf(
      await h.db.insert(schema.suppliers).values({ organizationId: h.organizationA, kind: 'supplier', name: 'Fornitore' }).returning(),
    );
    expect(await api('/commission-agreements', { body: agreementBody(supplier, client) })).toMatchObject({
      status: 422,
      body: { field: 'supplierId' },
    });
    const { agent } = await agentAndClient();
    expect(
      await api('/commission-agreements', {
        body: agreementBody(agent, client, { scope: 'contract', clientId: undefined, contractId: missingId() }),
      }),
    ).toMatchObject({ status: 422, body: { field: 'contractId' } });
    const purchased = idOf(
      await h.db
        .insert(schema.subscriptions)
        .values({
          organizationId: h.organizationA,
          direction: 'purchased',
          supplierId: supplier,
          serviceName: 'Hosting',
          period: 'yearly',
          amount: '100',
          startsOn: '2026-01-01',
          nextRenewalOn: '2027-01-01',
        })
        .returning(),
    );
    expect(
      await api('/commission-agreements', {
        body: agreementBody(agent, client, { scope: 'subscription', clientId: undefined, subscriptionId: purchased }),
      }),
    ).toMatchObject({ status: 422, body: { field: 'subscriptionId' } });
  });
});

describe('ambito contratto: collegamento della fattura e valore del contratto', () => {
  it('fattura senza collegamento non matura; collegata al contratto (PATCH) matura; scollegata ⇒ anomalia', async () => {
    const { agent, client } = await agentAndClient();
    const contract = await api<{ id: string }>('/contracts', {
      body: { clientId: client, code: `C-${randomUUID().slice(0, 6)}`, title: 'Sito', kind: 'one_off' },
    });
    const invoice = await issued(client);
    const agreement = await createAgreement(
      agreementBody(agent, client, { scope: 'contract', clientId: undefined, contractId: contract.body.id }),
    );
    expect(agreement.totals.accrued).toBe('0.00');
    expect((await api(`/invoices/${invoice}`, { method: 'PATCH', body: { contractId: contract.body.id } })).status).toBe(200);
    const [row] = await rowsOf(`agreementId=${agreement.id}`);
    expect(row).toMatchObject({ invoiceId: invoice, amount: '100.00', anomaly: null });
    await api(`/invoices/${invoice}`, { method: 'PATCH', body: { contractId: null } });
    const [flagged] = await rowsOf(`agreementId=${agreement.id}`);
    expect(flagged).toMatchObject({ amount: '100.00', anomaly: { code: 'OUT_OF_SCOPE' } });
    const anomalies = await api<ListResponse<CommissionResponse>>(`/commissions/anomalies?supplierId=${agent}`);
    expect(anomalies.body.items.map((item) => item.id)).toEqual([flagged?.id]);
  });

  it('valore del contratto: matura alla firma; senza valore segnala; liquidabilità dichiarata a mano', async () => {
    const { agent, client } = await agentAndClient();
    const contract = await api<{ id: string }>('/contracts', {
      body: { clientId: client, code: `C-${randomUUID().slice(0, 6)}`, title: 'Gestionale', kind: 'one_off' },
    });
    const agreement = await createAgreement(
      agreementBody(agent, client, { scope: 'contract', clientId: undefined, contractId: contract.body.id, base: 'contract_value', ratePercent: '5' }),
    );
    await api(`/contracts/${contract.body.id}/status`, { body: { status: 'active', signedOn: '2026-02-01' } });
    const withoutValue = await api<CommissionAgreementDetailResponse>(`/commission-agreements/${agreement.id}`);
    expect(withoutValue.body.notices).toEqual([expect.objectContaining({ code: 'CONTRACT_VALUE_MISSING', contractId: contract.body.id })]);
    await api(`/contracts/${contract.body.id}`, { method: 'PATCH', body: { totalAmount: '20000.00' } });
    const [row] = await rowsOf(`agreementId=${agreement.id}`);
    expect(row).toMatchObject({ contractId: contract.body.id, amount: '1000.00', status: 'accrued', accruedOn: '2026-02-01' });
    const declared = await api<CommissionDetailResponse>(`/commissions/${row?.id}/payable`, { method: 'POST' });
    expect(declared).toMatchObject({ status: 200, body: { status: 'payable', payableDeclaredBy: h.userA } });
    expect(declared.body.origin.contract).toMatchObject({ id: contract.body.id, totalAmount: '20000.00' });
    expect((await api(`/commissions/${row?.id}/payable`, { method: 'POST' })).status).toBe(409);
    await api(`/contracts/${contract.body.id}/status`, { body: { status: 'suspended' } });
    const [suspended] = await rowsOf(`agreementId=${agreement.id}`);
    expect(suspended).toMatchObject({ status: 'payable', anomaly: { code: 'CONTRACT_NOT_ACTIVE' } });
  });

  it('una riga su fattura non si dichiara liquidabile a mano', async () => {
    const { agent, client } = await agentAndClient();
    await issued(client);
    const agreement = await createAgreement(agreementBody(agent, client));
    const [row] = await rowsOf(`agreementId=${agreement.id}`);
    expect((await api(`/commissions/${row?.id}/payable`, { method: 'POST' })).status).toBe(409);
  });
});

describe('incassato e ricalcolo', () => {
  it('due rate: la seconda prende il resto; ricalcolo ripetuto senza differenze', async () => {
    const { agent, client } = await agentAndClient();
    const invoice = await issued(client, { netAmount: '100.00', vatAmount: '22.00', totalAmount: '122.00' });
    await installment(invoice, { amount: '40.67', status: 'paid', paidOn: '2026-04-03' });
    const second = await installment(invoice, { amount: '81.33', dueDate: '2026-05-01' });
    const agreement = await createAgreement(agreementBody(agent, client, { base: 'collected' }));
    await h.db.update(schema.invoicePayments).set({ status: 'paid', paidOn: '2026-05-02' }).where(eq(schema.invoicePayments.id, second));
    const recalc = await api<CommissionRecalcResponse>('/commissions/recalculate', { method: 'POST' });
    expect(recalc).toMatchObject({ status: 200, body: { created: 1 } });
    const again = await api<CommissionRecalcResponse>('/commissions/recalculate', { method: 'POST' });
    expect(again.body).toMatchObject({ created: 0, madePayable: 0, revertedToAccrued: 0, anomaliesFlagged: 0, anomaliesCleared: 0, reviewsOpened: 0 });
    const rows = await rowsOf(`agreementId=${agreement.id}`);
    expect(rows.map((row) => [row.baseAmount, row.amount, row.status, row.accruedOn])).toEqual([
      ['66.66', '6.67', 'payable', '2026-05-02'],
      ['33.34', '3.33', 'payable', '2026-04-03'],
    ]);
    const detail = await api<CommissionDetailResponse>(`/commissions/${rows[0]?.id}`);
    expect(detail.body.origin).toMatchObject({ invoice: { id: invoice, paymentStatus: 'paid' }, installment: { id: second, status: 'paid' } });
  });
});

describe('note di credito, storni e pagamenti', () => {
  it('la nota non matura e apre l\'esame; storno parziale, poi totale da un secondo esame; oltre il residuo ⇒ 422', async () => {
    const { agent, client } = await agentAndClient();
    const invoice = await issued(client);
    await installment(invoice, { status: 'paid', paidOn: '2026-03-20' });
    const agreement = await createAgreement(agreementBody(agent, client));
    const first = await issued(client, { documentType: 'credit_note', issueDate: '2026-04-01', netAmount: '300.00', totalAmount: '366.00' });
    await api('/commissions/recalculate', { method: 'POST' });
    const reviews = await api<ListResponse<CommissionReviewResponse>>(`/commission-reviews?clientId=${client}`);
    expect(reviews.body.items).toEqual([expect.objectContaining({ status: 'open', creditNote: expect.objectContaining({ id: first }) })]);
    expect((await rowsOf(`agreementId=${agreement.id}`)).some((row) => row.invoiceId === first)).toBe(false);
    const reviewId = reviews.body.items[0]?.id ?? '';
    const detail = await api<CommissionReviewDetailResponse>(`/commission-reviews/${reviewId}`);
    const target = detail.body.reversibleCommissions[0];
    expect(target).toMatchObject({ amount: '100.00', reversible: '100.00' });

    const tooMuch = await api(`/commission-reviews/${reviewId}/close`, {
      body: { outcome: 'reversed', reversals: [{ commissionId: target?.id, amount: '100.01' }] },
    });
    expect(tooMuch).toMatchObject({ status: 422, body: { code: 'REVERSAL_EXCEEDS_RESIDUAL', field: 'reversals' } });
    const partial = await api<CommissionReviewDetailResponse>(`/commission-reviews/${reviewId}/close`, {
      body: { outcome: 'reversed', reversals: [{ commissionId: target?.id, amount: '30.00' }], note: 'Sconto sul secondo lotto' },
    });
    expect(partial).toMatchObject({ status: 200, body: { status: 'reversed', closedBy: h.userA, resolutionNote: 'Sconto sul secondo lotto' } });
    expect(partial.body.reversals).toEqual([
      expect.objectContaining({ kind: 'reversal', reversesId: target?.id, amount: '-30.00', baseAmount: '-300.00', state: 'reversed' }),
    ]);
    expect((await api(`/commission-reviews/${reviewId}/close`, { body: { outcome: 'no_effect', note: 'x' } })).status).toBe(409);
    const original = await api<CommissionDetailResponse>(`/commissions/${target?.id}`);
    expect(original.body).toMatchObject({ amount: '100.00', reversedAmount: '30.00', residual: '70.00', reversible: '70.00', state: 'payable' });

    // seconda nota: storno del resto
    await issued(client, { documentType: 'credit_note', issueDate: '2026-05-01', netAmount: '700.00', totalAmount: '854.00' });
    await api('/commissions/recalculate', { method: 'POST' });
    const open = await api<ListResponse<CommissionReviewResponse>>(`/commission-reviews?clientId=${client}&status=open`);
    const secondId = open.body.items[0]?.id ?? '';
    const full = await api(`/commission-reviews/${secondId}/close`, {
      body: { outcome: 'reversed', reversals: [{ commissionId: target?.id, amount: '70.00' }] },
    });
    expect(full.status).toBe(200);
    const after = await api<CommissionDetailResponse>(`/commissions/${target?.id}`);
    expect(after.body).toMatchObject({ amount: '100.00', reversedAmount: '100.00', residual: '0.00', state: 'reversed' });
    expect(after.body.reversals).toHaveLength(2);
  });

  it('«nessun effetto» richiede il motivo', async () => {
    const { agent, client } = await agentAndClient();
    await issued(client);
    await createAgreement(agreementBody(agent, client));
    await issued(client, { documentType: 'credit_note', issueDate: '2026-06-01' });
    await api('/commissions/recalculate', { method: 'POST' });
    const reviews = await api<ListResponse<CommissionReviewResponse>>(`/commission-reviews?clientId=${client}`);
    const id = reviews.body.items[0]?.id ?? '';
    expect((await api(`/commission-reviews/${id}/close`, { body: { outcome: 'no_effect' } })).status).toBe(400);
    const closed = await api<CommissionReviewDetailResponse>(`/commission-reviews/${id}/close`, {
      body: { outcome: 'no_effect', note: 'Nota su un servizio senza provvigione' },
    });
    expect(closed).toMatchObject({ status: 200, body: { status: 'no_effect', reversibleCommissions: [], reversals: [] } });
  });

  it('pagamento parziale e a saldo; oltre il residuo, riga non liquidabile, prova duplicata, data futura ⇒ rifiutati', async () => {
    const { agent, client } = await agentAndClient();
    const paidInvoice = await issued(client);
    await installment(paidInvoice, { status: 'paid', paidOn: '2026-03-20' });
    await issued(client, { issueDate: '2026-04-01' }); // non saldata ⇒ maturata, non liquidabile
    const agreement = await createAgreement(agreementBody(agent, client));
    const rows = await rowsOf(`agreementId=${agreement.id}`);
    const payable = rows.find((row) => row.status === 'payable');
    const accrued = rows.find((row) => row.status === 'accrued');
    const proof = `CRO-${randomUUID()}`;
    const body = (amount: string, commissionId = payable?.id, proofRef = `CRO-${randomUUID()}`) => ({
      supplierId: agent,
      paidOn: '2026-11-10',
      amount,
      proofRef,
      items: [{ commissionId, amount }],
    });

    expect(await api('/commission-payments', { body: body('100.01') })).toMatchObject({
      status: 422,
      body: { code: 'PAYMENT_EXCEEDS_RESIDUAL', field: 'items' },
    });
    expect(await api('/commission-payments', { body: body('10.00', accrued?.id) })).toMatchObject({
      status: 409,
      body: { code: 'COMMISSION_NOT_PAYABLE' },
    });
    expect(await api('/commission-payments', { body: { ...body('10.00'), amount: '20.00' } })).toMatchObject({
      status: 422,
      body: { code: 'PAYMENT_TOTAL_MISMATCH' },
    });
    expect(await api('/commission-payments', { body: { ...body('10.00'), paidOn: '2026-11-14' } })).toMatchObject({
      status: 422,
      body: { field: 'paidOn' },
    });
    expect(await api('/commission-payments', { body: body('10.00', missingId()) })).toMatchObject({ status: 422, body: { field: 'items' } });

    // Tre pagamenti scelti perché l'ordine non dipenda dal caso: «tardi» (25,00) ha la data del pagamento più vecchia
    // ma è confermato per ultimo; «primo» (40,00) e «saldo» (35,00) hanno la stessa data e lo stesso istante di
    // conferma, quindi decide l'id.
    try {
      await h.setNow('2026-11-13T09:00:00.000Z');
      const partial = await api<CommissionPaymentResponse>('/commission-payments', { body: body('40.00', payable?.id, proof) });
      expect(partial).toMatchObject({ status: 201, body: { amount: '40.00', proofRef: proof, confirmedBy: h.userA, items: [{ commissionId: payable?.id, amount: '40.00' }] } });
      expect((await api<CommissionDetailResponse>(`/commissions/${payable?.id}`)).body).toMatchObject({ status: 'payable', paidAmount: '40.00', residual: '60.00' });
      expect(await api('/commission-payments', { body: body('10.00', payable?.id, proof) })).toMatchObject({
        status: 409,
        body: { code: 'DUPLICATE', field: 'proofRef' },
      });
      await h.setNow('2026-11-13T10:00:00.000Z');
      const late = await api<CommissionPaymentResponse>('/commission-payments', { body: { ...body('25.00'), paidOn: '2026-11-05' } });
      expect(late.status).toBe(201);
      await h.setNow('2026-11-13T09:00:00.000Z');
      const balance = await api<CommissionPaymentResponse>('/commission-payments', { body: body('35.00') });
      expect(balance.status).toBe(201);
      const [first, second] = [partial.body, balance.body].sort((a, b) => (a.id < b.id ? -1 : 1));

      const paid = await api<CommissionDetailResponse>(`/commissions/${payable?.id}`);
      expect(paid.body).toMatchObject({ status: 'paid', paidAmount: '100.00', residual: '0.00' });
      // dettaglio della riga: data del pagamento, conferma, id
      expect(paid.body.payments.map((p) => p.paymentId)).toEqual([late.body.id, first?.id, second?.id]);
      // elenco dei pagamenti: più recenti prima (data, poi conferma), a parità l'id
      const listed = await api<ListResponse<CommissionPaymentResponse>>(`/commission-payments?supplierId=${agent}`);
      expect(listed.body.items.map((p) => p.id)).toEqual([first?.id, second?.id, late.body.id]);
      // le pagine non perdono né ripetono pagamenti
      const pages = [];
      for (let offset = 0; offset < 3; offset += 1) {
        pages.push(...(await api<ListResponse<CommissionPaymentResponse>>(`/commission-payments?supplierId=${agent}&limit=1&offset=${offset}`)).body.items);
      }
      expect(pages.map((p) => p.id)).toEqual([first?.id, second?.id, late.body.id]);
    } finally {
      await h.resetNow();
    }

    const summary = await api<CommissionSummaryResponse>(`/commissions/summary?supplierId=${agent}`);
    expect(summary.body.items).toEqual([
      expect.objectContaining({ supplierId: agent, accrued: '200.00', paid: '100.00', payable: '0.00', pending: '100.00', residual: '100.00', rows: 2 }),
    ]);
    const list = await api<ListResponse<CommissionPaymentResponse>>(`/commission-payments?supplierId=${agent}`);
    expect(list.body.total).toBe(3);
    const stored = await h.db
      .select()
      .from(schema.commissionPayments)
      .where(and(eq(schema.commissionPayments.organizationId, h.organizationA), eq(schema.commissionPayments.proofRef, proof)));
    expect(stored).toHaveLength(1);
  });

  it('documento dell\'agente: solo una fattura ricevuta da quell\'agente', async () => {
    const { agent, client } = await agentAndClient();
    const invoice = await issued(client);
    await installment(invoice, { status: 'paid', paidOn: '2026-03-20' });
    const agreement = await createAgreement(agreementBody(agent, client));
    const [row] = await rowsOf(`agreementId=${agreement.id}`);
    const body = { supplierId: agent, paidOn: '2026-11-10', amount: '100.00', proofRef: `CRO-${randomUUID()}`, items: [{ commissionId: row?.id, amount: '100.00' }] };
    expect(await api('/commission-payments', { body: { ...body, supplierInvoiceId: invoice } })).toMatchObject({
      status: 422,
      body: { field: 'supplierInvoiceId' },
    });
    const agentInvoice = await h.db
      .insert(schema.invoices)
      .values({
        organizationId: h.organizationA,
        direction: 'received',
        ficDocumentId: randomUUID(),
        number: 'AG-1',
        issueDate: '2026-11-05',
        supplierId: agent,
        netAmount: '100.00',
        vatAmount: '0.00',
        totalAmount: '100.00',
        sourceHash: 'h',
      })
      .returning({ id: schema.invoices.id });
    const ok = await api<CommissionPaymentResponse>('/commission-payments', { body: { ...body, supplierInvoiceId: idOf(agentInvoice) } });
    expect(ok).toMatchObject({ status: 201, body: { supplierInvoiceId: idOf(agentInvoice) } });
  });
});

describe('ordine degli elenchi', () => {
  it('righe nate nello stesso ricalcolo (stessa data, stesso istante) ⇒ ordine per id, stabile anche a pagine', async () => {
    const { agent, client } = await agentAndClient();
    for (let i = 0; i < 4; i += 1) await issued(client, { issueDate: '2026-03-10' });
    const agreement = await createAgreement(agreementBody(agent, client));
    const rows = await rowsOf(`agreementId=${agreement.id}`);
    expect(rows).toHaveLength(4);
    const ids = rows.map((row) => row.id);
    expect(ids).toEqual([...ids].sort());
    const pages = [];
    for (let offset = 0; offset < 4; offset += 1) pages.push(...(await rowsOf(`agreementId=${agreement.id}&limit=1&offset=${offset}`)));
    expect(pages.map((row) => row.id)).toEqual(ids);
    const again = await rowsOf(`agreementId=${agreement.id}`);
    expect(again.map((row) => row.id)).toEqual(ids);
  });

  it('riepilogo: un agente con righe in due valute ⇒ una voce per valuta, in ordine di valuta', async () => {
    const { agent, client } = await agentAndClient();
    const { client: other } = await agentAndClient();
    // la valuta più «alta» si crea per prima, così l'ordine non coincide con quello di inserimento
    await issued(other, { currency: 'USD' });
    await createAgreement(agreementBody(agent, other, { currency: 'USD' }));
    await issued(client);
    await createAgreement(agreementBody(agent, client));
    const summary = await api<CommissionSummaryResponse>(`/commissions/summary?supplierId=${agent}`);
    expect(summary.body.items.map((item) => [item.supplierId, item.currency, item.accrued])).toEqual([
      [agent, 'EUR', '100.00'],
      [agent, 'USD', '100.00'],
    ]);
  });
});

describe('isolamento tra aziende', () => {
  it('ogni indirizzo nuovo vede e scrive solo i dati dell\'azienda della sessione', async () => {
    const { agent, client } = await agentAndClient();
    const invoice = await issued(client);
    await installment(invoice, { status: 'paid', paidOn: '2026-03-20' });
    const agreement = await createAgreement(agreementBody(agent, client));
    await issued(client, { documentType: 'credit_note', issueDate: '2026-04-01' });
    await api('/commissions/recalculate', { method: 'POST' });
    const [row] = await rowsOf(`agreementId=${agreement.id}`);
    const review = (await api<ListResponse<CommissionReviewResponse>>(`/commission-reviews?clientId=${client}`)).body.items[0];
    const payment = await api<CommissionPaymentResponse>('/commission-payments', {
      body: { supplierId: agent, paidOn: '2026-11-10', amount: '10.00', proofRef: `CRO-${randomUUID()}`, items: [{ commissionId: row?.id, amount: '10.00' }] },
    });
    const b = { session: h.sessionB };

    for (const path of [
      `/commission-agreements/${agreement.id}`,
      `/commissions/${row?.id}`,
      `/commission-reviews/${review?.id}`,
      `/commission-payments/${payment.body.id}`,
    ]) {
      expect((await api(path, b)).status, path).toBe(404);
    }
    for (const path of ['/commission-agreements', '/commissions', '/commissions/anomalies', '/commission-reviews', '/commission-payments']) {
      expect((await api<ListResponse<unknown>>(path, b)).body.total, path).toBe(0);
    }
    expect((await api<CommissionSummaryResponse>('/commissions/summary', b)).body.items).toEqual([]);
    expect((await api(`/commission-agreements/${agreement.id}`, { ...b, method: 'PATCH', body: { validTo: '2026-12-31' } })).status).toBe(404);
    expect((await api(`/commission-agreements/${agreement.id}/end`, { ...b, body: { validTo: '2026-12-31' } })).status).toBe(404);
    expect((await api(`/commissions/${row?.id}/payable`, { ...b, method: 'POST' })).status).toBe(404);
    expect((await api(`/commission-reviews/${review?.id}/close`, { ...b, body: { outcome: 'no_effect', note: 'x' } })).status).toBe(404);
    // riferimenti dell'azienda A nel corpo di una richiesta di B ⇒ 422
    expect((await api('/commission-agreements', { ...b, body: agreementBody(agent, client) })).status).toBe(422);
    expect(
      (
        await api('/commission-payments', {
          ...b,
          body: { supplierId: agent, paidOn: '2026-11-10', amount: '1.00', proofRef: 'x', items: [{ commissionId: row?.id, amount: '1.00' }] },
        })
      ).status,
    ).toBe(422);
    const recalcB = await api<CommissionRecalcResponse>('/commissions/recalculate', { ...b, method: 'POST' });
    expect(recalcB.body).toMatchObject({ created: 0, reviewsOpened: 0 });
    // senza sessione
    expect((await api('/commissions', { session: null })).status).toBe(401);
  });
});
