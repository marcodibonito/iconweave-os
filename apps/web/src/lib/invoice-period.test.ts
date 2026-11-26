import type { InvoiceMonthlySummaryResponse, InvoicePeriodTotals } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  bandColumns,
  bandCurrency,
  barRatios,
  columnName,
  currentYear,
  type InvoicePeriod,
  lastDayOfMonth,
  otherCurrencyRows,
  periodBounds,
  periodParams,
  periodTitle,
  readInvoicePeriod,
  summaryQuery,
} from './invoice-period';
import { type FilterSpec, listHref, readListParams } from './list-params';

/** Spazi non separabili di Intl come spazi normali, per scrivere le attese. */
const plain = (text: string): string => text.replace(/[\u00a0\u202f]/g, ' ');

const empty: InvoicePeriodTotals = { count: 0, byCurrency: [] };
const eur = (count: number, amount: string): InvoicePeriodTotals => ({ count, byCurrency: [{ currency: 'EUR', count, amount }] });

function summary(overrides: Partial<InvoiceMonthlySummaryResponse> = {}): InvoiceMonthlySummaryResponse {
  return {
    direction: 'issued',
    year: 2026,
    months: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, ...empty })),
    total: empty,
    previousYear: { year: 2025, ...empty },
    nextYear: { year: 2027, ...empty },
    ...overrides,
  };
}

describe('anno e mese dall’indirizzo', () => {
  it('predefinito: l’anno indicato (corrente), senza mese', () => {
    expect(readInvoicePeriod({}, 2026)).toEqual({ year: 2026, month: null });
  });

  it('anno e mese validi', () => {
    expect(readInvoicePeriod({ anno: '2025', mese: '2' }, 2026)).toEqual({ year: 2025, month: 2 });
    expect(readInvoicePeriod({ anno: '2025', mese: '12' }, 2026)).toEqual({ year: 2025, month: 12 });
    expect(readInvoicePeriod({ anno: ['2024', '2023'] }, 2026)).toEqual({ year: 2024, month: null });
  });

  it('valori non validi si ignorano: anno corrente, tutto l’anno', () => {
    for (const anno of ['1999', '2100', '26', 'abc', '2026.5', '']) expect(readInvoicePeriod({ anno }, 2026).year).toBe(2026);
    for (const mese of ['0', '13', '02', '-1', 'febbraio', '1.5']) expect(readInvoicePeriod({ anno: '2025', mese }, 2026)).toEqual({ year: 2025, month: null });
  });

  it('anno corrente nel fuso Europe/Rome: la notte di Capodanno conta già il nuovo anno', () => {
    expect(currentYear(new Date('2026-12-31T23:30:00Z'))).toBe(2027);
    expect(currentYear(new Date('2026-12-31T22:30:00Z'))).toBe(2026);
  });
});

describe('limiti del periodo per l’elenco', () => {
  it('ultimo giorno del mese, anni bisestili compresi', () => {
    expect(lastDayOfMonth(2026, 1)).toBe(31);
    expect(lastDayOfMonth(2026, 2)).toBe(28);
    expect(lastDayOfMonth(2028, 2)).toBe(29);
    expect(lastDayOfMonth(2000, 2)).toBe(29);
    expect(lastDayOfMonth(2100, 2)).toBe(28);
    expect(lastDayOfMonth(2026, 4)).toBe(30);
    expect(lastDayOfMonth(2026, 12)).toBe(31);
  });

  it('mese e anno intero', () => {
    expect(periodBounds({ year: 2026, month: 2 })).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(periodBounds({ year: 2028, month: 2 })).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(periodBounds({ year: 2026, month: 11 })).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(periodBounds({ year: 2026, month: null })).toEqual({ from: '2026-01-01', to: '2026-12-31' });
  });

  it('titolo in parole', () => {
    expect(periodTitle('issued', { year: 2026, month: 2 })).toBe('Fatture emesse di febbraio 2026');
    expect(periodTitle('received', { year: 2026, month: null })).toBe('Fatture ricevute di tutto il 2026');
  });
});

