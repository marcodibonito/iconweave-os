import { createHash, randomBytes } from 'node:crypto';
import type {
  CommissionSummaryResponse,
  FinanceDashboardResponse,
  InvoiceListResponse,
  InvoiceMonthlySummaryResponse,
} from '@iconweave/contracts';
import { FINANCE_SIGNAL_CODES } from '@iconweave/contracts';
import { schema, seedOwner } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, NOW, startHarness } from '../testing/crm-harness.js';

// Cruscotto dell'amministrazione via HTTP su PostgreSQL reale, con dati costruiti apposta (oggi = 13/11/2026 a Roma):
// ritenuta d'acconto, nota di credito, rata rimossa e rata stornata, due valute, documento non più presente, rata che
// scade oggi, F24 in bozza senza importo, F24 scaduto, abbonamenti con periodicità diverse e sospesi, trattative vinte
// e perse (una chiusa a mezzanotte di Roma), lead. Si controllano i numeri dei nove blocchi, la coerenza con
// `GET /invoices` e `monthly-summary` e con il riepilogo delle provvigioni, i segnali, l'isolamento tra aziende, il caso
// «incassi non registrati» (azienda B), l'azienda senza dati, 401 e 400.

let h: Harness;
let api: Api;
let body: FinanceDashboardResponse;
const ids: Record<string, string> = {};
let emptySession = '';

