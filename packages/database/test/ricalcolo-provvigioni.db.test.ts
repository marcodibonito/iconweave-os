import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, createDatabase, type Database, eq, recalculateCommissions, recalculateCommissionsFor, schema } from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Ricalcolo delle provvigioni sul database reale: fatti ⇒ righe, ripetibile, isolato per azienda. Le regole sono
// provate nel dettaglio in `@iconweave/core`; qui si prova che lettura e scritture le seguono.

const { commissions, commissionAgreements, commissionCreditNoteReviews, invoices, invoicePayments, contracts } = schema;
const NOW = '2026-11-13T08:00:00.000Z';

let testDb: TestDatabase;
let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  testDb = await createTestDatabase();
  ({ db, close } = createDatabase(testDb.url, { max: 2 }));
});

afterAll(async () => {
  await close?.();
  await testDb?.drop();
});

/** Azienda con un cliente e un agente. */
async function company() {
  const [org] = await db.insert(schema.organizations).values({ name: `Prova ${randomUUID().slice(0, 6)}` }).returning();
  const organizationId = org?.id ?? '';
  const [client] = await db.insert(schema.clients).values({ organizationId, kind: 'company', name: 'Cliente' }).returning();
  const [agent] = await db.insert(schema.suppliers).values({ organizationId, kind: 'sales_agent', name: 'Agente' }).returning();
  return { organizationId, clientId: client?.id ?? '', agentId: agent?.id ?? '' };
}

type Company = Awaited<ReturnType<typeof company>>;

async function agreementFor(c: Company, fields: Partial<typeof commissionAgreements.$inferInsert> = {}) {
  const [row] = await db
    .insert(commissionAgreements)
    .values({
      organizationId: c.organizationId,
      supplierId: c.agentId,
      scope: 'client_invoices',
      clientId: c.clientId,
      base: 'invoiced',
      ratePercent: '10',
      validFrom: '2026-01-01',
      ...fields,
    })
    .returning();
  return row?.id ?? '';
}

async function issued(c: Company, fields: Partial<typeof invoices.$inferInsert> = {}) {
  const [row] = await db
    .insert(invoices)
    .values({
      organizationId: c.organizationId,
      direction: 'issued',
      ficDocumentId: randomUUID(),
      number: '1',
      issueDate: '2026-03-01',
      clientId: c.clientId,
      netAmount: '1000.00',
      vatAmount: '220.00',
      totalAmount: '1220.00',
      sourceHash: 'h',
      ...fields,
    })
    .returning();
  return row?.id ?? '';
}

async function installment(c: Company, invoiceId: string, fields: Partial<typeof invoicePayments.$inferInsert> = {}) {
  const [row] = await db
    .insert(invoicePayments)
    .values({
      organizationId: c.organizationId,
      invoiceId,
      ficPaymentId: randomUUID(),
      amount: '1220.00',
      status: 'not_paid',
      dueDate: '2026-04-01',
      sourceHash: 'h',
      ...fields,
    })
    .returning();
  return row?.id ?? '';
}

const rowsOf = (c: Company) =>
  db.select().from(commissions).where(eq(commissions.organizationId, c.organizationId)).orderBy(commissions.accruedOn, commissions.id);

const recalc = (c: Company) => recalculateCommissionsFor(db, c.organizationId, NOW);