describe('indirizzi e richiesta all’API', () => {
  const FILTERS: FilterSpec[] = [
    { param: 'verso', apiParam: 'direction', values: ['received'] },
    { param: 'stato', apiParam: 'paymentStatus', values: ['unpaid', 'partial', 'paid', 'reversed'] },
    { param: 'tipo', apiParam: 'documentType', values: ['invoice', 'credit_note'] },
  ];

  it('cambiare mese o anno mantiene gli altri filtri e la ricerca e torna alla prima pagina', () => {
    const base = readListParams({ verso: 'received', stato: 'paid', q: 'rossi', pagina: '3' }, FILTERS);
    const params = { ...base, filters: { ...base.filters, anno: '2026', mese: '5' } };
    const href = (period: InvoicePeriod) => listHref('/fatture', params, { filters: periodParams(period) });
    expect(href({ year: 2026, month: 2 })).toBe('/fatture?q=rossi&verso=received&stato=paid&anno=2026&mese=2');
    // «Seleziona tutto» e cambio d'anno tolgono il mese
    expect(href({ year: 2026, month: null })).toBe('/fatture?q=rossi&verso=received&stato=paid&anno=2026');
    expect(href({ year: 2025, month: null })).toBe('/fatture?q=rossi&verso=received&stato=paid&anno=2025');
    // il mese già scelto porta allo stesso indirizzo: resta scelto
    expect(href({ year: 2026, month: 5 })).toBe('/fatture?q=rossi&verso=received&stato=paid&anno=2026&mese=5');
  });

  it('il riepilogo riceve gli stessi filtri dell’elenco', () => {
    expect(summaryQuery('issued', 2026, { q: '', filters: {} })).toBe('?direction=issued&year=2026');
    expect(summaryQuery('received', 2025, { q: 'a&b', filters: { verso: 'received', stato: 'unpaid', tipo: 'credit_note', anno: '2025', mese: '3' } })).toBe(
      '?direction=received&year=2025&q=a%26b&paymentStatus=unpaid&documentType=credit_note',
    );
  });

  it('il filtro «Stornate» arriva alla fascia come paymentStatus=reversed', () => {
    const params = readListParams({ stato: 'reversed' }, FILTERS);
    expect(params.filters.stato).toBe('reversed');
    expect(summaryQuery('issued', 2026, params)).toBe('?direction=issued&year=2026&paymentStatus=reversed');
  });

  it('il riepilogo riceve anche il filtro per cliente o per fornitore', () => {
    expect(summaryQuery('issued', 2026, { q: '', filters: { cliente: 'c-1' } })).toBe('?direction=issued&year=2026&clientId=c-1');
    expect(summaryQuery('received', 2026, { q: '', filters: { verso: 'received', fornitore: 's-1' } })).toBe('?direction=received&year=2026&supplierId=s-1');
  });

  it('tutti gli anni (selected null): nessun mese segnato', () => {
    const columns = bandColumns(summary(), null, () => '/x');
    expect(columns.filter((c) => c.current)).toHaveLength(0);
    expect(columns).toHaveLength(14);
  });
});

describe('barra proporzionale', () => {
  it('rapporto sul massimo dei mesi', () => {
    expect(barRatios(['50.00', '100.00', '25.00'])).toEqual([0.5, 1, 0.25]);
  });

  it('tutti a zero ⇒ barre vuote; negativi ⇒ barra vuota e fuori dal massimo', () => {
    expect(barRatios(['0.00', '0.00'])).toEqual([0, 0]);
    expect(barRatios(['-500.00', '10.00', '0.00'])).toEqual([0, 1, 0]);
    expect(barRatios(['-1.00', '-2.00'])).toEqual([0, 0]);
    expect(barRatios(['non un importo', '10.00'])).toEqual([0, 1]);
  });
});

