import type { ManagementAccount, ManagementAccountsResponse } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { DEMO_MANAGEMENT, DEMO_MANAGEMENT_EMPTY } from '../app/anteprima-stile/management-accounts-preview-data';
import {
  balancesStatus,
  cashStatus,
  comparisonStatus,
  competenceStatus,
  coverageSentence,
  expensesHref,
  invoicesHref,
  missingBalanceText,
  movementsHref,
  openPositionsStatus,
  percentText,
  readManagementYear,
  signedAmount,
  signedAmountText,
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

// Stato in breve delle schede del bilancio (Prompt 2 della puntata 60): i numeri dell'API come arrivano, formattati come
// nella pagina, con il «−» per i negativi; nessun ricalcolo.
const eur = (value: string) => formatted(value);
const withData = (over: Partial<ManagementAccountsResponse>): ManagementAccountsResponse => ({ ...DEMO_MANAGEMENT, ...over });

describe('stato in breve delle sezioni del bilancio', () => {
  it('importo come testo semplice: il meno per i negativi, il più solo se chiesto e mai sullo zero', () => {
    expect(signedAmountText('-1234.50')).toBe(`−${eur('1.234,50')}`);
    expect(signedAmountText('1234.50')).toBe(eur('1.234,50'));
    expect(signedAmountText('1234.50', true)).toBe(`+${eur('1.234,50')}`);
    expect(signedAmountText('0.00', true)).toBe(eur('0,00'));
    expect(signedAmountText('-0.00')).toBe(eur('0,00'));
  });

  it('competenza: il risultato dell’anno come arriva; negativo in rosso col meno', () => {
    expect(competenceStatus(DEMO_MANAGEMENT)).toEqual([{ label: `Risultato ${eur('43.338,41')}`, tone: 'neutral' }]);
    const loss = withData({ competence: { ...DEMO_MANAGEMENT.competence, result: { ...DEMO_MANAGEMENT.competence.result, total: '-1500.00' } } });
    expect(competenceStatus(loss)).toEqual([{ label: `Risultato −${eur('1.500,00')}`, tone: 'danger' }]);
  });

  it('cassa: il saldo netto, con «Estratti incompleti» se un mese è scoperto o in parte; «Nessun conto» senza conti', () => {
    expect(cashStatus(DEMO_MANAGEMENT)).toEqual([
      { label: `Saldo netto ${eur('38.394,10')}`, tone: 'neutral' },
      { label: 'Estratti incompleti', tone: 'warning' },
    ]);
    const covered = withData({ coverage: Array.from({ length: 12 }, (_, index) => (index < 11 ? 'covered' : 'future')) });
    expect(cashStatus(covered)).toEqual([{ label: `Saldo netto ${eur('38.394,10')}`, tone: 'neutral' }]);
    const partial = withData({ coverage: [...covered.coverage.slice(0, 10), 'partial', 'future'] });
    expect(cashStatus(partial).map((item) => item.label)).toContain('Estratti incompleti');
    const negative = withData({ cash: { ...DEMO_MANAGEMENT.cash, net: { ...DEMO_MANAGEMENT.cash.net, total: '-20.00' } }, coverage: covered.coverage });
    expect(cashStatus(negative)).toEqual([{ label: `Saldo netto −${eur('20,00')}`, tone: 'danger' }]);
    expect(cashStatus(DEMO_MANAGEMENT_EMPTY)).toEqual([
      { label: `Saldo netto ${eur('0,00')}`, tone: 'neutral' },
      { label: 'Nessun conto', tone: 'warning' },
    ]);
  });

  it('saldi: il totale all’ultimo mese chiuso, oppure quali conti mancano; «Nessun conto» e nessun mese chiuso detti', () => {
    expect(balancesStatus(DEMO_MANAGEMENT)).toEqual([{ label: `A fine ottobre ${eur('48.205,00')}`, tone: 'neutral' }]);
    const totals = [...DEMO_MANAGEMENT.totalBalances];
    totals[9] = { balance: null, reason: 'NO_COVERING_STATEMENT', missingAccountIds: [DEMO_MANAGEMENT.accounts[1]?.id ?? ''] };
    const name = DEMO_MANAGEMENT.accounts[1]?.name ?? '';
    expect(balancesStatus(withData({ totalBalances: totals }))).toEqual([{ label: `A fine ottobre manca il saldo di ${name}`, tone: 'warning' }]);
    const allOpen = DEMO_MANAGEMENT.totalBalances.map(() => ({ balance: null, reason: 'MONTH_NOT_ENDED' as const, missingAccountIds: [] }));
    expect(balancesStatus(withData({ totalBalances: allOpen }))).toEqual([{ label: 'Nessun mese ancora chiuso', tone: 'neutral' }]);
    expect(balancesStatus(DEMO_MANAGEMENT_EMPTY)).toEqual([{ label: 'Nessun conto', tone: 'warning' }]);
  });

  it('crediti e debiti: residuo aperto e scaduto di ciascuno; scaduto in evidenza solo se c’è', () => {
    expect(openPositionsStatus(DEMO_MANAGEMENT)).toEqual([
      { label: `Crediti ${eur('7.320,00')}, scaduti ${eur('2.440,00')}`, tone: 'warning' },
      { label: `Debiti ${eur('488,00')}, scaduti ${eur('0,00')}`, tone: 'neutral' },
    ]);
  });

  it('confronto: la variazione del risultato col segno e la percentuale dell’API; senza percentuale non la inventa', () => {
    expect(comparisonStatus(DEMO_MANAGEMENT)).toEqual([{ label: `Risultato +${eur('7.238,41')} (+20,6%) sul 2025`, tone: 'neutral' }]);
    const rows = DEMO_MANAGEMENT.comparison.rows.map((item) =>
      item.key === 'result' ? { ...item, difference: '-300.00', change: { value: '-1.5', reason: null } } : item,
    );
    expect(comparisonStatus(withData({ comparison: { previousYear: 2025, rows } }))).toEqual([{ label: `Risultato −${eur('300,00')} (−1,5%) sul 2025`, tone: 'danger' }]);
    expect(comparisonStatus(DEMO_MANAGEMENT_EMPTY)).toEqual([{ label: `Risultato ${eur('0,00')} sul 2023`, tone: 'neutral' }]);
    expect(comparisonStatus(withData({ comparison: { previousYear: 2025, rows: [] } }))).toEqual([]);
  });
});
