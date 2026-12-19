import { describe, expect, it } from 'vitest';
import {
  type ClassifiedMovement,
  composeExpenseGroups,
  EXPENSE_GROUP_KEY_PATTERN,
  expenseGroupKey,
  expenseGroupLabel,
  expenseGroupTotals,
  expensePrecedents,
  type ExpenseSignalInput,
  expenseSignals,
  normalizeGroupText,
  type SignalInstallment,
  type SignalMovement,
  supplierIsNamed,
} from '../src/index.js';

// Uscite a gruppi (puntata 99): testo e chiave del gruppo, segnali con la prova e l'assegnazione uno a uno, precedente.
// Nomi e importi inventati.

const movement = (id: string, over: Partial<SignalMovement> = {}): SignalMovement => ({
  id,
  bookingDate: '2026-10-15',
  entryKind: 'transaction',
  counterpartyName: null,
  remittance: null,
  details: null,
  amount: '-10.00',
  currency: 'EUR',
  originalAmount: null,
  originalCurrency: null,
  ...over,
});
const rate = (id: string, over: Partial<SignalInstallment> = {}): SignalInstallment => ({
  id,
  invoiceId: `inv-${id}`,
  invoiceNumber: `${id}/2026`,
  supplierId: 's1',
  supplierName: 'Nebula Hosting S.r.l.',
  amount: '10.00',
  currency: 'EUR',
  paidOn: null,
  dueDate: null,
  issueDate: '2026-10-15',
  invoiceNet: over.amount ?? '10.00',
  invoiceTotal: over.amount ?? '10.00',
  invoiceInstallments: 1,
  ...over,
});
const signals = (over: Partial<ExpenseSignalInput>) =>
  expenseSignals({ movements: [], settled: [], transferCandidates: new Set(), installments: [], invoices: [], companyName: 'Officina Prova Srls', ...over });
const kinds = (over: Partial<ExpenseSignalInput>) => Object.fromEntries([...signals(over)].map(([id, signal]) => [id, signal.kind]));

describe('testo e chiave del gruppo', () => {
  it('senza accenti, minuscolo, senza le parole con una cifra', () => {
    expect(normalizeGroupText('  Commissioni É Spese: RIF.12345 del 03/10/2026 ')).toBe('commissioni e spese rif del');
    expect(normalizeGroupText('Mandato A1B2C3 – Città')).toBe('mandato citta');
    expect(normalizeGroupText('12345 / 99')).toBe('');
    expect(normalizeGroupText(null)).toBe('');
  });

  it('chiave stabile: cambiano solo maiuscole, accenti e codici ⇒ stesso gruppo; è un’impronta, non il nome', () => {
    const a = expenseGroupKey(movement('1', { remittance: 'Costo Bonifico Istantaneo 0012' }));
    expect(a).toBe(expenseGroupKey(movement('2', { remittance: 'COSTO  bonifico istantanèo 0999' })));
    expect(a).toMatch(EXPENSE_GROUP_KEY_PATTERN);
    // valore fissato: un cambio della regola cambierebbe gli indirizzi
    expect(a).toBe(expenseGroupKey({ entryKind: 'transaction', counterpartyName: null, remittance: 'costo bonifico istantaneo' }));
  });

  it('beneficiari diversi mai uniti, anche dopo un inizio lungo e uguale', () => {
    const prefix = 'Bonifico Istantaneo Da Voi Disposto Tramite Canale Telematico A Favore Di ';
    expect(expenseGroupKey(movement('1', { remittance: `${prefix}Tizio Alfa` }))).not.toBe(expenseGroupKey(movement('2', { remittance: `${prefix}Caio Beta` })));
  });

  it('la controparte prima della causale; una controparte di soli codici lascia il posto alla causale', () => {
    const named = movement('1', { counterpartyName: 'Nebula Hosting', remittance: 'Uno' });
    expect(expenseGroupKey(named)).toBe(expenseGroupKey({ ...named, remittance: 'Due' }));
    expect(expenseGroupLabel(movement('2', { counterpartyName: '00123', remittance: 'Canone mensile' }))).toBe('Canone mensile');
  });

  it('le commissioni hanno gruppi separati dalle uscite', () => {
    const row = movement('1', { counterpartyName: 'Nebula' });
    expect(expenseGroupKey(row)).not.toBe(expenseGroupKey({ ...row, entryKind: 'fee' }));
  });

  it('nome dal movimento più recente, senza codici; testo vuoto ⇒ «Senza descrizione»', () => {
    const groups = composeExpenseGroups(
      [
        movement('1', { remittance: 'canone rete 001', bookingDate: '2026-01-01' }),
        movement('2', { remittance: 'Canone Rete - 002', bookingDate: '2026-02-01' }),
        movement('3', { remittance: '998877' }),
      ],
      new Map(),
    );
    expect(groups.map((g) => [g.label, g.count, g.withoutText, g.firstDate, g.lastDate])).toEqual([
      ['Canone Rete', 2, false, '2026-01-01', '2026-02-01'],
      ['Senza descrizione', 1, true, '2026-10-15', '2026-10-15'],
    ]);
  });
});

