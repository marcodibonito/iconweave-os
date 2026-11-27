import type { ManagementAccount } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  coverageSentence,
  expensesHref,
  invoicesHref,
  missingBalanceText,
  movementsHref,
  percentText,
  readManagementYear,
  signedAmount,
  vatRateConfirm,
  vatRateOutcome,
} from './management-accounts-labels';

// Parole e rimandi del bilancio gestionale (puntata 60): nessun calcolo sugli importi, solo segno e indirizzi.

const account = (id: string, name: string): ManagementAccount => ({ id, name, kind: 'bank', active: true, coverage: [], balances: [] });

describe('anno dell’indirizzo', () => {
  it('quattro cifre tra 2000 e 2099, altrimenti null', () => {
    expect(readManagementYear({ anno: '2025' })).toBe(2025);
    expect(readManagementYear({ anno: '1999' })).toBeNull();
    expect(readManagementYear({ anno: '2025x' })).toBeNull();
    expect(readManagementYear({})).toBeNull();
    expect(readManagementYear({ anno: ['2024', '2023'] })).toBe(2024);
  });
});

describe('importi', () => {
  it('negativo con il segno separato; zero negativo non è negativo', () => {
    expect(signedAmount('-1234.50')).toEqual({ negative: true, text: formatted('1.234,50') });
    expect(signedAmount('1234.50').negative).toBe(false);
    expect(signedAmount('-0.00').negative).toBe(false);
    expect(percentText('12.5')).toBe('12,5%');
  });
});

function formatted(value: string) {
  return `${value} €`;
}

describe('rimandi', () => {
  it('fatture, spese e movimenti con il periodo', () => {
    expect(invoicesHref('issued', 2026, 3)).toBe('/fatture?anno=2026&mese=3');
    expect(invoicesHref('received', 2026, null)).toBe('/fatture?verso=received&anno=2026');
    expect(expensesHref(2026, 2, { category: 'Viaggi & co' })).toBe('/spese?anno=2026&mese=2&categoria=Viaggi+%26+co');
    expect(expensesHref(2026, null, { category: null })).toBe('/spese?anno=2026&categoria=da-classificare');
    expect(movementsHref(2024, 2)).toBe('/banca/movimenti?dal=2024-02-01&al=2024-02-29');
    expect(movementsHref(2026, null, 'abc')).toBe('/banca/movimenti?conto=abc&dal=2026-01-01&al=2026-12-31');
  });
});

describe('parole', () => {
  it('copertura: mesi mancanti detti per nome, mai zero', () => {
    expect(coverageSentence([], [])).toContain('Nessun conto');
    const states = ['covered', 'none', 'partial', 'covered', 'covered', 'covered', 'covered', 'covered', 'covered', 'covered', 'covered', 'future'] as const;
    expect(coverageSentence([account('a', 'Conto')], states)).toBe('Estratti mancanti o incompleti per febbraio, marzo: in quei mesi la cassa è parziale, non zero.');
    expect(coverageSentence([account('a', 'Conto')], Array(12).fill('covered'))).toContain('Tutti i mesi');
  });

  it('saldo totale mancante: i conti per nome', () => {
    expect(missingBalanceText(['b'], [account('a', 'Conto'), account('b', 'PayPal')])).toBe('manca il saldo di PayPal');
  });

  it('conferma del cambio d’aliquota ed esiti noti', () => {
    expect(vatRateConfirm('Viaggi', '22', '10')).toContain('da 22% a 10%');
    expect(vatRateConfirm('Banca', '0', '0')).toContain('resta 0% (senza IVA)');
    expect(vatRateOutcome('aliquota-salvata')?.tone).toBe('success');
    expect(vatRateOutcome('toString')).toBeNull();
    expect(vatRateOutcome(undefined)).toBeNull();
  });
});