const dashboard = (query = '', session?: string | null) =>
  api<FinanceDashboardResponse>(`/finance/dashboard${query}`, session === undefined ? undefined : { session });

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

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  const db = h.db;
  const org = h.organizationA;
  const one = <T extends { id: string }>(rows: T[]) => rows[0]?.id ?? '';

  const client = async (name: string, organizationId = org) =>
    one(await db.insert(schema.clients).values({ organizationId, kind: 'company', name }).returning({ id: schema.clients.id }));
  const supplier = async (name: string, kind: 'supplier' | 'sales_agent' = 'supplier') =>
    one(await db.insert(schema.suppliers).values({ organizationId: org, kind, name }).returning({ id: schema.suppliers.id }));
  ids.c1 = await client('Rossi Srl');
  ids.c2 = await client('Bianchi Spa');
  ids.c3 = await client('Verdi Snc');
  ids.s1 = await supplier('Hosting Spa');
  ids.s2 = await supplier('Consulenze Srl');
  ids.agent = await supplier('Agente Esposito', 'sales_agent');

  let n = 0;
  const invoice = async (fields: Partial<typeof schema.invoices.$inferInsert>, organizationId = org) => {
    n += 1;
    return one(
      await db
        .insert(schema.invoices)
        .values({
          organizationId,
          direction: 'issued',
          ficDocumentId: `doc-${n}`,
          number: `${n}/A`,
          issueDate: '2026-01-01',
          netAmount: '0.00',
          vatAmount: '0.00',
          totalAmount: '0.00',
          sourceHash: 'h',
          ...fields,
        })
        .returning({ id: schema.invoices.id }),
    );
  };
  let p = 0;
  const installment = async (invoiceId: string, fields: Partial<typeof schema.invoicePayments.$inferInsert>, organizationId = org) => {
    p += 1;
    await db.insert(schema.invoicePayments).values({
      organizationId,
      invoiceId,
      ficPaymentId: `p-${p}`,
      amount: '0.00',
      status: 'not_paid',
      sourceHash: 'h',
      ...fields,
    });
  };

  // --- emesse 2026 (euro)
  const i1 = await invoice({ clientId: ids.c1, issueDate: '2026-01-15', netAmount: '1000.00', vatAmount: '220.00', totalAmount: '1220.00' });
  await installment(i1, { amount: '1220.00', dueDate: '2026-02-14', status: 'paid', paidOn: '2026-02-14' }); // 30 giorni
  // ritenuta d'acconto: la rata è il totale meno la ritenuta
  const i2 = await invoice({ clientId: ids.c1, issueDate: '2026-03-10', netAmount: '2000.00', vatAmount: '440.00', totalAmount: '2440.00' });
  await installment(i2, { amount: '2040.00', dueDate: '2026-05-09', status: 'paid', paidOn: '2026-05-09' }); // 60 giorni
  const i3 = await invoice({ clientId: ids.c2, issueDate: '2026-06-01', netAmount: '500.00', vatAmount: '110.00', totalAmount: '610.00' });
  await installment(i3, { amount: '305.00', dueDate: '2026-07-01' }); // scaduta da 135 giorni
  await installment(i3, { amount: '305.00', dueDate: '2026-12-01' }); // tra 18 giorni
  const i4 = await invoice({ clientId: ids.c3, issueDate: '2026-09-01', netAmount: '300.00', vatAmount: '66.00', totalAmount: '366.00' });
  await installment(i4, { amount: '366.00', dueDate: '2026-10-14' }); // scaduta da 30 giorni esatti
  await installment(i4, { amount: '999.00', dueDate: '2026-10-01', removedAt: '2026-11-01T00:00:00Z' }); // rimossa: fuori
  await installment(i4, { amount: '50.00', dueDate: '2026-10-01', status: 'reversed' }); // stornata: fuori
  const nc1 = await invoice({
    clientId: ids.c2,
    documentType: 'credit_note',
    number: '1/NC',
    issueDate: '2026-07-01',
    netAmount: '100.00',
    vatAmount: '22.00',
    totalAmount: '122.00',
  });
  await installment(nc1, { amount: '122.00', dueDate: '2026-08-01' }); // nota di credito scaduta: si sottrae
  const i5 = await invoice({ clientId: ids.c2, issueDate: '2026-04-01', netAmount: '999.99', vatAmount: '0.00', totalAmount: '999.99', currency: 'USD' });
  await installment(i5, { amount: '999.99', dueDate: '2026-05-01', currency: 'USD' }); // altra valuta
  // non più presente in Fatture in Cloud, senza rate
  await invoice({ clientId: ids.c2, issueDate: '2026-10-05', netAmount: '50.00', vatAmount: '11.00', totalAmount: '61.00', missingSince: '2026-11-10T00:00:00Z' });
  const i7 = await invoice({ clientId: ids.c3, issueDate: '2026-10-13', netAmount: '100.00', vatAmount: '22.00', totalAmount: '122.00' });
  await installment(i7, { amount: '61.00', dueDate: '2026-11-13' }); // scade oggi: non scaduta
  await installment(i7, { amount: '61.00', dueDate: '2027-01-20' }); // tra 68 giorni

  // --- emesse 2025: cinque rate pagate a 10, 20, 30, 40, 50 giorni e una a 30
  const i8 = await invoice({ clientId: ids.c1, issueDate: '2025-02-01', netAmount: '1500.00', vatAmount: '330.00', totalAmount: '1830.00' });
  for (const paidOn of ['2025-02-11', '2025-02-21', '2025-03-03', '2025-03-13', '2025-03-23']) {
    await installment(i8, { amount: '366.00', dueDate: paidOn, status: 'paid', paidOn });
  }
  const i9 = await invoice({ clientId: ids.c2, issueDate: '2025-09-10', netAmount: '800.00', vatAmount: '176.00', totalAmount: '976.00' });
  await installment(i9, { amount: '976.00', dueDate: '2025-10-10', status: 'paid', paidOn: '2025-10-10' });

  // --- ricevute
  const received = (fields: Partial<typeof schema.invoices.$inferInsert>) => invoice({ direction: 'received', ...fields });
  const r1 = await received({ supplierId: ids.s1, issueDate: '2026-02-01', netAmount: '300.00', vatAmount: '66.00', totalAmount: '366.00' });
  await installment(r1, { amount: '366.00', dueDate: '2026-03-03', status: 'paid', paidOn: '2026-03-03' });
  const r2 = await received({ supplierId: ids.s1, issueDate: '2026-10-01', netAmount: '200.00', vatAmount: '44.00', totalAmount: '244.00' });
  await installment(r2, { amount: '244.00', dueDate: '2026-10-31' }); // scaduta da 13 giorni
  const r3 = await received({ supplierId: ids.s2, issueDate: '2026-11-01', netAmount: '400.00', vatAmount: '88.00', totalAmount: '488.00' });
  await installment(r3, { amount: '488.00', dueDate: '2026-12-13' }); // 30 giorni esatti: dentro la finestra
  await received({
    supplierId: ids.s1,
    documentType: 'credit_note',
    number: 'R-NC',
    issueDate: '2026-05-01',
    netAmount: '50.00',
    vatAmount: '11.00',
    totalAmount: '61.00',
  });
  const r5 = await received({ supplierId: ids.s2, issueDate: '2025-03-01', netAmount: '1000.00', vatAmount: '220.00', totalAmount: '1220.00' });
  await installment(r5, { amount: '1220.00', dueDate: '2025-04-01', status: 'paid', paidOn: '2025-04-01' });

  // --- F24
  const tax = (fields: Partial<typeof schema.taxPayments.$inferInsert>) =>
    db.insert(schema.taxPayments).values({ organizationId: org, title: 'F24', referenceYear: 2026, source: 'manual', ...fields });
  await tax({ status: 'to_pay', amount: '500.00', dueOn: '2026-11-16' });
  await tax({ status: 'to_pay', amount: '100.00', dueOn: '2026-11-01' }); // scaduto
  await tax({ status: 'draft', source: 'email', sourceRef: 'msg-1' }); // da compilare
  await tax({ status: 'paid', amount: '70.00', dueOn: '2026-11-20', paidOn: '2026-11-10', receiptRef: 'Q-1', confirmedBy: h.userA });
  await tax({ status: 'cancelled', amount: '80.00', dueOn: '2026-11-20' });

  // --- abbonamenti
  ids.contract = one(
    await db
      .insert(schema.contracts)
      .values({ organizationId: org, clientId: ids.c1, code: 'K-1', title: 'Assistenza', kind: 'recurring', status: 'active' })
      .returning({ id: schema.contracts.id }),
  );
  const subscription = (fields: Partial<typeof schema.subscriptions.$inferInsert>) =>
    db.insert(schema.subscriptions).values({
      organizationId: org,
      direction: 'sold',
      clientId: ids.c1,
      contractId: ids.contract,
      serviceName: 'Servizio',
      period: 'monthly',
      amount: '0.00',
      startsOn: '2026-01-01',
      nextRenewalOn: '2027-01-01',
      ...fields,
    });
  await subscription({ period: 'monthly', amount: '100.00', nextRenewalOn: '2026-12-01' });
  await subscription({ period: 'quarterly', amount: '300.00', nextRenewalOn: '2027-01-05' });
  await subscription({ period: 'semiannual', amount: '600.00', nextRenewalOn: '2027-03-01' });
  await subscription({ period: 'yearly', amount: '1200.00', status: 'suspended' });
  const purchased = { direction: 'purchased', clientId: null, contractId: null, supplierId: ids.s1 } as const;
  await subscription({ ...purchased, period: 'yearly', amount: '240.00', nextRenewalOn: '2026-12-10' });
  await subscription({ ...purchased, period: 'monthly', amount: '10.00', currency: 'USD', nextRenewalOn: '2026-11-20' });
  await subscription({ ...purchased, period: 'monthly', amount: '20.00', status: 'cancelled', cancelledOn: '2026-10-01' });

  // --- trattative e lead
  const opportunity = (fields: Partial<typeof schema.opportunities.$inferInsert>) =>
    db.insert(schema.opportunities).values({ organizationId: org, clientId: ids.c1, title: 'Trattativa', ...fields });
  await opportunity({ stage: 'open', estimatedValue: '5000.00' });
  await opportunity({ stage: 'proposal' });
  await opportunity({ stage: 'won', estimatedValue: '3000.00', updatedAt: '2026-06-01T10:00:00Z' });
  await opportunity({ stage: 'lost', estimatedValue: '1000.00', lostReason: 'Prezzo', updatedAt: '2026-09-01T10:00:00Z' });
  // 23:30 UTC del 13/11/2025 = 00:30 del 14/11/2025 a Roma: dentro gli ultimi 12 mesi
  await opportunity({ stage: 'lost', lostReason: 'Tempi', updatedAt: '2025-11-13T23:30:00Z' });
  // 22:30 UTC del 13/11/2025 = 23:30 del 13/11/2025 a Roma: fuori
  await opportunity({ stage: 'won', estimatedValue: '9000.00', updatedAt: '2025-11-13T22:30:00Z' });
  const lead = (status: string, fields: Partial<typeof schema.leads.$inferInsert> = {}) =>
    db.insert(schema.leads).values({ organizationId: org, source: 'manual', receivedAt: NOW, legalBasis: 'contatto spontaneo', status, ...fields });
  await lead('new');
  await lead('qualifying');
  await lead('qualified');
  await lead('discarded', { discardedReason: 'Fuori target' });

  // --- provvigioni: accordo sulle fatture di Rossi (10% dell'imponibile), maturate e liquidabili perché pagate
  const agreement = await api('/commission-agreements', {
    body: { supplierId: ids.agent, scope: 'client_invoices', clientId: ids.c1, base: 'invoiced', ratePercent: '10', validFrom: '2026-01-01' },
  });
  if (agreement.status !== 201) throw new Error(`accordo non creato: ${agreement.status} ${JSON.stringify(agreement.body)}`);

  // --- azienda B: una fattura scaduta e nessun incasso registrato
  const clientB = await client('Cliente di B', h.organizationB);
  const b1 = await invoice({ clientId: clientB, issueDate: '2026-05-01', netAmount: '700.00', vatAmount: '154.00', totalAmount: '854.00' }, h.organizationB);
  await installment(b1, { amount: '854.00', dueDate: '2026-06-01' }, h.organizationB);

  // --- azienda C: nessun dato
  const c = await seedOwner(db, { organizationName: 'Azienda C', email: 'c@example.test', fullName: 'Proprietario C' });
  emptySession = await sessionFor(c.organizationId, c.userId);

  const reply = await dashboard('?year=2026');
  if (reply.status !== 200) throw new Error(`cruscotto: ${reply.status} ${JSON.stringify(reply.body)}`);
  body = reply.body;
});