describe('gruppi e totali', () => {
  it('ordine per numero, poi per somma; somme esatte e altre valute a parte', () => {
    const groups = composeExpenseGroups(
      [
        movement('1', { remittance: 'Alfa', amount: '-0.10' }),
        movement('2', { remittance: 'Alfa', amount: '-0.20' }),
        movement('3', { remittance: 'Beta', amount: '-5.00' }),
        movement('4', { remittance: 'Gamma', amount: '-9.00' }),
        movement('5', { remittance: 'Gamma', amount: '-7.00', currency: 'USD' }),
        movement('6', { remittance: 'Delta', amount: '-50.00' }),
      ],
      new Map(),
    );
    expect(groups.map((g) => g.label)).toEqual(['Gamma', 'Alfa', 'Delta', 'Beta']);
    expect(groups[0]).toMatchObject({ count: 2, amount: '-9.00', otherCurrencies: [{ currency: 'USD', count: 1, total: '-7.00' }] });
    expect(groups[1]?.amount).toBe('-0.30');
  });

  it('conteggi per segnale e senza segnale', () => {
    const rows = [movement('1'), movement('2'), movement('3')];
    const found = signals({ movements: rows, transferCandidates: new Set(['1']) });
    expect(expenseGroupTotals(rows, found)).toMatchObject({ bySignal: { TRANSFER_CANDIDATE: 1, IN_RECEIVED_INVOICE: 0 }, withoutSignal: 2 });
  });
});

