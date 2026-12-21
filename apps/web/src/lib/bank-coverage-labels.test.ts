import type { BankCoverageResponse } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { DEMO_CANDIDATES, DEMO_COVERAGE } from '../app/anteprima-stile/bank-coverage-preview';
import {
  BANK_COVERAGE_AREAS,
  BANK_DOWNLOAD_ADVICE,
  type BankCoverageArea,
  bankCoverageNotice,
  bankCoverageWatch,
  bankUploadCoverage,
  possiblePaymentsText,
  POSSIBLE_PAYMENTS_INCOMPLETE,
  reminderBankWarning,
  reminderCoverageText,
} from './bank-coverage-labels';

// Fino a che giorno si vede la banca, in parole: fascia, Home, riga e conferma dei solleciti.

const fresh: BankCoverageResponse = { ...DEMO_COVERAGE, accounts: DEMO_COVERAGE.accounts.filter((account) => account.state === 'fresh') };
const [rossi, bianchi, verdi] = DEMO_CANDIDATES as [(typeof DEMO_CANDIDATES)[0], (typeof DEMO_CANDIDATES)[0], (typeof DEMO_CANDIDATES)[0]];

describe('fascia e Home', () => {
  it('solo i conti vecchi o mai caricati, col nome, il giorno e che cosa comporta', () => {
    expect(bankCoverageNotice(DEMO_COVERAGE, 'accounts')).toEqual({
      lines: ['Conto principale: movimenti fino al 5 nov 2026, 46 giorni fa', 'Conto secondario: nessun estratto caricato'],
      missing: BANK_COVERAGE_AREAS.accounts,
      advice: BANK_DOWNLOAD_ADVICE,
    });
    expect(bankCoverageWatch(DEMO_COVERAGE)).toEqual({
      title: 'Estratti conto da caricare',
      detail: 'Conto principale, fino al 5 nov 2026; Conto secondario, mai caricato',
      href: '/banca/carica',
    });
  });

  it('da quando far partire il file nuovo: solo se almeno un conto ha già un estratto', () => {
    const never = { ...DEMO_COVERAGE, accounts: DEMO_COVERAGE.accounts.filter((account) => account.state === 'never') };
    expect(bankCoverageNotice(never, 'bank')?.advice).toBeNull();
    expect(bankUploadCoverage(never)).toEqual({ accounts: 'Conto secondario: nessun estratto', advice: null });
    expect(bankUploadCoverage(DEMO_COVERAGE)).toEqual({
      accounts: 'Conto principale: fino al 5 nov 2026; Conto secondario: nessun estratto; PayPal: fino al 15 dic 2026',
      advice: BANK_DOWNLOAD_ADVICE,
    });
    expect(bankUploadCoverage(null)).toBeNull();
    expect(bankUploadCoverage({ ...fresh, accounts: [] })).toBeNull();
  });

  it('estratti recenti, nessun conto attivo o copertura non leggibile ⇒ niente', () => {
    for (const data of [fresh, { ...fresh, accounts: [] }, null]) {
      for (const area of Object.keys(BANK_COVERAGE_AREAS) as BankCoverageArea[]) expect(bankCoverageNotice(data, area)).toBeNull();
      expect(bankCoverageWatch(data)).toBeNull();
    }
  });
});

describe('solleciti', () => {
  it('riga del cliente', () => {
    expect(reminderCoverageText(verdi.bankCoverage)).toBe('La banca si vede fino al 5 nov 2026: un pagamento dopo quel giorno non compare.');
    expect(reminderCoverageText(bianchi.bankCoverage)).toBe('Gli estratti caricati non coprono la scadenza del 20 nov 2026 e i giorni subito dopo: un pagamento può non comparire.');
    expect(reminderCoverageText({ state: 'no_account', dueDate: null, coveredUntil: null, stale: false })).toContain('Nessun conto attivo');
    expect(possiblePaymentsText(rossi)).toBeNull();
    expect(possiblePaymentsText(verdi)).toBe('C’è un’entrata che potrebbe pagarla.');
    expect(possiblePaymentsText({ possiblePayments: 1, installmentCount: 3 })).toBe('C’è un’entrata che potrebbe pagare le sue rate.');
    expect(possiblePaymentsText({ possiblePayments: 2, installmentCount: 1 })).toContain('2 proposte di abbinamento');
  });

  it('conferma: solo per i clienti scelti, in due frasi al massimo', () => {
    expect(reminderBankWarning([rossi])).toBeNull();
    expect(reminderBankWarning([bianchi])).toBe('Estratti conto vecchi o mancanti per questo cliente: un pagamento recente può non comparire.');
    expect(reminderBankWarning([bianchi, verdi])).toBe(
      'Estratti conto vecchi o mancanti per tutti i clienti scelti: un pagamento recente può non comparire. Entrate da guardare nella riconciliazione per Verdi & Figli.',
    );
    const many = Array.from({ length: 5 }, (_, index) => ({ ...bianchi, clientId: `c${index}`, clientName: `C${index}` }));
    expect(reminderBankWarning([rossi, ...many])).toContain('per C0, C1, C2 e altri 2:');
  });

  it('nessun testo afferma che un cliente ha o non ha pagato', () => {
    const texts = [
      ...Object.values(BANK_COVERAGE_AREAS),
      ...DEMO_CANDIDATES.flatMap((row) => [reminderCoverageText(row.bankCoverage), possiblePaymentsText(row) ?? '']),
      reminderBankWarning(DEMO_CANDIDATES) ?? '',
      POSSIBLE_PAYMENTS_INCOMPLETE,
    ];
    for (const text of texts) expect(text).not.toMatch(/ha(nno)? (già |ancora )?pagato|non pag/i);
  });
});
