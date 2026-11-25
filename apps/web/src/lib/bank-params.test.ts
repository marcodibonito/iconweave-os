import { describe, expect, it } from 'vitest';
import { ACCOUNT_FILTERS, importFilters, PAYMENT_MATCH_INSTALLMENT_FILTERS, paymentMatchFilters, paymentMatchProposalFilters, transactionFilters } from './bank-params';
import { apiListQuery, readListParams } from './list-params';

const ACCOUNT = '11111111-2222-4333-8444-555555555555';
const IMPORT = '66666666-7777-4888-9999-000000000000';

describe('filtri dei movimenti bancari', () => {
  it('conto, caricamento, verso e giorni validi vanno all’API con i nomi dell’API', () => {
    const raw = { conto: ACCOUNT, caricamento: IMPORT, verso: 'outgoing', dal: '2026-10-01', al: '2026-10-31', q: 'hosting' };
    const filters = transactionFilters(raw);
    const params = readListParams(raw, filters);
    const query = new URLSearchParams(apiListQuery(params, filters).slice(1));
    expect(query.get('accountId')).toBe(ACCOUNT);
    expect(query.get('importId')).toBe(IMPORT);
    expect(query.get('direction')).toBe('outgoing');
    expect(query.get('from')).toBe('2026-10-01');
    expect(query.get('to')).toBe('2026-10-31');
    expect(query.get('q')).toBe('hosting');
  });

  it('valori malformati si ignorano: nessun filtro, nessun errore', () => {
    const raw = { conto: 'non-un-id', caricamento: '1; drop', verso: 'tutti', dal: '2026-02-30', al: '31/10/2026' };
    const filters = transactionFilters(raw);
    const params = readListParams(raw, filters);
    expect(params.filters).toEqual({});
    const query = new URLSearchParams(apiListQuery(params, filters).slice(1));
    for (const name of ['accountId', 'importId', 'direction', 'from', 'to']) expect(query.has(name)).toBe(false);
  });

  it('un valore ripetuto nell’indirizzo vale il primo', () => {
    const raw = { conto: [ACCOUNT, 'altro'] };
    const params = readListParams(raw, transactionFilters(raw));
    expect(params.filters.conto).toBe(ACCOUNT);
  });
});

describe('filtri dei caricamenti e dei conti', () => {
  it('caricamenti: solo il conto', () => {
    const raw = { conto: ACCOUNT, verso: 'incoming' };
    const filters = importFilters(raw);
    const params = readListParams(raw, filters);
    expect(apiListQuery(params, filters)).toBe(`?limit=50&offset=0&accountId=${ACCOUNT}`);
  });

  it('conti: stato attivo o disattivato, altro ignorato', () => {
    expect(readListParams({ stato: 'false' }, ACCOUNT_FILTERS).filters).toEqual({ stato: 'false' });
    expect(readListParams({ stato: 'forse' }, ACCOUNT_FILTERS).filters).toEqual({});
    const params = readListParams({ stato: 'true' }, ACCOUNT_FILTERS);
    expect(apiListQuery(params, ACCOUNT_FILTERS)).toContain('active=true');
  });
});

describe('filtri della riconciliazione', () => {
  it('movimenti: abbinamento con i valori ammessi, altro ignorato', () => {
    for (const value of ['unmatched', 'partial', 'matched']) {
      const raw = { abbinamento: value };
      const filters = transactionFilters(raw);
      const query = new URLSearchParams(apiListQuery(readListParams(raw, filters), filters).slice(1));
      expect(query.get('match')).toBe(value);
    }
    const raw = { abbinamento: 'tutti' };
    expect(readListParams(raw, transactionFilters(raw)).filters).toEqual({});
  });

  it('proposte: verso, conto e giorni con i nomi dell’API; malformati ignorati', () => {
    const raw = { verso: 'issued', conto: ACCOUNT, dal: '2026-10-01', al: '2026-10-31' };
    const filters = paymentMatchProposalFilters(raw);
    const query = new URLSearchParams(apiListQuery(readListParams(raw, filters), filters).slice(1));
    expect(query.get('direction')).toBe('issued');
    expect(query.get('accountId')).toBe(ACCOUNT);
    expect(query.get('from')).toBe('2026-10-01');
    expect(query.get('to')).toBe('2026-10-31');
    const bad = { verso: 'incoming', conto: 'x', dal: '2026-02-30' };
    expect(readListParams(bad, paymentMatchProposalFilters(bad)).filters).toEqual({});
  });

  it('abbinamenti: stato, verso e conto', () => {
    const raw = { stato: 'cancelled', verso: 'received', conto: ACCOUNT };
    const filters = paymentMatchFilters(raw);
    const query = new URLSearchParams(apiListQuery(readListParams(raw, filters), filters).slice(1));
    expect(query.get('status')).toBe('cancelled');
    expect(query.get('direction')).toBe('received');
    expect(query.get('accountId')).toBe(ACCOUNT);
    const bad = { stato: 'discarded' };
    expect(readListParams(bad, paymentMatchFilters(bad)).filters).toEqual({});
  });

  it('rate da guardare: situazione e verso', () => {
    const raw = { situazione: 'paid_at_bank_not_in_fic', verso: 'issued' };
    const query = new URLSearchParams(apiListQuery(readListParams(raw, PAYMENT_MATCH_INSTALLMENT_FILTERS), PAYMENT_MATCH_INSTALLMENT_FILTERS).slice(1));
    expect(query.get('situation')).toBe('paid_at_bank_not_in_fic');
    expect(query.get('direction')).toBe('issued');
  });
});