describe('prova del fornitore', () => {
  const named = (counterpartyName: string | null, supplier: string, remittance: string | null = null, company = 'Officina Prova Srls') =>
    supplierIsNamed({ counterpartyName, remittance, details: null }, supplier, company);

  it('riconosce il nome con forme societarie, domini e parole comuni diverse', () => {
    expect(named('NEBULA HOSTING SPA', 'Nebula Hosting S.r.l.')).toBe(true);
    expect(named('Alfaweb', 'Alfaweb.it S.p.A.')).toBe(true);
    expect(named('PAYPAL *NEBULA', 'Nebula Cloud EMEA Limited')).toBe(true);
    expect(named(null, 'Nebula Hosting S.r.l.', 'Addebito diretto a favore di Nebula Hosting mandato X1')).toBe(true);
  });

  it('nuove forme e sedi, dominio e prodotto accanto al nome (casi di forma reale, nomi inventati)', () => {
    expect(named('Zefirlab* Nimbo Sub Zefirlab.com', 'Zefirlab PBC')).toBe(true);
    expect(named(null, 'Bazaro EU S.a r.l., Succursale Italiana', 'Addebito SDD BAZARO EU S.A R.L. mandato X1')).toBe(true);
    expect(named('BAZARO EU S.A R.L.', 'Bazaro EU S.a r.l., Succursale Italiana')).toBe(true);
    expect(named('Pixelia Filiale Sede', 'Corvina Srl, Filiale Sede')).toBe(false);
    expect(named('Pixelia Succursale', 'Corvina Srl Succursale Italiana')).toBe(false);
  });

  it('nome attaccato o staccato, anche con parole di due lettere; mai una sottostringa', () => {
    expect(named('NeroAI Ireland Limited', 'NERO AI IRELAND LIMITED')).toBe(true);
    expect(named('NERO AI IRELAND LIMITED', 'NeroAI Ireland Limited')).toBe(true);
    expect(named('NeroAI *Abbonamento Plus', 'Nero AI Ltd')).toBe(true);
    // vicini ma diversi
    expect(named('Nero Bar', 'Nero AI Ltd')).toBe(false);
    expect(named('Nero AI Ltd', 'Nero Bar')).toBe(false);
    expect(named('Nero BI', 'Nero AI Ltd')).toBe(false);
    expect(named(null, 'Nero AI Ltd', 'Pagamento Nero Bar')).toBe(false);
    expect(named('NeroAIuto Srl', 'Nero AI Ltd')).toBe(false);
    expect(named('SuperNeroAI', 'Nero AI Ltd')).toBe(false);
    // troppo corto per il confronto attaccato
    expect(named('Reai', 'Re AI Ltd')).toBe(false);
  });

  it('parole comuni, un solo nome di battesimo in comune e il nome dell’azienda stessa non bastano', () => {
    expect(named('Servizi Italia Group', 'Servizi Italia Srl')).toBe(false);
    expect(named('Mario Rossi', 'Mario Bianchi')).toBe(false);
    expect(named('PayPal Europe', 'PayPal (Europe) S.à r.l.')).toBe(false);
    expect(named(null, 'Officina Prova Formazione', 'Bonifico da Officina Prova')).toBe(false);
    expect(named('Officina Prova', 'Officina Prova Srls')).toBe(false);
    expect(named(null, 'Nebula Hosting', null)).toBe(false);
  });
});