describe('ricalcolo sul database', () => {
  it('fatturato: matura alla fattura, diventa liquidabile quando la rata risulta pagata; ripetuto senza differenze', async () => {
    const c = await company();
    await agreementFor(c);
    const invoice = await issued(c);
    const rate = await installment(c, invoice);
    expect(await recalc(c)).toMatchObject({ created: 1, madePayable: 0 });
    expect(await rowsOf(c)).toEqual([
      expect.objectContaining({ invoiceId: invoice, baseAmount: '1000.00', amount: '100.00', status: 'accrued', accruedOn: '2026-03-01' }),
    ]);
    expect(await recalc(c)).toEqual({
      created: 0,
      madePayable: 0,
      revertedToAccrued: 0,
      anomaliesFlagged: 0,
      anomaliesCleared: 0,
      reviewsOpened: 0,
      notices: [],
    });
    await db.update(invoicePayments).set({ status: 'paid', paidOn: '2026-04-02' }).where(eq(invoicePayments.id, rate));
    expect(await recalc(c)).toMatchObject({ created: 0, madePayable: 1 });
    expect((await rowsOf(c))[0]?.status).toBe('payable');
    // rata tornata da pagare: la riga non pagata torna maturata, con l'anomalia
    await db.update(invoicePayments).set({ status: 'not_paid', paidOn: null }).where(eq(invoicePayments.id, rate));
    expect(await recalc(c)).toMatchObject({ revertedToAccrued: 1, anomaliesFlagged: 1 });
    expect((await rowsOf(c))[0]).toMatchObject({ status: 'accrued', anomalyCode: 'INVOICE_NO_LONGER_PAID', anomalySince: expect.any(String) });
  });

  it('incassato: una riga per rata pagata, la seconda prende il resto; documento sparito ⇒ anomalia', async () => {
    const c = await company();
    await agreementFor(c, { base: 'collected' });
    const invoice = await issued(c, { netAmount: '100.00', vatAmount: '22.00', totalAmount: '122.00' });
    await installment(c, invoice, { amount: '40.67', status: 'paid', paidOn: '2026-04-03', dueDate: '2026-04-01' });
    const second = await installment(c, invoice, { amount: '81.33', dueDate: '2026-05-01' });
    await recalc(c);
    await db.update(invoicePayments).set({ status: 'paid', paidOn: '2026-05-02' }).where(eq(invoicePayments.id, second));
    expect(await recalc(c)).toMatchObject({ created: 1 });
    const rows = await rowsOf(c);
    expect(rows.map((row) => [row.baseAmount, row.amount, row.status, row.accruedOn])).toEqual([
      ['33.34', '3.33', 'payable', '2026-04-03'],
      ['66.66', '6.67', 'payable', '2026-05-02'],
    ]);
    await db.update(invoices).set({ missingSince: NOW }).where(eq(invoices.id, invoice));
    expect(await recalc(c)).toMatchObject({ anomaliesFlagged: 2, created: 0 });
    expect((await rowsOf(c)).map((row) => [row.amount, row.anomalyCode])).toEqual([
      ['3.33', 'INVOICE_MISSING'],
      ['6.67', 'INVOICE_MISSING'],
    ]);
  });

  it('valore del contratto: matura quando il contratto è attivo; senza valore segnala', async () => {
    const c = await company();
    const [contract] = await db
      .insert(contracts)
      .values({ organizationId: c.organizationId, clientId: c.clientId, code: 'C-1', title: 'Sito', kind: 'one_off' })
      .returning();
    await agreementFor(c, { scope: 'contract', contractId: contract?.id ?? '', clientId: null, base: 'contract_value', ratePercent: '5' });
    expect(await recalc(c)).toMatchObject({ created: 0, notices: [] });
    await db.update(contracts).set({ status: 'active', signedOn: '2026-02-01' }).where(eq(contracts.id, contract?.id ?? ''));
    expect((await recalc(c)).notices).toEqual([expect.objectContaining({ code: 'CONTRACT_VALUE_MISSING' })]);
    await db.update(contracts).set({ totalAmount: '20000.00' }).where(eq(contracts.id, contract?.id ?? ''));
    expect(await recalc(c)).toMatchObject({ created: 1 });
    expect(await recalc(c)).toMatchObject({ created: 0 });
    expect((await rowsOf(c))[0]).toMatchObject({ contractId: contract?.id, invoiceId: null, amount: '1000.00', status: 'accrued' });
  });

  it('nota di credito al cliente con righe ⇒ esame aperto una volta sola, nessuna provvigione', async () => {
    const c = await company();
    await agreementFor(c);
    await issued(c);
    const note = await issued(c, { documentType: 'credit_note', issueDate: '2026-04-01', netAmount: '100.00', totalAmount: '122.00' });
    expect(await recalc(c)).toMatchObject({ created: 1, reviewsOpened: 1 });
    expect(await recalc(c)).toMatchObject({ created: 0, reviewsOpened: 0 });
    const reviews = await db
      .select()
      .from(commissionCreditNoteReviews)
      .where(eq(commissionCreditNoteReviews.organizationId, c.organizationId));
    expect(reviews).toEqual([expect.objectContaining({ creditNoteId: note, clientId: c.clientId, status: 'open' })]);
    expect((await rowsOf(c)).every((row) => row.invoiceId !== note)).toBe(true);
  });

  it('isolamento: il ricalcolo di un\'azienda non tocca l\'altra', async () => {
    const a = await company();
    const b = await company();
    await agreementFor(a);
    await issued(a);
    await agreementFor(b);
    await issued(b);
    await db.transaction((tx) => recalculateCommissions(tx, a.organizationId, NOW));
    expect(await rowsOf(a)).toHaveLength(1);
    expect(await rowsOf(b)).toHaveLength(0);
    const rowsB = await db.select().from(commissions).where(and(eq(commissions.organizationId, b.organizationId)));
    expect(rowsB).toEqual([]);
  });

  it('due ricalcoli in parallelo non creano doppioni (blocco per azienda)', async () => {
    const c = await company();
    await agreementFor(c);
    for (let i = 0; i < 5; i++) await issued(c, { number: String(i) });
    const results = await Promise.all([recalc(c), recalc(c)]);
    expect(results.map((r) => r.created).sort()).toEqual([0, 5]);
    expect(await rowsOf(c)).toHaveLength(5);
  });
});