afterAll(async () => {
  await h?.close();
});

describe('richiesta', () => {
  it('401 senza sessione', async () => {
    expect((await dashboard('', null)).status).toBe(401);
  });

  it('anno non valido ⇒ 400 con il campo', async () => {
    for (const year of ['1999', '2100', 'abcd', '26']) {
      const reply = await api<{ code: string; field: string }>(`/finance/dashboard?year=${year}`);
      expect(reply.status).toBe(400);
      expect(reply.body).toMatchObject({ code: 'REQUEST_INVALID', field: 'year' });
    }
    expect((await api('/finance/dashboard?year=2026&other=1')).status).toBe(400);
  });

  it('anno predefinito: quello in corso a Roma; oggi a Roma', async () => {
    const reply = await dashboard();
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ year: 2026, currentYear: 2026, today: '2026-11-13', currency: 'EUR', generatedAt: NOW });
  });
});

describe('andamento', () => {
  it('ricavi e costi per mese: imponibile, note di credito sottratte, documento non più presente contato, dollari fuori', () => {
    const months = body.trend.current.months;
    expect(months[0]).toMatchObject({ month: 1, revenue: '1000.00', costs: '0.00', margin: '1000.00', issuedDocuments: 1 });
    expect(months[1]).toMatchObject({ revenue: '0.00', costs: '300.00', margin: '-300.00', receivedDocuments: 1 });
    expect(months[2]?.revenue).toBe('2000.00'); // con la ritenuta conta l'imponibile, non la rata
    expect(months[3]).toMatchObject({ revenue: '0.00', issuedDocuments: 0 }); // aprile: solo la fattura in dollari
    expect(months[4]?.costs).toBe('-50.00'); // nota di credito ricevuta
    expect(months[6]?.revenue).toBe('-100.00'); // nota di credito emessa
    expect(months[9]).toMatchObject({ revenue: '150.00', issuedDocuments: 2, costs: '200.00' });
    expect(months[10]).toMatchObject({ revenue: '0.00', costs: '400.00' });
    expect(body.trend.current.total).toEqual({ revenue: '3850.00', costs: '850.00', margin: '3000.00', issuedDocuments: 7, receivedDocuments: 4 });
    expect(body.trend.previous.total).toEqual({ revenue: '2300.00', costs: '1000.00', margin: '1300.00', issuedDocuments: 2, receivedDocuments: 1 });
  });

  it('confronto alla pari fino a novembre, variazioni con una cifra decimale', () => {
    const { comparable } = body.trend;
    expect(comparable).toMatchObject({
      throughMonth: 11,
      partial: true,
      future: false,
      period: { from: '2026-01-01', to: '2026-11-30' },
      previousPeriod: { from: '2025-01-01', to: '2025-11-30' },
    });
    expect(comparable.current).toMatchObject({ revenue: '3850.00', costs: '850.00' });
    expect(comparable.change).toEqual({
      revenue: { value: '67.4', reason: null }, // 1550 / 2300 = 67,39%
      costs: { value: '-15.0', reason: null },
      margin: { value: '130.8', reason: null }, // 1700 / 1300 = 130,77%
    });
  });

  it('dichiara cosa conta e cosa esclude', () => {
    expect(body.trend.basis.codes).toEqual(expect.arrayContaining(['NET_AMOUNT', 'CREDIT_NOTES_SUBTRACTED', 'EUR_ONLY', 'MISSING_DOCUMENTS_INCLUDED', 'INVOICES_ONLY']));
    expect(body.trend.basis).toMatchObject({ counted: 14, missingDocuments: 1 });
    expect(body.trend.basis.excluded).toEqual([{ code: 'OTHER_CURRENCY', count: 1, currency: 'USD', amount: null }]);
    expect(body.trend.links.revenue).toEqual({ list: 'invoice_monthly_summary', query: { direction: 'issued', year: '2026' } });
  });

  it('ogni mese coincide con la somma degli imponibili di GET /invoices e con i conteggi di monthly-summary', async () => {
    const summaries = {
      issued: (await api<InvoiceMonthlySummaryResponse>('/invoices/monthly-summary?direction=issued&year=2026')).body,
      received: (await api<InvoiceMonthlySummaryResponse>('/invoices/monthly-summary?direction=received&year=2026')).body,
    };
    for (let month = 1; month <= 12; month += 1) {
      const from = `2026-${String(month).padStart(2, '0')}-01`;
      const to = `2026-${String(month).padStart(2, '0')}-${new Date(Date.UTC(2026, month, 0)).getUTCDate()}`;
      const trendMonth = body.trend.current.months[month - 1];
      for (const direction of ['issued', 'received'] as const) {
        const list = await api<InvoiceListResponse>(`/invoices?direction=${direction}&from=${from}&to=${to}&limit=1`);
        const eur = list.body.totals.byCurrency.find((item) => item.currency === 'EUR');
        expect(eur?.netAmount ?? '0.00').toBe(direction === 'issued' ? trendMonth?.revenue : trendMonth?.costs);
        expect(eur?.count ?? 0).toBe(direction === 'issued' ? trendMonth?.issuedDocuments : trendMonth?.receivedDocuments);
        const summaryEur = summaries[direction].months[month - 1]?.byCurrency.find((item) => item.currency === 'EUR');
        expect(summaryEur?.count ?? 0).toBe(eur?.count ?? 0);
      }
    }
  });

  it('anno passato: confronto sull’anno intero, trimestri tutti conclusi', async () => {
    const past = (await dashboard('?year=2025')).body;
    expect(past.trend.comparable).toMatchObject({ throughMonth: 12, partial: false, period: { from: '2025-01-01', to: '2025-12-31' } });
    expect(past.trend.current.total.revenue).toBe('2300.00');
    expect(past.trend.comparable.change.revenue).toEqual({ value: null, reason: 'NON_POSITIVE_BASE' }); // nessun ricavo nel 2024
    expect(past.vatEstimate.quarters.map((quarter) => quarter.status)).toEqual(['closed', 'closed', 'closed', 'closed']);
    expect(past.notEvaluated.find((item) => item.code === 'COSTS_OUTPACING_REVENUE')?.reason).toBe('NO_PREVIOUS_YEAR');
  });
});

