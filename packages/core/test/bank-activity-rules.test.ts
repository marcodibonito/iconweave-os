import { describe, expect, it } from 'vitest';
import {
  BANK_DEDUP_KEY_PATTERN,
  bankFileDedupKeys,
  type BankCsvProfile,
  type BankRawRow,
  checkBankFileBalances,
  parseBankTimeText,
  readBankFileRows,
} from '../src/index.js';

// Rapporto delle attività (PayPal, puntata 56): righe costruite a mano con nomi inventati, mai file veri.

const header = ['Data', 'Ora', 'Nome', 'Tipo', 'Stato', 'Valuta', 'Lordo', 'Tariffa', 'Netto', 'Codice transazione', 'Codice transazione di riferimento', 'Saldo'];
const h = (name: string) => ({ kind: 'header' as const, header: name });

const profile = (overrides: Partial<BankCsvProfile['columns']> = {}, statuses: string[] = ['Completata']): BankCsvProfile => ({
  format: 'csv',
  delimiter: ',',
  encoding: 'utf-8',
  headerRow: 1,
  skipTop: 0,
  skipBottom: 0,
  dateFormat: 'dd/mm/yyyy',
  decimalSeparator: ',',
  thousandsSeparator: '.',
  completedStatuses: statuses,
  columns: {
    bookingDate: h('Data'),
    valueDate: null,
    amount: { mode: 'single', amount: h('Lordo') },
    description: null,
    counterparty: h('Nome'),
    reference: null,
    time: h('Ora'),
    fee: h('Tariffa'),
    net: h('Netto'),
    status: h('Stato'),
    type: h('Tipo'),
    currency: h('Valuta'),
    transactionId: h('Codice transazione'),
    referenceId: h('Codice transazione di riferimento'),
    balance: h('Saldo'),
    ...overrides,
  },
});

const row = (date: string, time: string, name: string, type: string, status: string, currency: string, gross: string, fee: string, net: string, id: string, ref: string, balance: string): BankRawRow => [
  date, time, name, type, status, currency, gross, fee, net, id, ref, balance,
];

const base: BankRawRow[] = [
  header,
  row('01/11/2026', '09:00:00', 'Cliente Alfa', 'Pagamento Express Checkout', 'Completata', 'EUR', '100,00', '-3,75', '96,25', 'TX0001', '', '196,25'),
  row('02/11/2026', '10:00:00', 'Cliente Beta', 'Pagamento sito web', 'In sospeso', 'EUR', '50,00', '-1,50', '48,50', 'TX0002', '', '196,25'),
  row('03/11/2026', '11:00:00', 'Fornitore Gamma', 'Pagamento preautorizzato', 'Completata', 'USD', '-20,00', '0,00', '-20,00', 'TX0003', '', '0,00'),
  row('03/11/2026', '11:00:00', '', 'Conversione di valuta generica', 'Completata', 'USD', '20,00', '0,00', '20,00', 'TX0004', 'TX0003', '0,00'),
  row('03/11/2026', '11:00:00', '', 'Conversione di valuta generica', 'Completata', 'EUR', '-18,50', '0,00', '-18,50', 'TX0005', 'TX0003', '177,75'),
  row('04/11/2026', '08:00:00', 'Fornitore Delta', 'Pagamento', 'Completata', 'GBP', '-5,00', '0,00', '-5,00', 'TX0006', '', '0,00'),
  row('05/11/2026', '12:00:00', '', 'Trasferimento generico', 'Completata', 'EUR', '-150,00', '0,00', '-150,00', 'TX0007', '', '27,75'),
];

