import { describe, expect, it } from 'vitest';
import { expenseFilters, expenseListQuery, expenseSummaryQuery, paymentCandidatesQuery, positiveAmount, unclassifiedFilters } from './expense-params';
import { readListParams } from './list-params';

// Parametri delle pagine delle spese (puntata 59).

const UUID = '00000000-0000-4000-8000-000000000001';

describe('elenco delle spese', () => {
  it('categoria, origine, ricerca e periodo nella richiesta all’API', () => {
    const raw = { categoria: 'Software', origine: 'bank', q: 'bar', perPagina: '25', pagina: '2' };
    const params = readListParams(raw, expenseFilters(raw));
    expect(expenseListQuery(params, { year: 2026, month: 3 })).toBe('?limit=25&offset=25&q=bar&origin=bank&category=Software&year=2026&month=3');
    expect(expenseSummaryQuery(params, 2026)).toBe('?year=2026&q=bar&category=Software&origin=bank');
  });

  it('«da classificare» diventa uncategorized=true, mai insieme alla categoria', () => {
    const raw = { categoria: 'da-classificare' };
    const params = readListParams(raw, expenseFilters(raw));
    const query = expenseListQuery(params, { year: 2026, month: null });
    expect(query).toContain('uncategorized=true');
    expect(query).not.toContain('category=');
    expect(query).not.toContain('month=');
  });

  it('valori non ammessi si ignorano', () => {
    const raw = { categoria: 'x'.repeat(201), origine: 'altro' };
    const params = readListParams(raw, expenseFilters(raw));
    expect(params.filters).toEqual({});
    expect(expenseListQuery(params, null)).toBe('?limit=50&offset=0');
  });
});

describe('uscite da classificare e pagamento della spesa a mano', () => {
  it('conto solo se è un identificativo, tipo tra quelli ammessi', () => {
    expect(readListParams({ conto: UUID, tipo: 'fee' }, unclassifiedFilters({ conto: UUID, tipo: 'fee' })).filters).toEqual({ conto: UUID, tipo: 'fee' });
    expect(readListParams({ conto: 'x', tipo: 'y' }, unclassifiedFilters({ conto: 'x', tipo: 'y' })).filters).toEqual({});
  });

  it('importo in formato italiano, maggiore di zero', () => {
    expect(positiveAmount('12,50')).toBe('12.50');
    expect(positiveAmount('1.250,00')).toBe('1250.00');
    expect(positiveAmount('0,00')).toBeNull();
    expect(positiveAmount('-3')).toBeNull();
    expect(positiveAmount('12,345')).toBeNull();
    expect(paymentCandidatesQuery('12,50')).toBe('?amount=12.50&entryKind=transaction&limit=100');
    expect(paymentCandidatesQuery('abc')).toBeNull();
  });
});