describe('crediti', () => {
  it('rate valide non pagate: rimossa e stornata fuori, nota di credito sottratta, rata di oggi non scaduta', () => {
    const r = body.receivables;
    expect(r).toMatchObject({
      open: '976.00', // 305 + 305 + 366 − 122 + 61 + 61
      installments: 6,
      overdue: '549.00', // 305 + 366 − 122
      overdueInstallments: 3,
      notOverdue: '427.00',
      undated: { amount: '0.00', installments: 0 },
      overdueShare: { value: '56.3', reason: null }, // 549 / 976 = 56,25% ⇒ 56,3
    });
    expect(r.buckets).toEqual([
      { code: 'days_1_30', fromDays: 1, toDays: 30, amount: '366.00', installments: 1 }, // 30 giorni esatti
      { code: 'days_31_60', fromDays: 31, toDays: 60, amount: '0.00', installments: 0 },
      { code: 'days_61_90', fromDays: 61, toDays: 90, amount: '0.00', installments: 0 },
      { code: 'days_over_90', fromDays: 91, toDays: null, amount: '183.00', installments: 2 }, // 305 − 122
    ]);
    expect(r.dataQuality).toEqual([]);
    expect(r.basis.excluded).toEqual([
      { code: 'OTHER_CURRENCY', count: 1, currency: 'USD', amount: null },
      { code: 'NO_VALID_INSTALLMENTS', count: 1, currency: null, amount: '61.00' },
    ]);
  });

  it('tempo medio di incasso: null con meno di 5 rate pagate; sui 12 mesi prima la media ponderata', () => {
    const { collectionDays } = body.receivables;
    expect(collectionDays.current).toEqual({
      value: null,
      reason: 'INSUFFICIENT_DATA',
      period: { from: '2025-11-14', to: '2026-11-13' },
      installments: 2,
      amount: '3260.00',
      minimumInstallments: 5,
    });
    // (366 × (10+20+30+40+50) + 976 × 30) / 2806 = 30
    expect(collectionDays.previous).toMatchObject({ value: 30, reason: null, installments: 6, amount: '2806.00', period: { from: '2024-11-14', to: '2025-11-13' } });
    expect(collectionDays.changeDays).toBeNull();
  });

  it('primi clienti per scaduto, con la rata più vecchia e il rimando alle fatture', () => {
    expect(body.receivables.topOverdueClients).toEqual([
      { clientId: ids.c3, name: 'Verdi Snc', overdue: '366.00', installments: 1, oldestDueDate: '2026-10-14', link: { list: 'invoices', query: { direction: 'issued', clientId: ids.c3 } } },
      { clientId: ids.c2, name: 'Bianchi Spa', overdue: '183.00', installments: 2, oldestDueDate: '2026-07-01', link: { list: 'invoices', query: { direction: 'issued', clientId: ids.c2 } } },
    ]);
  });
});

