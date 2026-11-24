import { describe, expect, it } from 'vitest';
import { type BankCsvProfile, type BankRawRow, checkBankFileBalances, normalizeHeader, readBankFileRows } from '../src/index.js';

// Conversioni di valuta del rapporto «Attività» di PayPal con la struttura vera (verificata il 24/11/2026 su un file
// vero): 18 intestazioni, nessuna colonna di stato né di tipo, prima tutte le righe in euro e poi quelle in dollari.
// Righe INVENTATE: nomi, codici e importi di fantasia, mai dati veri.

const HEADER = [
  'Data', 'Ora', 'Fuso orario', 'Descrizione', 'Valuta', 'Lordo ', 'Tariffa ', 'Netto', 'Saldo', 'Codice transazione', 'Indirizzo email mittente', 'Nome',
  'Nome banca', 'Conto bancario', 'Importo per spedizione e imballaggio', 'IVA', 'N. fattura pro-forma', 'Codice transazione di riferimento',
];
const h = (header: string) => ({ kind: 'header' as const, header });

// stesso contenuto di `BANK_PAYPAL_PRESETS.it` (contracts dipende da core, non il contrario: la prova del preset vero è
// in contracts e in integrations)
const PROFILE: BankCsvProfile = {
  format: 'csv',
  delimiter: ',',
  encoding: 'utf-8',
  headerRow: 1,
  skipTop: 0,
  skipBottom: 0,
  dateFormat: 'dd/mm/yyyy',
  decimalSeparator: ',',
  thousandsSeparator: '.',
  completedStatuses: [],
  columns: {
    bookingDate: h('Data'),
    valueDate: null,
    amount: { mode: 'single', amount: h('Lordo') },
    description: h('Descrizione'),
    counterparty: h('Nome'),
    reference: h('N. fattura pro-forma'),
    time: h('Ora'),
    fee: h('Tariffa'),
    net: h('Netto'),
    status: null,
    type: h('Descrizione'),
    currency: h('Valuta'),
    transactionId: h('Codice transazione'),
    referenceId: h('Codice transazione di riferimento'),
    balance: h('Saldo'),
  },
};

interface Line {
  date: string;
  time: string;
  what: string;
  cur: string;
  gross: string;
  bal: string;
  id: string;
  name?: string;
  inv?: string;
  ref?: string;
}
const r = (l: Line): BankRawRow => [l.date, l.time, 'CET', l.what, l.cur, l.gross, '0,00', l.gross, l.bal, l.id, '', l.name ?? '', '', '', '0,00', '0,00', l.inv ?? '', l.ref ?? ''];

const PAY = 'Pagamento preautorizzato utenza';
const CONV = 'Conversione di valuta generica';
const TOPUP = 'Bonifico bancario sul conto PayPal';
const OUT = 'Trasferimento avviato dall’utente';

