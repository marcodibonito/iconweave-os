import { VAT_NATURES, VAT_RATES } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  isVatFilter,
  VAT_FILTER_OPTIONS,
  VAT_NATURE_OPTIONS,
  VAT_NATURE_TEXT,
  VAT_RATE_OPTIONS,
  vatLabel,
  vatLongText,
  vatMissingNote,
  vatShort,
} from './vat-labels';

// IVA in parole (migrazione 0035): ogni aliquota e ogni natura dei contratti ha le sue parole, «da indicare» evidenziato.

describe('IVA in parole', () => {
  it('ogni aliquota e ogni natura dei contratti ha un’etichetta; le scelte seguono l’ordine dei contratti', () => {
    expect(VAT_RATE_OPTIONS.map((option) => option.value)).toEqual([...VAT_RATES]);
    expect(VAT_NATURE_OPTIONS.map((option) => option.value)).toEqual([...VAT_NATURES]);
    expect(Object.keys(VAT_NATURE_TEXT).sort()).toEqual([...VAT_NATURES].sort());
    expect(VAT_NATURES).not.toContain('N2');
    expect(VAT_NATURE_OPTIONS.find((option) => option.value === 'N4')?.label).toBe('N4 — Esenti');
  });

  it('breve, come etichetta e per esteso; senza aliquota ⇒ «Da indicare»', () => {
    expect(vatShort('22', null)).toBe('22%');
    expect(vatShort('0', 'N2.2')).toBe('0% · N2.2');
    expect(vatShort(null, null)).toBeNull();
    expect(vatLabel(null, null)).toEqual({ label: 'Da indicare', tone: 'warning' });
    expect(vatLabel('10', null)).toEqual({ label: '10%', tone: 'neutral' });
    expect(vatLongText('22', null)).toBe('IVA 22%');
    expect(vatLongText('0', 'N4')).toBe('Operazione senza IVA, natura N4 (Esenti)');
    expect(vatLongText(null, null)).toBe('IVA non indicata');
  });

  it('filtro del listino e avviso delle voci senza aliquota', () => {
    expect(VAT_FILTER_OPTIONS.map((option) => option.value)).toEqual([...VAT_RATES, 'missing']);
    expect(isVatFilter('missing')).toBe(true);
    expect(isVatFilter('21')).toBe(false);
    expect(isVatFilter(undefined)).toBe(false);
    expect(vatMissingNote(0)).toBeNull();
    expect(vatMissingNote(1)).toMatch(/^1 voce del listino non ha ancora l’aliquota IVA/);
    expect(vatMissingNote(2)).toMatch(/^2 voci del listino non hanno ancora l’aliquota IVA/);
  });
});