describe('debiti', () => {
  it('da pagare, scaduto, in scadenza entro 30 giorni (ultimo giorno compreso), primi fornitori', () => {
    const p = body.payables;
    expect(p).toMatchObject({ open: '732.00', overdue: '244.00', overdueInstallments: 1, notOverdue: '488.00', overdueShare: { value: '33.3' } });
    expect(p.dueSoon).toEqual({ days: 30, period: { from: '2026-11-13', to: '2026-12-13' }, amount: '488.00', installments: 1 });
    expect(p.buckets[0]).toMatchObject({ code: 'days_1_30', amount: '244.00' });
    expect(p.paymentDays.current).toMatchObject({ value: null, reason: 'INSUFFICIENT_DATA', installments: 1 });
    expect(p.topSuppliers.map((item) => [item.name, item.open, item.overdue, item.oldestDueDate])).toEqual([
      ['Consulenze Srl', '488.00', '0.00', '2026-12-13'],
      ['Hosting Spa', '244.00', '244.00', '2026-10-31'],
    ]);
    expect(p.basis.excluded).toEqual([{ code: 'NO_VALID_INSTALLMENTS', count: 1, currency: null, amount: '-61.00' }]);
  });
});

describe('cassa attesa', () => {
  it('finestre cumulative da oggi: rate, F24 con importo e provvigioni liquidabili', async () => {
    const summary = (await api<CommissionSummaryResponse>('/commissions/summary')).body;
    const payable = summary.items.filter((item) => item.currency === 'EUR').reduce((sum, item) => sum + Number(item.payable.replace('.', '')), 0);
    expect(body.cashOutlook.commissionsPayable).toMatchObject({ amount: '300.00', rows: 2 });
    expect(payable).toBe(30000); // stesso residuo liquidabile del riepilogo delle provvigioni
    const [w30, w60, w90] = body.cashOutlook.windows;
    expect(w30).toEqual({
      days: 30,
      period: { from: '2026-11-13', to: '2026-12-13' },
      inflows: '366.00', // 305 (1/12) + 61 (oggi)
      inflowInstallments: 2,
      outflows: { supplierInstallments: '488.00', taxPayments: '500.00', commissions: '300.00', total: '1288.00' },
      outflowInstallments: 1,
      taxPaymentCount: 1,
      balance: '-922.00',
    });
    expect(w60).toMatchObject({ period: { to: '2027-01-12' }, inflows: '366.00', balance: '-922.00' });
    expect(w90).toMatchObject({ period: { to: '2027-02-11' }, inflows: '427.00', balance: '-861.00' });
  });

  it('già scaduto a parte; F24 da compilare contati e non sommati; pagati e annullati fuori', () => {
    const cash = body.cashOutlook;
    expect(cash.alreadyOverdue).toEqual({
      receivables: '549.00',
      receivableInstallments: 3,
      payables: '244.00',
      payableInstallments: 1,
      taxPayments: '100.00',
      taxPaymentCount: 1,
    });
    expect(cash.taxPaymentsToComplete).toEqual({ count: 1, link: { list: 'tax_payments', query: { status: 'draft' } } });
    expect(cash.basis.codes).toEqual(expect.arrayContaining(['NOT_BANK_BALANCE', 'SUBSCRIPTIONS_EXCLUDED']));
    expect(cash.basis.excluded).toEqual(
      expect.arrayContaining([
        { code: 'OTHER_CURRENCY', count: 1, currency: 'USD', amount: null },
        { code: 'TAX_PAYMENT_TO_COMPLETE', count: 1, currency: null, amount: null },
      ]),
    );
    expect(cash.disclaimer).toContain('Non è un saldo di banca');
  });
});