describe('colonne della fascia', () => {
  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, ...empty }));
  months[1] = { month: 2, ...eur(23, '22510.00') };
  months[2] = { month: 3, ...eur(3, '-49.70') };
  months[5] = { month: 6, count: 2, byCurrency: [{ currency: 'EUR', count: 1, amount: '10.00' }, { currency: 'USD', count: 1, amount: '99.99' }] };
  const data = summary({
    months,
    total: { count: 28, byCurrency: [{ currency: 'EUR', count: 27, amount: '22470.30' }, { currency: 'USD', count: 1, amount: '99.99' }] },
    previousYear: { year: 2025, ...eur(1, '1.00') },
  });
  const columns = bandColumns(data, { year: 2026, month: 2 }, (p) => `/fatture?anno=${p.year}${p.month ? `&mese=${p.month}` : ''}`).map((c) => ({
    ...c,
    name: plain(c.name),
    amountText: plain(c.amountText),
  }));

  it('anno precedente, dodici mesi, anno successivo', () => {
    expect(columns.map((c) => c.label)).toEqual(['‹ 2025', 'Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre', '2027 ›']);
    expect(columns[0]?.href).toBe('/fatture?anno=2025');
    expect(columns[13]?.href).toBe('/fatture?anno=2027');
    expect(columns[2]?.href).toBe('/fatture?anno=2026&mese=2');
  });

  it('nome accessibile completo, importi dall’API con il segno', () => {
    expect(columns[2]).toMatchObject({ name: 'Febbraio 2026: 23 documenti, 22.510,00 €', countText: '23 doc', amountText: '22.510,00 €', current: true });
    expect(columns[3]).toMatchObject({ name: 'Marzo 2026: 3 documenti, −49,70 €', amountText: '−49,70 €', current: false, ratio: 0 });
    expect(columns[1]?.name).toBe('Gennaio 2026: 0 documenti, 0,00 €');
    expect(columns[0]?.name).toBe('Anno precedente, 2025: 1 documento, 1,00 €');
    expect(columnName('Aprile 2026', 1, '5,00 €', true)).toBe('Aprile 2026: 1 documento, 5,00 €, più importi in altra valuta');
  });

  it('più valute: la fascia mostra l’euro e segnala l’altra valuta, senza sommarla', () => {
    expect(bandCurrency(data)).toBe('EUR');
    expect(columns[6]).toMatchObject({ amountText: '10,00 €', otherCurrency: true, countText: '2 doc' });
    expect(otherCurrencyRows(data).map((row) => ({ ...row, amount: plain(row.amount) }))).toEqual([
      { key: 'm6-USD', period: 'Giugno 2026', currency: 'USD', count: 1, amount: '99,99 USD' },
      { key: 'total-USD', period: 'Tutto il 2026', currency: 'USD', count: 1, amount: '99,99 USD' },
    ]);
  });

  it('una sola valuta, diversa dall’euro: la fascia mostra quella', () => {
    const usd = summary({ total: { count: 1, byCurrency: [{ currency: 'USD', count: 1, amount: '5.00' }] } });
    expect(bandCurrency(usd)).toBe('USD');
    expect(otherCurrencyRows(usd)).toEqual([]);
  });

  it('barra solo sui mesi, sul massimo dei mesi; anni fuori intervallo senza collegamento', () => {
    expect(columns[2]?.ratio).toBe(1);
    expect(columns[0]?.ratio).toBe(0);
    const edge = bandColumns(summary({ year: 2099, previousYear: { year: 2098, ...empty }, nextYear: { year: 2100, ...empty } }), { year: 2099, month: null }, () => '/x');
    expect(edge[13]?.href).toBeNull();
    expect(edge[0]?.href).toBe('/x');
    expect(edge.some((c) => c.current)).toBe(false);
  });
});