describe('rapporto delle attività', () => {
  it('legge lordo, commissione collegata, conversioni e salta il resto contando i motivi', () => {
    const result = readBankFileRows(profile(), base);
    if (!result.ok) throw new Error(result.error.message);
    const summary = result.movements.map((m) => [m.position, m.entryKind, m.amount, m.parentPosition, m.providerTransactionId, m.originalAmount, m.originalCurrency, m.counterpartyName]);
    expect(summary).toEqual([
      [0, 'transaction', '100.00', null, 'TX0001', null, null, 'Cliente Alfa'],
      [1, 'fee', '-3.75', 0, 'TX0001', null, null, null],
      [2, 'transaction', '-18.50', null, 'TX0005', '-20.00', 'USD', 'Fornitore Gamma'],
      [3, 'transaction', '-150.00', null, 'TX0007', null, null, null],
    ]);
    expect(result.skipped.reasons).toEqual({ STATUS_NOT_COMPLETED: 1, FOREIGN_CURRENCY_CONVERTED: 2, FOREIGN_CURRENCY_NOT_CONVERTED: 1 });
    expect(result.skipped.statuses).toEqual({ 'In sospeso': 1 });
    expect(result.fileBalances).toEqual({ openingBalance: '100.00', closingBalance: '27.75' });
    expect(result.movements[2]?.providerReferenceId).toBe('TX0003');
    expect(result.periodFrom).toBe('2026-11-01');
    expect(result.periodTo).toBe('2026-11-05');
    const balances = checkBankFileBalances(result.movements, null, null, result.fileBalances);
    expect(balances).toMatchObject({ ok: true, declared: 'file', openingBalance: '100.00', closingBalance: '27.75' });
  });

  it('file dal più recente: stesso risultato, in ordine di data', () => {
    const reversed = [header, ...base.slice(1).reverse()];
    const result = readBankFileRows(profile(), reversed);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.movements.map((m) => m.amount)).toEqual(['100.00', '-3.75', '-18.50', '-150.00']);
    expect(result.fileBalances).toEqual({ openingBalance: '100.00', closingBalance: '27.75' });
  });

  it('saldo progressivo che non torna ⇒ RUNNING_BALANCE_MISMATCH con la riga', () => {
    const broken = base.map((r, i) => (i === 7 ? row('05/11/2026', '12:00:00', '', 'Trasferimento generico', 'Completata', 'EUR', '-150,00', '0,00', '-150,00', 'TX0007', '', '28,75') : r));
    const result = readBankFileRows(profile(), broken);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('RUNNING_BALANCE_MISMATCH');
      expect(result.error.details).toMatchObject({ row: 8, expected: '27.75', found: '28.75' });
    }
  });

  it('netto diverso da lordo più commissione ⇒ ROW_NET_MISMATCH', () => {
    const broken = [header, row('01/11/2026', '09:00:00', 'Cliente Alfa', 'Pagamento', 'Completata', 'EUR', '100,00', '-3,75', '97,00', 'TX0001', '', '197,00')];
    const result = readBankFileRows(profile(), broken);
    expect(result.ok ? null : result.error.code).toBe('ROW_NET_MISMATCH');
  });

  it('codice della transazione mancante o ripetuto ⇒ errore della riga', () => {
    const missing = [header, row('01/11/2026', '09:00:00', 'A', 'Pagamento', 'Completata', 'EUR', '10,00', '0,00', '10,00', '', '', '10,00')];
    expect((r => (r.ok ? null : r.error.code))(readBankFileRows(profile(), missing))).toBe('ROW_TRANSACTION_ID_MISSING');
    const duplicate = [
      header,
      row('01/11/2026', '09:00:00', 'A', 'Pagamento', 'Completata', 'EUR', '10,00', '0,00', '10,00', 'TX1', '', '10,00'),
      row('01/11/2026', '09:30:00', 'B', 'Pagamento', 'Completata', 'EUR', '5,00', '0,00', '5,00', 'TX1', '', '15,00'),
    ];
    expect((r => (r.ok ? null : r.error.code))(readBankFileRows(profile(), duplicate))).toBe('ROW_TRANSACTION_ID_DUPLICATE');
  });

  it('valuta non valida e ora non valida', () => {
    const currency = [header, row('01/11/2026', '09:00:00', 'A', 'Pagamento', 'Completata', 'EURO', '10,00', '0,00', '10,00', 'TX1', '', '10,00')];
    expect((r => (r.ok ? null : r.error.code))(readBankFileRows(profile(), currency))).toBe('ROW_CURRENCY_INVALID');
    const time = [header, row('01/11/2026', '25:00', 'A', 'Pagamento', 'Completata', 'EUR', '10,00', '0,00', '10,00', 'TX1', '', '10,00')];
    expect((r => (r.ok ? null : r.error.code))(readBankFileRows(profile(), time))).toBe('ROW_TIME_INVALID');
  });

  it('righe tutte saltate ⇒ ROWS_EMPTY con i conteggi', () => {
    const only = [header, base[2] as BankRawRow];
    const result = readBankFileRows(profile(), only);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('ROWS_EMPTY');
      expect(result.error.details).toMatchObject({ skipped_STATUS_NOT_COMPLETED: 1 });
    }
  });

  it('stati completati configurabili, confronto senza maiuscole né spazi ai bordi', () => {
    const result = readBankFileRows(profile({}, ['completata', 'In sospeso']), base);
    expect(result.ok).toBe(false); // la riga in sospeso entra e rompe il saldo progressivo (196,25 ripetuto)
    const noBalance = readBankFileRows(profile({ balance: null }, [' COMPLETATA ', 'in sospeso']), base);
    if (!noBalance.ok) throw new Error(noBalance.error.message);
    expect(noBalance.skipped.reasons.STATUS_NOT_COMPLETED).toBeUndefined();
    expect(noBalance.fileBalances).toBeNull();
  });

  it('lordo e commissione a zero ⇒ saltata ZERO_AMOUNT', () => {
    const zero = [
      header,
      row('01/11/2026', '09:00:00', 'A', 'Autorizzazione', 'Completata', 'EUR', '0,00', '0,00', '0,00', 'TX1', '', '0,00'),
      row('01/11/2026', '10:00:00', 'B', 'Pagamento', 'Completata', 'EUR', '10,00', '0,00', '10,00', 'TX2', '', '10,00'),
    ];
    const result = readBankFileRows(profile(), zero);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.skipped.reasons).toEqual({ ZERO_AMOUNT: 1 });
    expect(result.fileBalances).toEqual({ openingBalance: '0.00', closingBalance: '10.00' });
  });

  it('saldi scritti dal proprietario diversi da quelli del file ⇒ BALANCE_MISMATCH', () => {
    const result = readBankFileRows(profile(), base);
    if (!result.ok) throw new Error(result.error.message);
    expect(checkBankFileBalances(result.movements, 10000n, null, result.fileBalances).ok).toBe(true);
    const wrong = checkBankFileBalances(result.movements, 10100n, null, result.fileBalances);
    expect(wrong.ok ? null : wrong.error.code).toBe('BALANCE_MISMATCH');
  });

  it('ore: testo e frazione di giorno di Excel', () => {
    expect(parseBankTimeText('9:05')).toBe('09:05:00');
    expect(parseBankTimeText('23:59:59.5')).toBe('23:59:59');
    expect(parseBankTimeText('24:00')).toBeNull();
    const xlsxRows: BankRawRow[] = [header, ['01/11/2026', { kind: 'number', text: '0.5' }, 'A', 'Pagamento', 'Completata', 'EUR', '10,00', '0,00', '10,00', 'TX1', '', '10,00']];
    const result = readBankFileRows(profile(), xlsxRows);
    expect(result.ok).toBe(true);
  });

  it('profilo senza colonne delle attività: comportamento di prima, nessun saltato', () => {
    const plain: BankCsvProfile = { ...profile(), completedStatuses: [], columns: { bookingDate: h('Data'), valueDate: null, amount: { mode: 'single', amount: h('Lordo') }, description: null, counterparty: null, reference: null } };
    const result = readBankFileRows(plain, [header, row('01/11/2026', '', '', '', 'Qualsiasi', 'USD', '10,00', '', '', '', '', '')]);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.movements).toHaveLength(1);
    expect(result.movements[0]).toMatchObject({ entryKind: 'transaction', currency: 'EUR', providerTransactionId: null });
    expect(result.skipped).toEqual({ reasons: {}, statuses: {} });
    expect(result.fileBalances).toBeNull();
  });
});

describe('chiavi di deduplica dei file', () => {
  it('txid per transazione e commissione, impronta per il resto', () => {
    const result = readBankFileRows(profile(), base);
    if (!result.ok) throw new Error(result.error.message);
    const keys = bankFileDedupKeys('PAYPAL:conto-1', result.movements);
    expect(keys).toEqual(['txid:TX0001', 'txid:TX0001:fee', 'txid:TX0005', 'txid:TX0007']);
    for (const key of keys) expect(BANK_DEDUP_KEY_PATTERN.test(key)).toBe(true);
    const noIds = readBankFileRows(profile({ transactionId: null }), base);
    if (!noIds.ok) throw new Error(noIds.error.message);
    const hashed = bankFileDedupKeys('PAYPAL:conto-1', noIds.movements);
    expect(hashed.every((key) => /^hash:[0-9a-f]{64}$/.test(key))).toBe(true);
    expect(new Set(hashed).size).toBe(hashed.length);
    expect(bankFileDedupKeys('PAYPAL:conto-2', noIds.movements)[0]).not.toBe(hashed[0]);
  });
});