const SAMPLE: BankRawRow[] = [
  HEADER,
  // a) pagamento in euro con l'accordo d'addebito, coperto da un bonifico; Express Checkout senza riferimento
  r({ date: '5/1/2026', time: '10:00:00', what: PAY, cur: 'EUR', gross: '-49,41', bal: '-49,41', id: 'T1', name: 'Fornitore Uno', ref: 'B-ACC1' }),
  r({ date: '5/1/2026', time: '10:00:00', what: TOPUP, cur: 'EUR', gross: '49,41', bal: '0,00', id: 'T2', ref: 'T1' }),
  r({ date: '6/1/2026', time: '11:00:00', what: 'Pagamento Express Checkout', cur: 'EUR', gross: '-10,00', bal: '-10,00', id: 'T3', name: 'Fornitore Cinque' }),
  r({ date: '6/1/2026', time: '11:00:00', what: TOPUP, cur: 'EUR', gross: '10,00', bal: '0,00', id: 'T4', ref: 'T3' }),
  // b) pagamento in dollari: in euro bonifico e conversione, col riferimento al pagamento
  r({ date: '9/9/2026', time: '14:30:00', what: TOPUP, cur: 'EUR', gross: '66,70', bal: '66,70', id: 'E1', inv: 'PF-1', ref: 'U1' }),
  r({ date: '9/9/2026', time: '14:30:00', what: CONV, cur: 'EUR', gross: '-66,70', bal: '0,00', id: 'E2', inv: 'PF-1', ref: 'U1' }),
  // b') pagamento in dollari senza riferimento
  r({ date: '10/9/2026', time: '9:15:00', what: TOPUP, cur: 'EUR', gross: '18,00', bal: '18,00', id: 'E3', ref: 'Q1' }),
  r({ date: '10/9/2026', time: '9:15:00', what: CONV, cur: 'EUR', gross: '-18,00', bal: '0,00', id: 'E4', ref: 'Q1' }),
  // c) rimborso a novembre del pagamento U1 di settembre: conversione in entrata e prelievo verso la banca
  r({ date: '12/11/2026', time: '16:00:00', what: CONV, cur: 'EUR', gross: '46,64', bal: '46,64', id: 'E5', ref: 'U1' }),
  r({ date: '12/11/2026', time: '16:00:00', what: OUT, cur: 'EUR', gross: '-46,64', bal: '0,00', id: 'E6', ref: 'U1' }),
  // d) rimborso di un pagamento X che non è nel file
  r({ date: '20/11/2026', time: '8:00:00', what: CONV, cur: 'EUR', gross: '0,42', bal: '0,42', id: 'E7', ref: 'X' }),
  r({ date: '20/11/2026', time: '8:00:00', what: OUT, cur: 'EUR', gross: '-0,42', bal: '0,00', id: 'E8', ref: 'X' }),
  // e) ricarica con carta
  r({ date: '25/11/2026', time: '12:00:00', what: PAY, cur: 'EUR', gross: '-159,90', bal: '-159,90', id: 'T5', name: 'Fornitore Quattro', ref: 'B-ACC4' }),
  r({ date: '25/11/2026', time: '12:00:00', what: 'Versamento generico con carta', cur: 'EUR', gross: '159,90', bal: '0,00', id: 'T6', ref: 'T5' }),
  // dollari, in fondo al file
  r({ date: '9/9/2026', time: '14:30:00', what: PAY, cur: 'USD', gross: '-75,49', bal: '-75,49', id: 'U1', name: 'Fornitore Due', inv: 'PF-1', ref: 'B-ACC2' }),
  r({ date: '9/9/2026', time: '14:30:00', what: CONV, cur: 'USD', gross: '75,49', bal: '0,00', id: 'U2', inv: 'PF-1', ref: 'U1' }),
  r({ date: '10/9/2026', time: '9:15:00', what: PAY, cur: 'USD', gross: '-20,00', bal: '-20,00', id: 'Q1', name: 'Fornitore Sei' }),
  r({ date: '10/9/2026', time: '9:15:00', what: CONV, cur: 'USD', gross: '20,00', bal: '0,00', id: 'Q2', ref: 'Q1' }),
  r({ date: '12/11/2026', time: '16:00:00', what: 'Rimborso di pagamento', cur: 'USD', gross: '52,58', bal: '52,58', id: 'R1', name: 'Fornitore Tre', ref: 'U1' }),
  r({ date: '12/11/2026', time: '16:00:00', what: CONV, cur: 'USD', gross: '-52,58', bal: '0,00', id: 'R2', ref: 'U1' }),
  r({ date: '20/11/2026', time: '8:00:00', what: 'Rimborso di pagamento', cur: 'USD', gross: '0,47', bal: '0,47', id: 'D1', name: 'Fornitore Sette', ref: 'X' }),
  r({ date: '20/11/2026', time: '8:00:00', what: CONV, cur: 'USD', gross: '-0,47', bal: '0,00', id: 'D2', ref: 'X' }),
];

const read = (rows: BankRawRow[]) => {
  const result = readBankFileRows(PROFILE, rows);
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result;
};
const byId = (result: ReturnType<typeof read>, id: string) => result.movements.find((m) => m.providerTransactionId === id && m.entryKind === 'transaction');