describe('IVA', () => {
  it('per trimestre: emesse meno ricevute, note di credito sottratte, trimestre in corso parziale', () => {
    const v = body.vatEstimate;
    expect(v.quarters.map((q) => [q.quarter, q.status, q.issuedVat, q.receivedVat, q.balance])).toEqual([
      [1, 'closed', '660.00', '66.00', '594.00'],
      [2, 'closed', '110.00', '-11.00', '121.00'],
      [3, 'closed', '44.00', '0.00', '44.00'],
      [4, 'partial', '33.00', '132.00', '-99.00'],
    ]);
    expect(v.total).toEqual({ issuedVat: '847.00', receivedVat: '187.00', balance: '660.00' });
    expect(v.disclaimer).toContain('non è la liquidazione');
    expect(v.basis.codes).toContain('NOT_VAT_SETTLEMENT');
  });
});

describe('concentrazione', () => {
  it('primi clienti e fornitori con quota e cumulata; il rimando ritrova l’importo', async () => {
    const { clients, suppliers } = body.concentration;
    expect(clients).toMatchObject({ total: '3850.00', counterparties: 3 });
    expect(clients.top.map((item) => [item.name, item.amount, item.share.value, item.cumulativeShare.value, item.documents])).toEqual([
      ['Rossi Srl', '3000.00', '77.9', '77.9', 2],
      ['Bianchi Spa', '450.00', '11.7', '89.6', 3],
      ['Verdi Snc', '400.00', '10.4', '100.0', 2],
    ]);
    expect(suppliers.top.map((item) => [item.name, item.amount, item.share.value])).toEqual([
      ['Hosting Spa', '450.00', '52.9'],
      ['Consulenze Srl', '400.00', '47.1'],
    ]);
    for (const item of [...clients.top, ...suppliers.top]) {
      const list = await api<InvoiceListResponse>(`/invoices?${new URLSearchParams(item.link.query).toString()}&limit=1`);
      expect(list.body.totals.byCurrency.find((total) => total.currency === 'EUR')?.netAmount).toBe(item.amount);
    }
  });
});

