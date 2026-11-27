// Fascia dei mesi delle fatture con dati dimostrativi (anteprima dello stile, solo in sviluppo). Nessuna chiamata
// all'API: numeri inventati, con una nota di credito che rende negativo un mese, un mese vuoto e una seconda valuta.
// Sotto, l'elenco con lo stato «Stornata» (0057): una fattura e una nota di credito con tutte le rate stornate, dovuto e
// residuo a zero come li darebbe l'API, accanto a una da incassare e a una stornata in parte (che resta da incassare).
import { INVOICE_PAYMENT_STATUSES, type InvoiceListResponse, type InvoiceMonthlySummaryResponse, type InvoiceResponse } from '@iconweave/contracts';
import { InvoiceMonthBand } from '../../components/invoice-month-band';
import { InvoiceTable } from '../../components/invoice-table';
import { Card, FilterLinks } from '../../components/ui';
import { paymentStatusFilterLabel, REVERSED_NOTE } from '../../lib/invoice-labels';

const DEMO_MONTHS: ReadonlyArray<[number, string]> = [
  [2, '4200.00'],
  [23, '22510.00'],
  [2, '5000.00'],
  [1, '3000.00'],
  [1, '3000.00'],
  [3, '3440.00'],
  [4, '8750.00'],
  [2, '5207.00'],
  [2, '4400.00'],
  [0, '0.00'],
  [3, '11200.00'],
  [1, '-500.00'],
];

const DEMO: InvoiceMonthlySummaryResponse = {
  direction: 'issued',
  year: 2026,
  months: DEMO_MONTHS.map(([count, amount], index) => ({
    month: index + 1,
    count,
    byCurrency: count === 0 ? [] : [{ currency: 'EUR', count, amount }],
  })).map((month) =>
    month.month === 7 ? { ...month, count: 5, byCurrency: [...month.byCurrency, { currency: 'USD', count: 1, amount: '1200.00' }] } : month,
  ),
  total: {
    count: 45,
    byCurrency: [
      { currency: 'EUR', count: 44, amount: '70207.00' },
      { currency: 'USD', count: 1, amount: '1200.00' },
    ],
  },
  previousYear: { year: 2025, count: 0, byCurrency: [] },
  nextYear: { year: 2027, count: 0, byCurrency: [] },
};

const CLIENT = { id: '00000000-0000-4000-8000-00000000c001', name: 'Cliente dimostrativo Srl', vatNumber: null, createdByImport: false };

const demoInvoice = (n: number, overrides: Partial<InvoiceResponse>): InvoiceResponse => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  direction: 'issued',
  documentType: 'invoice',
  ficDocumentId: `demo-${n}`,
  number: String(n),
  issueDate: '2026-09-15',
  client: CLIENT,
  supplier: null,
  netAmount: '1000.00',
  vatAmount: '220.00',
  totalAmount: '1220.00',
  currency: 'EUR',
  dueDate: '2026-10-15',
  dueAmount: '1220.00',
  paidAmount: '0.00',
  openAmount: '1220.00',
  paymentStatus: 'unpaid',
  category: null,
  nextDueDate: '2026-10-15',
  lastPaidOn: null,
  contractId: null,
  subscriptionId: null,
  missingSince: null,
  importedAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-01T10:00:00.000Z',
  ...overrides,
});

const REVERSED_DEMO: Pick<InvoiceListResponse, 'items' | 'totals'> = {
  items: [
    demoInvoice(41, {}),
    demoInvoice(40, { dueAmount: '0.00', openAmount: '0.00', paymentStatus: 'reversed', nextDueDate: null }),
    demoInvoice(39, { dueAmount: '610.00', openAmount: '610.00', nextDueDate: '2026-11-30' }),
    demoInvoice(3, {
      documentType: 'credit_note',
      number: '3/NC',
      netAmount: '200.00',
      vatAmount: '44.00',
      totalAmount: '244.00',
      dueAmount: '0.00',
      openAmount: '0.00',
      paymentStatus: 'reversed',
      nextDueDate: null,
    }),
  ],
  totals: {
    count: 4,
    byCurrency: [
      // 1220 × 3 − 244 = 3416; dovuto 1220 + 0 + 610 − 0 = 1830; residuo uguale
      { currency: 'EUR', count: 4, netAmount: '2800.00', vatAmount: '616.00', totalAmount: '3416.00', dueAmount: '1830.00', openAmount: '1830.00' },
    ],
  },
};

export function InvoicePreview() {
  return (
    <>
      <Card title="Fatture per mese (demo)" className="span-12">
        <InvoiceMonthBand summary={DEMO} selected={{ year: 2026, month: 2 }} hrefFor={() => '/anteprima-stile'} />
      </Card>
      <Card title="Fatture stornate (demo)" className="span-12">
        <div className="ui-toolbar">
          <FilterLinks
            label="Filtra per stato di pagamento"
            items={[
              { label: 'Tutte', href: '/anteprima-stile', active: true },
              ...INVOICE_PAYMENT_STATUSES.map((value) => ({
                label: paymentStatusFilterLabel('issued', value),
                href: '/anteprima-stile',
                active: false,
              })),
            ]}
          />
        </div>
        <InvoiceTable data={REVERSED_DEMO} direction="issued" caption="Fatture emesse (demo con stornate)" showCounterparty pages={1} />
        <p className="card-note">{REVERSED_NOTE}</p>
      </Card>
    </>
  );
}