describe('segnali', () => {
  it('precedenze: giroconto, poi fattura con la prova, poi stesso importo, poi fornitore con fatture', () => {
    const named = { counterpartyName: 'Nebula Hosting' };
    const found = signals({
      movements: [movement('t', named), movement('f', named), movement('a', { counterpartyName: 'Altro Nome', amount: '-22.00' }), movement('s', { ...named, amount: '-99.00' }), movement('n')],
      transferCandidates: new Set(['t']),
      installments: [rate('1'), rate('2', { amount: '22.00' })],
      invoices: [{ supplierId: 's1', supplierName: 'Nebula Hosting', issueDate: '2026-09-01' }, { supplierId: 's1', supplierName: 'Nebula Hosting', issueDate: '2026-01-01' }],
    });
    expect(found.get('t')).toEqual({ kind: 'TRANSFER_CANDIDATE', invoice: null, supplier: null });
    expect(found.get('f')).toMatchObject({ kind: 'IN_RECEIVED_INVOICE', invoice: { id: 'inv-1', number: '1/2026', supplierName: 'Nebula Hosting S.r.l.', daysApart: 0 } });
    expect(found.get('a')).toMatchObject({ kind: 'SAME_AMOUNT_INVOICE', invoice: { id: 'inv-2' } });
    expect(found.get('s')).toEqual({ kind: 'SUPPLIER_HAS_INVOICES', invoice: null, supplier: { id: 's1', name: 'Nebula Hosting', invoiceCount: 1 } });
    expect(found.has('n')).toBe(false);
  });

  it('canone mensile uguale: ogni rata spiega una sola uscita, quella del suo mese; l’ordine di lettura non conta', () => {
    const months = ['01', '02', '03', '04'];
    const movements = [...months, '05'].map((m) => movement(`m${m}`, { counterpartyName: 'Nebula Hosting', bookingDate: `2026-${m}-28` }));
    const installments = months.map((m) => rate(`r${m}`, { issueDate: `2026-${m}-20`, dueDate: `2026-${m}-28`, paidOn: `2026-${m}-28` }));
    const found = signals({ movements, installments });
    expect([...found].map(([id, s]) => [id, s.invoice?.id])).toEqual(months.map((m) => [`m${m}`, `inv-r${m}`]));
    expect(signals({ movements: [...movements].reverse(), installments: [...installments].reverse() }).get('m02')).toEqual(found.get('m02'));
    expect(found.has('m05')).toBe(false);
  });

  it('una sola fattura e due uscite uguali: una sola segnata, e resta la sola anche dopo averla classificata «non spesa»', () => {
    const first = movement('a', { counterpartyName: 'Nebula Hosting', bookingDate: '2026-10-15' });
    const second = movement('b', { counterpartyName: 'Nebula Hosting', bookingDate: '2026-10-18' });
    expect(kinds({ movements: [first, second], installments: [rate('1')] })).toEqual({ a: 'IN_RECEIVED_INVOICE' });
    expect(kinds({ movements: [second], settled: [first], installments: [rate('1')] })).toEqual({});
  });

  it('limiti dei giorni: 15 con la prova, 5 senza, 60 per il fornitore', () => {
    const at = (bookingDate: string, counterpartyName: string) => kinds({ movements: [movement('m', { bookingDate, counterpartyName })], installments: [rate('1')] });
    expect(at('2026-10-30', 'Nebula Hosting')).toEqual({ m: 'IN_RECEIVED_INVOICE' });
    expect(at('2026-10-31', 'Nebula Hosting')).toEqual({});
    expect(at('2026-10-20', 'Altro Nome')).toEqual({ m: 'SAME_AMOUNT_INVOICE' });
    expect(at('2026-10-21', 'Altro Nome')).toEqual({});
    const supplier = (issueDate: string) =>
      kinds({ movements: [movement('m', { counterpartyName: 'Nebula Hosting' })], invoices: [{ supplierId: 's', supplierName: 'Nebula Hosting', issueDate }] });
    expect(supplier('2026-08-16')).toEqual({ m: 'SUPPLIER_HAS_INVOICES' });
    expect(supplier('2026-08-15')).toEqual({});
  });

  it('vale la data più vicina tra pagamento, scadenza ed emissione', () => {
    const far = { issueDate: '2026-01-01', dueDate: '2026-02-01', paidOn: '2026-10-14' };
    expect(signals({ movements: [movement('m', { counterpartyName: 'Nebula Hosting' })], installments: [rate('1', far)] }).get('m')?.invoice?.daysApart).toBe(1);
  });

  describe('inversione contabile: l’importo è l’imponibile, il documento ha l’IVA integrata', () => {
    const foreign = { amount: '12.20', invoiceNet: '10.00', invoiceTotal: '12.20' };
    const named = { counterpartyName: 'Nebula Hosting' };

    it('riconosciuta con la prova del fornitore, e dice su che cosa combacia', () => {
      expect(signals({ movements: [movement('m', named)], installments: [rate('1', foreign)] }).get('m')).toMatchObject({ kind: 'IN_RECEIVED_INVOICE', invoice: { id: 'inv-1', matchedOn: 'net' } });
      expect(signals({ movements: [movement('m', { ...named, amount: '-12.20' })], installments: [rate('1', foreign)] }).get('m')?.invoice?.matchedOn).toBe('total');
    });

    it('senza prova mai, nemmeno «stesso importo»', () => {
      expect(kinds({ movements: [movement('m', { counterpartyName: 'Altro Nome' })], installments: [rate('1', foreign)] })).toEqual({});
    });

    it('solo con una rata unica uguale al totale, nella stessa valuta, entro 15 giorni', () => {
      const of = (over: Partial<SignalInstallment>, bookingDate = '2026-10-15') => kinds({ movements: [movement('m', { ...named, bookingDate })], installments: [rate('1', { ...foreign, ...over })] });
      expect(of({ invoiceInstallments: 2 })).toEqual({});
      expect(of({ amount: '11.20' })).toEqual({});
      expect(of({ invoiceNet: null })).toEqual({});
      expect(of({ currency: 'USD' })).toEqual({});
      expect(of({}, '2026-10-30')).toEqual({ m: 'IN_RECEIVED_INVOICE' });
      expect(of({}, '2026-10-31')).toEqual({});
    });

    it('una rata spiega una sola uscita, e a parità di giorni vince il totale', () => {
      const net = movement('a', named);
      const total = movement('b', { ...named, amount: '-12.20' });
      expect(kinds({ movements: [net, total], installments: [rate('1', foreign)] })).toEqual({ b: 'IN_RECEIVED_INVOICE' });
      // una sola uscita e due fatture possibili: prima quella con il totale uguale
      expect(signals({ movements: [net], installments: [rate('1', foreign), rate('2')] }).get('a')?.invoice).toMatchObject({ id: 'inv-2', matchedOn: 'total' });
      // la più vicina vince comunque
      expect(signals({ movements: [net], installments: [rate('1', foreign), rate('2', { issueDate: '2026-10-12' })] }).get('a')?.invoice).toMatchObject({ id: 'inv-1', matchedOn: 'net' });
    });
  });

  it('un nome generico non basta: resta «stesso importo», da controllare', () => {
    expect(kinds({ movements: [movement('m', { counterpartyName: 'Servizi Italia' })], installments: [rate('1', { supplierName: 'Servizi Italia Srl' })] })).toEqual({ m: 'SAME_AMOUNT_INVOICE' });
  });

  it('numero citato: prova anche senza il nome; chi cita un’altra fattura non è spiegato da questa', () => {
    const cited = (remittance: string) =>
      kinds({ movements: [movement('m', { counterpartyName: 'Nebula Hosting', remittance, bookingDate: '2026-10-25' })], installments: [rate('38', { invoiceNumber: '38/2026' })] });
    expect(cited('Saldo FT 38')).toEqual({ m: 'IN_RECEIVED_INVOICE' });
    expect(cited('Saldo FT 41')).toEqual({});
    expect(kinds({ movements: [movement('m', { remittance: 'Saldo fattura 38', bookingDate: '2026-10-25' })], installments: [rate('1', { invoiceNumber: '38', supplierName: 'Altro' })] })).toEqual({ m: 'IN_RECEIVED_INVOICE' });
  });

  it('valute: in euro l’importo in euro, altrimenti quello d’origine; mai importi di valute diverse', () => {
    const usd = movement('m', { counterpartyName: 'Nebula Hosting', amount: '-9.20', originalAmount: '-10.00', originalCurrency: 'USD' });
    expect(kinds({ movements: [usd], installments: [rate('1', { currency: 'USD' })] })).toEqual({ m: 'IN_RECEIVED_INVOICE' });
    expect(kinds({ movements: [usd], installments: [rate('1')] })).toEqual({});
    expect(kinds({ movements: [usd], installments: [rate('1', { amount: '9.20' })] })).toEqual({ m: 'IN_RECEIVED_INVOICE' });
  });

  it('le commissioni non hanno segnali', () => {
    expect(kinds({ movements: [movement('m', { entryKind: 'fee', counterpartyName: 'Nebula Hosting' })], installments: [rate('1')], transferCandidates: new Set(['m']) })).toEqual({});
  });
});

