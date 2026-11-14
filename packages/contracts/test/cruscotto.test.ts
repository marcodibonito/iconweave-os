import { describe, expect, it } from 'vitest';
import { FINANCE_SIGNAL_CODES, FINANCE_VAT_DISCLAIMER, financeDashboardQuerySchema } from '../src/index.js';

// Richiesta del cruscotto dell'amministrazione: anno facoltativo, stesso intervallo del riepilogo per mese.

describe('cruscotto dell’amministrazione', () => {
  it('anno facoltativo; quattro cifre tra il 2000 e il 2099', () => {
    expect(financeDashboardQuerySchema.parse({})).toEqual({});
    expect(financeDashboardQuerySchema.parse({ year: '2026' })).toEqual({ year: 2026 });
    expect(financeDashboardQuerySchema.parse({ year: '2000' })).toEqual({ year: 2000 });
    expect(financeDashboardQuerySchema.parse({ year: '2099' })).toEqual({ year: 2099 });
    for (const year of ['1999', '2100', '26', 'abcd', '2026.5', ' 2026']) {
      const result = financeDashboardQuerySchema.safeParse({ year });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(['year']);
    }
  });

  it('parametri sconosciuti rifiutati', () => {
    expect(financeDashboardQuerySchema.safeParse({ year: '2026', currency: 'USD' }).success).toBe(false);
  });

  it('nove regole dei segnali; la stima dell’IVA dichiara che non è la liquidazione', () => {
    expect(FINANCE_SIGNAL_CODES).toHaveLength(9);
    expect(FINANCE_VAT_DISCLAIMER).toContain('non è la liquidazione');
  });
});