describe('rapporto «Attività» di PayPal con la struttura vera', () => {
  it('le intestazioni con lo spazio in fondo («Lordo », «Tariffa ») si trovano scrivendole senza', () => {
    expect(normalizeHeader('Lordo ')).toBe(normalizeHeader('Lordo'));
    expect(normalizeHeader('  Tariffa  ')).toBe('tariffa');
  });

  it('legge tutto senza errori: 14 movimenti in euro, date senza zeri, saldo progressivo e saldi del file a zero', () => {
    const result = read(SAMPLE);
    expect(result.movements).toHaveLength(14);
    expect(result.movements.every((m) => m.entryKind === 'transaction' && m.currency === 'EUR')).toBe(true);
    expect(result.periodFrom).toBe('2026-01-05');
    expect(result.periodTo).toBe('2026-11-25');
    expect(result.fileBalances).toEqual({ openingBalance: '0.00', closingBalance: '0.00' });
    expect(checkBankFileBalances(result.movements, null, null, result.fileBalances)).toMatchObject({ ok: true, declared: 'file', movementsTotal: '0.00' });
    // tipo e causale dalla «Descrizione», riferimento dal «N. fattura pro-forma»
    expect(byId(result, 'E2')).toMatchObject({ providerType: CONV, remittance: CONV, transactionId: 'PF-1', providerReferenceId: 'U1' });
  });

  it('nessuna riga in dollari «non convertita»: le 8 righe in valuta sono tutte convertite', () => {
    expect(read(SAMPLE).skipped).toEqual({ reasons: { FOREIGN_CURRENCY_CONVERTED: 8 }, statuses: {} });
  });

  it('la conversione in euro prende importo, valuta e controparte del pagamento in dollari; il bonifico no', () => {
    const result = read(SAMPLE);
    expect(byId(result, 'E2')).toMatchObject({ amount: '-66.70', originalAmount: '-75.49', originalCurrency: 'USD', counterpartyName: 'Fornitore Due' });
    expect(byId(result, 'E1')).toMatchObject({ amount: '66.70', originalAmount: null, originalCurrency: null, counterpartyName: null });
  });

  it('pagamento in dollari senza riferimento: collegato lo stesso', () => {
    const result = read(SAMPLE);
    expect(byId(result, 'E4')).toMatchObject({ originalAmount: '-20.00', originalCurrency: 'USD', counterpartyName: 'Fornitore Sei' });
    expect(byId(result, 'E3')).toMatchObject({ originalAmount: null, counterpartyName: null });
  });

  it('rimborso di un pagamento nel file: collegato alla sua conversione di novembre, non a quella di settembre', () => {
    const result = read(SAMPLE);
    expect(byId(result, 'E5')).toMatchObject({ amount: '46.64', originalAmount: '52.58', originalCurrency: 'USD', counterpartyName: 'Fornitore Tre' });
    expect(byId(result, 'E6')).toMatchObject({ amount: '-46.64', originalAmount: null, counterpartyName: null });
    expect(byId(result, 'E2')).toMatchObject({ originalAmount: '-75.49', counterpartyName: 'Fornitore Due' });
  });

  it('rimborso di un pagamento che non è nel file: collegato, piccoli importi compresi', () => {
    const result = read(SAMPLE);
    expect(byId(result, 'E7')).toMatchObject({ amount: '0.42', originalAmount: '0.47', originalCurrency: 'USD', counterpartyName: 'Fornitore Sette' });
    expect(byId(result, 'E8')).toMatchObject({ originalAmount: null, counterpartyName: null });
  });

  it('pagamenti e ricariche in euro restano come sono', () => {
    const result = read(SAMPLE);
    expect(byId(result, 'T1')).toMatchObject({ amount: '-49.41', counterpartyName: 'Fornitore Uno', originalAmount: null, providerReferenceId: 'B-ACC1' });
    expect(byId(result, 'T6')).toMatchObject({ amount: '159.90', counterpartyName: null, originalAmount: null, providerType: 'Versamento generico con carta' });
  });

  it('riga in dollari senza nessuna riga in euro nello stesso istante ⇒ non convertita, nessun errore', () => {
    const rows = [
      HEADER,
      r({ date: '1/2/2026', time: '10:00:00', what: TOPUP, cur: 'EUR', gross: '5,00', bal: '5,00', id: 'A1' }),
      // conversione in euro un minuto dopo: istante diverso, nessun collegamento
      r({ date: '1/2/2026', time: '10:01:00', what: CONV, cur: 'EUR', gross: '-5,00', bal: '0,00', id: 'A2', ref: 'U9' }),
      r({ date: '1/2/2026', time: '10:00:00', what: PAY, cur: 'USD', gross: '-6,00', bal: '-6,00', id: 'U9', name: 'Fornitore Otto' }),
    ];
    const result = read(rows);
    expect(result.skipped.reasons).toEqual({ FOREIGN_CURRENCY_NOT_CONVERTED: 1 });
    expect(result.movements.every((m) => m.originalAmount === null)).toBe(true);
  });

  it('casi ambigui: nessun collegamento e nessun errore, righe in valuta contate convertite', () => {
    // due pagamenti in dollari con controparte nello stesso istante e lo stesso accordo: origine incerta
    const twoSources = [
      HEADER,
      r({ date: '3/3/2026', time: '12:00:00', what: TOPUP, cur: 'EUR', gross: '20,00', bal: '20,00', id: 'B1', ref: 'V1' }),
      r({ date: '3/3/2026', time: '12:00:00', what: CONV, cur: 'EUR', gross: '-20,00', bal: '0,00', id: 'B2', ref: 'V1' }),
      r({ date: '3/3/2026', time: '12:00:00', what: PAY, cur: 'USD', gross: '-11,00', bal: '-11,00', id: 'V1', name: 'Fornitore Nove', ref: 'B-ACC9' }),
      r({ date: '3/3/2026', time: '12:00:00', what: PAY, cur: 'USD', gross: '-11,00', bal: '-22,00', id: 'V2', name: 'Fornitore Dieci', ref: 'B-ACC9' }),
      r({ date: '3/3/2026', time: '12:00:00', what: CONV, cur: 'USD', gross: '22,00', bal: '0,00', id: 'V3', ref: 'V1' }),
    ];
    const first = read(twoSources);
    expect(first.skipped.reasons).toEqual({ FOREIGN_CURRENCY_CONVERTED: 3 });
    expect(first.movements.every((m) => m.originalAmount === null)).toBe(true);
    // un'origine sola ma due righe in euro con lo stesso segno: conversione incerta
    const twoTargets = [
      HEADER,
      r({ date: '4/3/2026', time: '12:00:00', what: TOPUP, cur: 'EUR', gross: '20,00', bal: '20,00', id: 'C1', ref: 'W1' }),
      r({ date: '4/3/2026', time: '12:00:00', what: CONV, cur: 'EUR', gross: '-10,00', bal: '10,00', id: 'C2', ref: 'W1' }),
      r({ date: '4/3/2026', time: '12:00:00', what: CONV, cur: 'EUR', gross: '-10,00', bal: '0,00', id: 'C3', ref: 'W1' }),
      r({ date: '4/3/2026', time: '12:00:00', what: PAY, cur: 'USD', gross: '-22,00', bal: '-22,00', id: 'W1', name: 'Fornitore Undici' }),
    ];
    const second = read(twoTargets);
    expect(second.skipped.reasons).toEqual({ FOREIGN_CURRENCY_CONVERTED: 1 });
    expect(second.movements.every((m) => m.originalAmount === null && (m.counterpartyName === null))).toBe(true);
  });

  it('senza controparte l\'origine è la riga in valuta richiamata da un\'altra riga in valuta', () => {
    const rows = [
      HEADER,
      r({ date: '5/3/2026', time: '12:00:00', what: TOPUP, cur: 'EUR', gross: '9,00', bal: '9,00', id: 'F1', ref: 'Y1' }),
      r({ date: '5/3/2026', time: '12:00:00', what: CONV, cur: 'EUR', gross: '-9,00', bal: '0,00', id: 'F2', ref: 'Y1' }),
      r({ date: '5/3/2026', time: '12:00:00', what: PAY, cur: 'USD', gross: '-10,00', bal: '-10,00', id: 'Y1' }),
      r({ date: '5/3/2026', time: '12:00:00', what: CONV, cur: 'USD', gross: '10,00', bal: '0,00', id: 'Y2', ref: 'Y1' }),
    ];
    const result = read(rows);
    expect(byId(result, 'F2')).toMatchObject({ originalAmount: '-10.00', originalCurrency: 'USD', counterpartyName: null });
    expect(byId(result, 'F1')).toMatchObject({ originalAmount: null });
  });
});
