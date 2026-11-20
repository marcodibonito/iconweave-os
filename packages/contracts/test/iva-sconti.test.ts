import { describe, expect, it } from 'vitest';
import {
  proposalCreateSchema,
  proposalItemVatRate,
  serviceCatalogCreateSchema,
  serviceCatalogListQuerySchema,
  serviceCatalogUpdateSchema,
  VAT_NATURES,
  VAT_RATES,
  vatNatureIssue,
  vatRateOf,
} from '../src/index.js';

// IVA e sconti nelle offerte (migrazione 0035, puntata 41): aliquote da un elenco chiuso, natura con lo zero, sconto per
// riga tra 0 e 100.

const ITEM = '00000000-0000-4000-8000-000000000001';
const paths = (result: { error?: { issues: Array<{ path: PropertyKey[] }> } }) => result.error?.issues.map((issue) => issue.path) ?? [];

describe('aliquote e natura', () => {
  it('elenchi chiusi: cinque aliquote, 21 codici di natura della fattura elettronica', () => {
    expect([...VAT_RATES]).toEqual(['22', '10', '5', '4', '0']);
    expect(VAT_NATURES).toHaveLength(21);
    expect(VAT_NATURES[0]).toBe('N1');
    expect(VAT_NATURES.at(-1)).toBe('N7');
    expect(VAT_NATURES).not.toContain('N2');
  });

  it('aliquota del database ⇒ forma dell’elenco', () => {
    expect(vatRateOf('22.00')).toBe('22');
    expect(vatRateOf('0.00')).toBe('0');
    expect(vatRateOf('4')).toBe('4');
    expect(vatRateOf('21.00')).toBeNull();
    expect(vatRateOf(null)).toBeNull();
    expect(proposalItemVatRate('10.00')).toBe('10');
  });

  it('natura: obbligatoria con lo zero, vietata con le altre', () => {
    expect(vatNatureIssue('0', null)?.field).toBe('vatNature');
    expect(vatNatureIssue('0', 'N2.2')).toBeNull();
    expect(vatNatureIssue('22', 'N4')?.field).toBe('vatNature');
    expect(vatNatureIssue('22', null)).toBeNull();
  });
});

describe('listino', () => {
  it('aliquota e natura nella voce, con la forma canonica', () => {
    const parsed = serviceCatalogCreateSchema.parse({ code: 'A', description: 'x', unitAmount: '1', unit: 'ora', kind: 'work', vatRate: '22.00' });
    expect(parsed.vatRate).toBe('22');
    expect(serviceCatalogCreateSchema.safeParse({ code: 'A', description: 'x', unitAmount: '1', unit: 'ora', vatRate: '21' }).success).toBe(false);
    expect(serviceCatalogCreateSchema.safeParse({ code: 'A', description: 'x', unitAmount: '1', unit: 'ora', vatRate: '0', vatNature: 'N9' }).success).toBe(false);
    expect(serviceCatalogUpdateSchema.parse({ vatRate: '0', vatNature: 'N2.2' })).toEqual({ vatRate: '0', vatNature: 'N2.2' });
    expect(serviceCatalogUpdateSchema.parse({ vatNature: null })).toEqual({ vatNature: null });
  });

  it('filtro per aliquota o da indicare', () => {
    expect(serviceCatalogListQuerySchema.parse({ vat: 'missing' }).vat).toBe('missing');
    expect(serviceCatalogListQuerySchema.parse({ vat: '0' }).vat).toBe('0');
    expect(serviceCatalogListQuerySchema.safeParse({ vat: '21' }).success).toBe(false);
  });
});

describe('righe della versione', () => {
  it('riga a mano: aliquota obbligatoria, natura con lo zero e solo con lo zero', () => {
    const hand = (extra: Record<string, unknown>) =>
      proposalCreateSchema.safeParse({ items: [{ description: 'x', quantity: '1', unit: 'ora', unitAmount: '1', kind: 'work', ...extra }] });
    expect(paths(hand({}))).toEqual([['items', 0, 'vatRate']]);
    expect(paths(hand({ vatRate: '0' }))).toEqual([['items', 0, 'vatNature']]);
    expect(paths(hand({ vatRate: '22', vatNature: 'N4' }))).toEqual([['items', 0, 'vatNature']]);
    expect(hand({ vatRate: '0', vatNature: 'N4' }).success).toBe(true);
    expect(hand({ vatRate: '22', discountPercent: '12.5' }).success).toBe(true);
  });

  it('riga dal listino: lo sconto sì, aliquota e natura no (le copia l’API dalla voce)', () => {
    expect(proposalCreateSchema.safeParse({ items: [{ catalogItemId: ITEM, quantity: '1', discountPercent: '10' }] }).success).toBe(true);
    expect(paths(proposalCreateSchema.safeParse({ items: [{ catalogItemId: ITEM, quantity: '1', vatRate: '22' }] }))).toEqual([['items', 0, 'vatRate']]);
  });

  it('sconto tra 0 e 100 con al più due decimali', () => {
    const discount = (value: string) => proposalCreateSchema.safeParse({ items: [{ catalogItemId: ITEM, quantity: '1', discountPercent: value }] }).success;
    expect(discount('0')).toBe(true);
    expect(discount('100')).toBe(true);
    expect(discount('99.99')).toBe(true);
    expect(discount('100.01')).toBe(false);
    expect(discount('-1')).toBe(false);
    expect(discount('1.234')).toBe(false);
    expect(discount('10%')).toBe(false);
  });
});