describe('ricorrente', () => {
  it('venduti e acquistati attivi riportati all’anno; sospesi e disdetti fuori; rinnovi a 30 e 60 giorni', () => {
    const r = body.recurring;
    expect(r.sold).toMatchObject({ active: 3, annual: '3600.00', monthly: '300.00', suspended: 1 });
    expect(r.sold.byPeriod).toEqual([
      { period: 'monthly', count: 1, periodAmount: '100.00', annual: '1200.00' },
      { period: 'quarterly', count: 1, periodAmount: '300.00', annual: '1200.00' },
      { period: 'semiannual', count: 1, periodAmount: '600.00', annual: '1200.00' },
    ]);
    expect(r.purchased).toMatchObject({ active: 1, annual: '240.00', monthly: '20.00', suspended: 0 });
    expect(r.difference).toEqual({ monthly: '280.00', annual: '3360.00' });
    expect(r.renewals).toEqual([
      { days: 30, period: { from: '2026-11-13', to: '2026-12-13' }, sold: { count: 1, amount: '100.00' }, purchased: { count: 1, amount: '240.00' } },
      { days: 60, period: { from: '2026-11-13', to: '2027-01-12' }, sold: { count: 2, amount: '400.00' }, purchased: { count: 1, amount: '240.00' } },
    ]);
    expect(r.basis.excluded).toEqual([{ code: 'OTHER_CURRENCY', count: 1, currency: 'USD', amount: null }]);
  });
});

describe('vendite in arrivo', () => {
  it('aperte con valore, chiuse negli ultimi 12 mesi (con la mezzanotte di Roma), quota di vinte, lead da qualificare', () => {
    const p = body.pipeline;
    expect(p.open).toMatchObject({ count: 2, value: '5000.00', withoutValue: 1 });
    expect(p.closed).toMatchObject({
      period: { from: '2025-11-14', to: '2026-11-13' },
      won: { count: 1, value: '3000.00' },
      lost: { count: 2, value: '1000.00' },
      winRate: { value: '33.3', reason: null },
    });
    expect(p.leadsToQualify).toMatchObject({ count: 2, new: 1, qualifying: 1 });
    expect(p.basis.excluded).toEqual([{ code: 'NO_ESTIMATED_VALUE', count: 1, currency: null, amount: null }]);
  });
});

