// Fascia dei mesi delle fatture con dati dimostrativi (anteprima dello stile, solo in sviluppo). Nessuna chiamata
// all'API: numeri inventati, con una nota di credito che rende negativo un mese, un mese vuoto e una seconda valuta.
import type { InvoiceMonthlySummaryResponse } from '@iconweave/contracts';
import { InvoiceMonthBand } from '../../components/invoice-month-band';
import { Card } from '../../components/ui';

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

export function InvoicePreview() {
  return (
    <Card title="Fatture per mese (demo)" className="span-12">
      <InvoiceMonthBand summary={DEMO} selected={{ year: 2026, month: 2 }} hrefFor={() => '/anteprima-stile'} />
    </Card>
  );
}
