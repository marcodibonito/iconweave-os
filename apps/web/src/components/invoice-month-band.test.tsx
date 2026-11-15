import type { InvoiceMonthlySummaryResponse, InvoicePeriodTotals } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { InvoicePeriod } from '../lib/invoice-period';
import { InvoiceMonthBand } from './invoice-month-band';

// Fascia dei mesi resa come testo: collegamenti veri, mese scelto segnato, nomi accessibili completi, nessun markup
// dai dati dell'API.

const empty: InvoicePeriodTotals = { count: 0, byCurrency: [] };

function summary(overrides: Partial<InvoiceMonthlySummaryResponse> = {}): InvoiceMonthlySummaryResponse {
  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, ...empty }));
  months[1] = { month: 2, count: 23, byCurrency: [{ currency: 'EUR', count: 23, amount: '22510.00' }] };
  return {
    direction: 'issued',
    year: 2026,
    months,
    total: { count: 23, byCurrency: [{ currency: 'EUR', count: 23, amount: '22510.00' }] },
    previousYear: { year: 2025, ...empty },
    nextYear: { year: 2027, ...empty },
    ...overrides,
  };
}

const hrefFor = (period: InvoicePeriod) => `/fatture?anno=${period.year}${period.month ? `&mese=${period.month}` : ''}`;
/** Spazi non separabili di Intl come spazi normali, per scrivere le attese. */
const render = (data: InvoiceMonthlySummaryResponse, selected: InvoicePeriod | null, allYearsHref?: string) =>
  renderToStaticMarkup(<InvoiceMonthBand summary={data} selected={selected} hrefFor={hrefFor} {...(allYearsHref ? { allYearsHref } : {})} />).replace(/[\u00a0\u202f]|&nbsp;/g, ' ');

describe('fascia dei mesi', () => {
  it('ogni colonna è un collegamento con il nome accessibile completo; il mese scelto ha aria-current', () => {
    const html = render(summary(), { year: 2026, month: 2 });
    expect(html).toContain('href="/fatture?anno=2026&amp;mese=2"');
    expect(html).toContain('aria-label="Febbraio 2026: 23 documenti, 22.510,00 €"');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-label="Febbraio 2026[^"]*" aria-current="page"/);
    expect(html).toContain('href="/fatture?anno=2025"');
    expect(html).toContain('href="/fatture?anno=2027"');
    expect(html).toContain('aria-label="Mesi del 2026"');
    // «Seleziona tutto» non in evidenza quando un mese è scelto
    expect(html).toContain('ui-button-secondary');
  });

  it('nessun mese scelto: «Seleziona tutto» in evidenza e segnato', () => {
    const html = render(summary(), { year: 2026, month: null });
    expect(html).toMatch(/class="[^"]*ui-button-primary[^"]*" aria-current="page" aria-label="Seleziona tutto: tutto il 2026: 23 documenti, 22.510,00 €"/);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  });

  it('senza filtro per controparte nessun «Tutti gli anni»', () => {
    expect(render(summary(), { year: 2026, month: 2 })).not.toContain('Tutti gli anni');
  });

  it('filtro per controparte, tutti gli anni: «Tutti gli anni» in evidenza, nessun mese né anno segnato, i mesi conservano i collegamenti', () => {
    const html = render(summary(), null, '/fatture?cliente=c1');
    expect(html).toMatch(/class="[^"]*ui-button-primary[^"]*" aria-current="page" href="\/fatture\?cliente=c1">Tutti gli anni/);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toContain('href="/fatture?anno=2026&amp;mese=2"');
    expect(html).toMatch(/class="[^"]*ui-button-secondary[^"]*" aria-label="Seleziona tutto/);
  });

  it('filtro per controparte con un mese scelto: «Tutti gli anni» non in evidenza', () => {
    const html = render(summary(), { year: 2026, month: 2 }, '/fatture?cliente=c1');
    expect(html).toMatch(/class="[^"]*ui-button-secondary[^"]*" href="\/fatture\?cliente=c1">Tutti gli anni/);
  });

  it('barra proporzionale come variabile, solo sui mesi', () => {
    const html = render(summary(), { year: 2026, month: null });
    expect(html).toContain('--bar:1');
    expect(html).toContain('--bar:0');
  });

  it('nessun markup dai dati: una valuta strana resta testo', () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const data = summary({
      months: summary().months.map((m) => (m.month === 3 ? { month: 3, count: 1, byCurrency: [{ currency: hostile, count: 1, amount: '<b>1</b>' }] } : m)),
      total: { count: 24, byCurrency: [{ currency: 'EUR', count: 23, amount: '22510.00' }, { currency: hostile, count: 1, amount: '<b>1</b>' }] },
    });
    const html = render(data, { year: 2026, month: null });
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('Importi in altra valuta');
  });
});