describe('segnali', () => {
  it('scattano quelli attesi, ordinati per gravità, con numero e soglia', () => {
    expect(body.signals.map((signal) => [signal.code, signal.severity, signal.trigger])).toEqual([
      ['OVERDUE_RECEIVABLES_HIGH', 'warning', 'OVERDUE_SHARE'],
      ['CLIENT_CONCENTRATION', 'warning', 'TOP_CLIENT_SHARE'],
      ['NEGATIVE_CASH_OUTLOOK', 'warning', 'NEGATIVE_BALANCE'],
      ['OVERDUE_PAYABLES', 'warning', 'TAX_PAYMENTS_OVERDUE'],
      ['REVENUE_DECLINE', 'attention', 'REVENUE_CHANGE'],
      ['PURCHASED_RENEWALS_SOON', 'attention', 'RENEWALS_COUNT'],
    ]);
    const byCode = Object.fromEntries(body.signals.map((signal) => [signal.code, signal]));
    expect(byCode.OVERDUE_RECEIVABLES_HIGH).toMatchObject({ measured: { unit: 'percent', value: '56.3' }, threshold: { value: '40.0' } });
    expect(byCode.CLIENT_CONCENTRATION).toMatchObject({ measured: { value: '77.9' }, note: null, period: { from: '2026-01-01', to: '2026-12-31' } });
    expect(byCode.NEGATIVE_CASH_OUTLOOK).toMatchObject({ measured: { unit: 'amount', value: '-922.00', currency: 'EUR' } });
    expect(byCode.OVERDUE_PAYABLES).toMatchObject({ measured: { unit: 'count', value: 1 } });
    // agosto–ottobre 2026 (450) contro agosto–ottobre 2025 (800): −43,75%
    expect(byCode.REVENUE_DECLINE).toMatchObject({ measured: { value: '-43.8' }, period: { from: '2026-08-01', to: '2026-10-31' } });
    expect(body.notEvaluated).toEqual([{ code: 'SLOW_COLLECTION', reason: 'INSUFFICIENT_DATA', message: expect.any(String) }]);
    expect([...body.evaluated, ...body.notEvaluated.map((item) => item.code)].sort()).toEqual([...FINANCE_SIGNAL_CODES].sort());
    expect(body.thresholds.signals.OVERDUE_RECEIVABLES_HIGH).toEqual({ attentionPercent: 20, warningPercent: 40 });
  });

  it('a mezzanotte di Roma cambia oggi: la rata del 13/11 diventa scaduta da un giorno', async () => {
    await h.setNow('2026-11-13T23:30:00Z');
    try {
      const later = (await dashboard('?year=2026')).body;
      expect(later.today).toBe('2026-11-14');
      expect(later.receivables.overdue).toBe('610.00'); // 549 + 61
      // la rata del 14/10 passa da 30 a 31 giorni: cambia fascia
      expect(later.receivables.buckets[0]).toMatchObject({ code: 'days_1_30', amount: '61.00', installments: 1 });
      expect(later.receivables.buckets[1]).toMatchObject({ code: 'days_31_60', amount: '366.00', installments: 1 });
    } finally {
      await h.resetNow();
    }
  });
});

describe('isolamento e casi limite', () => {
  it('azienda B: solo i suoi dati; rate scadute senza incassi ⇒ «incassi non registrati» e dati segnalati', async () => {
    const b = (await dashboard('?year=2026', h.sessionB)).body;
    expect(b.trend.current.total).toMatchObject({ revenue: '700.00', costs: '0.00', issuedDocuments: 1 });
    expect(b.receivables).toMatchObject({ open: '854.00', overdue: '854.00' });
    expect(b.receivables.dataQuality.map((item) => item.code)).toEqual(['PAYMENTS_NOT_RECORDED']);
    expect(b.cashOutlook.dataQuality.map((item) => item.code)).toEqual(['PAYMENTS_NOT_RECORDED']);
    // un solo cliente: la dipendenza scatta e lo dichiara
    expect(b.signals.map((signal) => [signal.code, signal.severity, signal.note])).toEqual([
      ['CLIENT_CONCENTRATION', 'warning', 'FEW_CLIENTS'],
      ['PAYMENTS_NOT_RECORDED', 'attention', null],
    ]);
    expect(b.signals[1]).toMatchObject({ measured: { unit: 'count', value: 1 } });
    expect(b.notEvaluated.find((item) => item.code === 'OVERDUE_RECEIVABLES_HIGH')?.reason).toBe('PAYMENTS_NOT_RECORDED');
    expect(b.concentration.clients).toMatchObject({ counterparties: 1, total: '700.00' });
    expect(b.recurring.sold.active).toBe(0);
    // e A non vede nulla di B
    expect(body.receivables.topOverdueClients.map((item) => item.name)).not.toContain('Cliente di B');
  });

  it('azienda senza dati: zeri e null con motivo, nessun segnale, nessun errore', async () => {
    const reply = await dashboard('?year=2026', emptySession);
    expect(reply.status).toBe(200);
    const empty = reply.body;
    expect(empty.trend.current.total).toEqual({ revenue: '0.00', costs: '0.00', margin: '0.00', issuedDocuments: 0, receivedDocuments: 0 });
    expect(empty.trend.comparable.change.revenue).toEqual({ value: null, reason: 'NON_POSITIVE_BASE' });
    expect(empty.receivables).toMatchObject({ open: '0.00', overdueShare: { value: null, reason: 'NON_POSITIVE_BASE' } });
    expect(empty.receivables.collectionDays.current).toMatchObject({ value: null, reason: 'INSUFFICIENT_DATA' });
    expect(empty.cashOutlook.windows.every((window) => window.balance === '0.00')).toBe(true);
    expect(empty.concentration.clients).toEqual({ total: '0.00', counterparties: 0, top: [] });
    expect(empty.pipeline.closed.winRate).toEqual({ value: null, reason: 'NO_DATA' });
    expect(empty.signals).toEqual([]);
    expect(empty.notEvaluated.map((item) => item.reason)).not.toContain('PAYMENTS_NOT_RECORDED');
  });
});