describe('precedente', () => {
  const classified = (id: string, over: Partial<ClassifiedMovement>): ClassifiedMovement => ({
    id,
    bookingDate: '2026-01-01',
    entryKind: 'transaction',
    counterpartyName: 'Nebula Hosting',
    remittance: null,
    outcome: 'expense',
    categoryId: 'c1',
    categoryName: 'Software',
    categorySelectable: true,
    reason: null,
    classifiedAt: '2026-11-01T10:00:00.000Z',
    ...over,
  });

  it('l’ultima decisione per chiave con quante per esito; altri gruppi a parte', () => {
    const found = expensePrecedents([
      classified('1', { classifiedAt: '2026-11-02T10:00:00.000Z', categoryName: 'Rete', categorySelectable: false }),
      classified('2', {}),
      classified('3', { outcome: 'not_expense', categoryId: null, categoryName: null, reason: 'Già in fattura' }),
      classified('4', { counterpartyName: 'Altro' }),
    ]);
    expect(found.size).toBe(2);
    expect(found.get(expenseGroupKey(movement('x', { counterpartyName: 'NEBULA hosting 99' })))).toEqual({
      outcome: 'expense', categoryId: 'c1', categoryName: 'Rete', categorySelectable: false, reason: null,
      classifiedAt: '2026-11-02T10:00:00.000Z', expenseCount: 2, notExpenseCount: 1,
    });
  });
});
