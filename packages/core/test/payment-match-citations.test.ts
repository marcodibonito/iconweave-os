import { describe, expect, it } from 'vitest';
import {
  citedInvoiceNumbers,
  citedInvoices,
  invoiceCitationKey,
  invoiceIsCited,
  type MatchInstallment,
  type MatchInvoice,
  type MatchMovement,
  movementCitations,
  PAYMENT_MATCH_CONFIDENCE_REASONS,
  PAYMENT_MATCH_EXCLUSION_REASONS,
  paymentMatchCitationVerdict,
  paymentMatchConfidence,
  paymentMatchWarnings,
  proposePaymentMatches,
  scorePaymentMatch,
} from '../src/index.js';

// La fattura citata nei dettagli (puntata 57, prompt 6): grafie, numeri attaccati, elenchi, intervalli, anno, e tutto
// ciò che non deve contare (date, importi, codici lunghi, numeri senza parola di fattura). Nomi e codici inventati.

describe('citedInvoiceNumbers: le grafie delle causali', () => {
  it.each([
    ['SALDO FT 38', ['38']],
    ['saldo ft. 38', ['38']],
    ['Fatt 38', ['38']],
    ['Fatt. 38', ['38']],
    ['Fat 38', ['38']],
    ['Fat. 38', ['38']],
    ['Fattura 38', ['38']],
    ['Fatture 38', ['38']],
    ['Fatt.n. 38', ['38']],
    ['Fatt.n.38', ['38']],
    ['Ft n. 38', ['38']],
    ['FATTURA N. 38', ['38']],
    ['fattura nr 38', ['38']],
    ['fattura numero 38', ['38']],
    ['fattura n° 38', ['38']],
    ['Invoice 38', ['38']],
    ['n. 38', ['38']],
    ['nr 38', ['38']],
    ['num 38', ['38']],
    ['rif 38', ['38']],
    ['Rif. 38', ['38']],
  ])('«%s» cita %j', (text, expected) => {
    expect(citedInvoiceNumbers(text)).toEqual(expected);
  });

  it.each([
    ['FT38', ['38']],
    ['FT.38', ['38']],
    ['FT/38', ['38']],
    ['FT-38', ['38']],
    ['n.38', ['38']],
    ['FT 0038', ['38']],
    ['Fatt.: 38', ['38']],
  ])('numero attaccato o con segni «%s» ⇒ %j', (text, expected) => {
    expect(citedInvoiceNumbers(text)).toEqual(expected);
  });

  it.each([
    ['FT 38 e 39', ['38', '39']],
    ['FT 38, 39', ['38', '39']],
    ['FT 38 + 39', ['38', '39']],
    ['fatture 38, 39 e 40', ['38', '39', '40']],
    ['FT 38-39', ['38', '39']],
    ['FT 38-40', ['38', '39', '40']],
  ])('elenchi e intervalli brevi «%s» ⇒ %j', (text, expected) => {
    expect(citedInvoiceNumbers(text)).toEqual(expected);
  });

  it('un intervallo lungo, o all’indietro, vale solo per il primo numero', () => {
    expect(citedInvoiceNumbers('FT 38-90')).toEqual(['38']);
    expect(citedInvoiceNumbers('FT 38-12')).toEqual(['38']);
  });

  it('il numero con l’anno vale come il numero, e l’anno resta', () => {
    expect(citedInvoices('FT 38/2026')).toEqual([{ number: '38', year: 2026, strength: 'strong' }]);
    expect(citedInvoices('FT 38-2026')).toEqual([{ number: '38', year: 2026, strength: 'strong' }]);
    expect(citedInvoiceNumbers('fatt. 38/26')).toEqual(['38']);
    expect(citedInvoices('Saldo fattura 2026/15')).toEqual([{ number: '15', year: 2026, strength: 'strong' }]);
    expect(invoiceIsCited({ invoiceNumber: '2026/15', issueDate: '2026-10-01' }, citedInvoices('Saldo fattura 2026/15'))).toBe(true);
    expect(citedInvoices('fatt. 38/26')[0]?.year).toBeNull();
  });

  it('una parola forte rende forte anche lo stesso numero letto dopo una debole', () => {
    expect(citedInvoices('rif 38 saldo FT 38')).toEqual([{ number: '38', year: null, strength: 'strong' }]);
    expect(citedInvoices('rif 38')).toEqual([{ number: '38', year: null, strength: 'weak' }]);
  });
});

describe('citedInvoiceNumbers: che cosa non conta', () => {
  it('i numeri senza parola di fattura, anche brevi', () => {
    expect(citedInvoiceNumbers('Bonifico 38 saldo')).toEqual([]);
    expect(citedInvoiceNumbers('38')).toEqual([]);
    expect(citedInvoiceNumbers(null)).toEqual([]);
    expect(citedInvoiceNumbers('')).toEqual([]);
  });

  it('i codici lunghi: COD.DISP., CRO, TRN, IBAN, oltre 8 cifre anche dopo una parola di fattura', () => {
    expect(citedInvoiceNumbers('COD.DISP. 0126090440911078')).toEqual([]);
    expect(citedInvoiceNumbers('CRO 12345678901 TRN 0306909606123456')).toEqual([]);
    expect(citedInvoiceNumbers('IBAN IT60X0542811101000000123456')).toEqual([]);
    expect(citedInvoiceNumbers('FT 123456789')).toEqual([]);
    expect(citedInvoiceNumbers('FT 12345678')).toEqual(['12345678']);
  });

  it('le date, con barre, trattini o punti', () => {
    expect(citedInvoiceNumbers('FT 04/09/2026')).toEqual([]);
    expect(citedInvoiceNumbers('fattura del 04-09-2026')).toEqual([]);
    expect(citedInvoiceNumbers('FT 04.09.2026')).toEqual([]);
    expect(citedInvoiceNumbers('Bonifico del 04/09/2026')).toEqual([]);
  });

  it('gli importi: decimali, migliaia, valuta, percentuali', () => {
    expect(citedInvoiceNumbers('FT 4.880,00')).toEqual([]);
    expect(citedInvoiceNumbers('FT 38,50')).toEqual([]);
    // senza spazio dopo la virgola è un decimale, non un elenco
    expect(citedInvoiceNumbers('FT 38,39')).toEqual([]);
    expect(citedInvoiceNumbers('n. 50 euro')).toEqual([]);
    expect(citedInvoiceNumbers('n. 50 €')).toEqual([]);
    expect(citedInvoiceNumbers('n. 22%')).toEqual([]);
    expect(citedInvoiceNumbers('FT 38 e 4.880,00')).toEqual(['38']);
  });

  it('i numeri attaccati a lettere e lo zero', () => {
    expect(citedInvoiceNumbers('FT 38AB')).toEqual([]);
    expect(citedInvoiceNumbers('AB12FT 38')).toEqual([]);
    expect(citedInvoiceNumbers('FT 0')).toEqual([]);
  });

  it('parole che contengono le sigle non sono parole di fattura', () => {
    expect(citedInvoiceNumbers('fatto 38')).toEqual([]);
    expect(citedInvoiceNumbers('soft 38')).toEqual([]);
    expect(citedInvoiceNumbers('nota 38')).toEqual([]);
  });
});

describe('citedInvoiceNumbers: «n.» e «rif» da soli', () => {
  it('una quantità dopo il numero non è una fattura', () => {
    expect(citedInvoiceNumbers('N. 5 rate')).toEqual([]);
    expect(citedInvoiceNumbers('saldo n. 3 fatture')).toEqual([]);
    expect(citedInvoiceNumbers('n. 12 mesi di canone')).toEqual([]);
  });

  it('un indirizzo, un telefono o un altro documento prima di «n.»', () => {
    expect(citedInvoiceNumbers('Via Roma n. 5')).toEqual([]);
    expect(citedInvoiceNumbers('Via Giuseppe Verdi n. 5')).toEqual([]);
    expect(citedInvoiceNumbers('ordine n. 45')).toEqual([]);
    expect(citedInvoiceNumbers('contratto n. 12')).toEqual([]);
    expect(citedInvoiceNumbers('DDT n. 7')).toEqual([]);
    expect(citedInvoiceNumbers('prot. n. 7')).toEqual([]);
    expect(citedInvoiceNumbers('rata n. 2')).toEqual([]);
    expect(citedInvoiceNumbers('tel n. 333')).toEqual([]);
  });

  it('«Rif. 123456» resta una citazione debole (conta solo se la fattura esiste)', () => {
    expect(citedInvoices('Rif. 123456')).toEqual([{ number: '123456', year: null, strength: 'weak' }]);
  });

  it('dopo una parola debole l’elenco non prende le quantità', () => {
    expect(citedInvoiceNumbers('FT 38 e 2 rate')).toEqual(['38']);
  });

  it('una parola forte con l’altro documento prima conta comunque', () => {
    expect(citedInvoiceNumbers('ordine 45 ft 38')).toEqual(['38']);
  });
});

describe('invoiceCitationKey e invoiceIsCited', () => {
  it('le forme dei numeri di fattura', () => {
    expect(invoiceCitationKey('38')).toEqual({ number: '38', year: null });
    expect(invoiceCitationKey('0038')).toEqual({ number: '38', year: null });
    expect(invoiceCitationKey('38/2026')).toEqual({ number: '38', year: 2026 });
    expect(invoiceCitationKey('FPR 38/26')).toEqual({ number: '38', year: null });
    expect(invoiceCitationKey('2026/38')).toEqual({ number: '38', year: 2026 });
    expect(invoiceCitationKey('ABC')).toBeNull();
  });

  it('l’anno della citazione deve tornare con l’anno dell’emissione', () => {
    const cited = citedInvoices('FT 38/2026');
    expect(invoiceIsCited({ invoiceNumber: '38', issueDate: '2026-08-01' }, cited)).toBe(true);
    expect(invoiceIsCited({ invoiceNumber: '38', issueDate: '2025-08-01' }, cited)).toBe(false);
    expect(invoiceIsCited({ invoiceNumber: '38', issueDate: null }, cited)).toBe(true);
    expect(invoiceIsCited({ invoiceNumber: '39', issueDate: '2026-08-01' }, cited)).toBe(false);
    expect(invoiceIsCited({ invoiceNumber: '38', issueDate: '2025-08-01' }, citedInvoices('FT 38'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Il caso del 4/9, ricostruito con dati inventati
// ---------------------------------------------------------------------------------------------------------------

const DETAILS = 'COD.DISP. 0126090440911078 CASH NOTPROVIDED SALDO FT 38 Bonifico A Vostro Favore Disposto Da MITT. GAMMA SERVIZI SRL BENEF. DELTA SRLS';

const move = (overrides: Partial<MatchMovement> = {}): MatchMovement => ({
  id: 'm-0409',
  accountId: 'bank-1',
  bookingDate: '2026-09-04',
  amount: '4880.00',
  currency: 'EUR',
  entryKind: 'transaction',
  originalAmount: null,
  originalCurrency: null,
  counterpartyName: null,
  remittance: 'Bonifico a vostro favore',
  transactionId: null,
  details: DETAILS,
  inInternalTransfer: false,
  allocated: '0.00',
  allocatedCurrency: null,
  ...overrides,
});

const rate = (overrides: Partial<MatchInstallment> = {}): MatchInstallment => ({
  id: 'r-42',
  invoiceId: 'f-42',
  invoiceNumber: '42',
  direction: 'issued',
  documentType: 'invoice',
  counterpartyId: 'c-gamma',
  counterpartyName: 'Gamma Servizi S.r.l.',
  amount: '4880.00',
  currency: 'EUR',
  status: 'not_paid',
  paidOn: null,
  dueDate: '2026-09-30',
  removed: false,
  documentMissing: false,
  documentReversed: false,
  allocated: '0.00',
  issueDate: '2026-11-02',
  ...overrides,
});

const invoice = (overrides: Partial<MatchInvoice> = {}): MatchInvoice => ({
  invoiceId: 'f-38',
  invoiceNumber: '38',
  direction: 'issued',
  documentType: 'invoice',
  counterpartyId: 'c-gamma',
  issueDate: '2026-08-01',
  ...overrides,
});

const INVOICE_42 = invoice({ invoiceId: 'f-42', invoiceNumber: '42', issueDate: '2026-11-02' });
const INVOICE_38 = invoice();

describe('il movimento del 4/9: cita la 38 chiusa, aperta la 42 dello stesso importo', () => {
  it('nei dettagli è citata solo la 38, non il codice della disposizione', () => {
    expect(movementCitations(move())).toEqual([{ number: '38', year: null, strength: 'strong' }]);
  });

  it('nessuna proposta: esclusa perché cita un’altra fattura', () => {
    const result = proposePaymentMatches([move()], [rate()], { invoices: [INVOICE_38, INVOICE_42] });
    expect(result.proposals).toEqual([]);
    expect(result.exclusions.map((item) => [item.key, item.reason])).toEqual([['m-0409:r-42', 'CITES_OTHER_INVOICE']]);
  });

  it('senza la data di emissione resta esclusa per la citazione', () => {
    const result = proposePaymentMatches([move()], [rate({ issueDate: null })], { invoices: [INVOICE_38, { ...INVOICE_42, issueDate: null }] });
    expect(result.proposals).toEqual([]);
    expect(result.exclusions[0]?.reason).toBe('CITES_OTHER_INVOICE');
  });

  it('senza citazione, la 42 emessa dopo il bonifico è esclusa per la data', () => {
    const result = proposePaymentMatches([move({ details: null })], [rate()], { invoices: [INVOICE_38, INVOICE_42] });
    expect(result.proposals).toEqual([]);
    expect(result.exclusions.map((item) => item.reason)).toEqual(['BEFORE_ISSUE_DATE']);
  });

  it('la 38 di un altro cliente non esclude la 42: il numero non è tra le fatture della controparte, resta da scegliere', () => {
    const result = proposePaymentMatches([move()], [rate({ issueDate: '2026-08-20' })], {
      invoices: [invoice({ counterpartyId: 'c-altro' }), { ...INVOICE_42, issueDate: '2026-08-20' }],
    });
    expect(result.exclusions).toEqual([]);
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0]?.confidence).toBe('to_choose');
    expect(result.proposals[0]?.confidenceReasons).toContain('CITED_INVOICE_NOT_FOUND');
  });

  it('una 38 ricevuta (verso sbagliato) non conta come fattura della controparte', () => {
    const result = proposePaymentMatches([move()], [rate({ issueDate: '2026-08-20' })], {
      invoices: [invoice({ direction: 'received' }), { ...INVOICE_42, issueDate: '2026-08-20' }],
    });
    expect(result.exclusions).toEqual([]);
    expect(result.proposals[0]?.confidence).toBe('to_choose');
  });

  it('la proposta sulla 38 aperta nasce, con il numero della fattura tra i motivi', () => {
    const rate38 = rate({ id: 'r-38', invoiceId: 'f-38', invoiceNumber: '38', issueDate: '2026-08-01', dueDate: '2026-09-04' });
    const result = proposePaymentMatches([move()], [rate38, rate()], { invoices: [INVOICE_38, INVOICE_42] });
    expect(result.proposals.map((proposal) => proposal.key)).toEqual(['m-0409:r-38']);
    expect(result.proposals[0]?.scoreReasons).toContain('INVOICE_NUMBER');
    expect(result.exclusions.map((item) => item.key)).toEqual(['m-0409:r-42']);
  });

  it('le fatture conosciute predefinite sono quelle delle rate date', () => {
    const rate38 = rate({ id: 'r-38', invoiceId: 'f-38', invoiceNumber: '38', issueDate: '2026-08-01', dueDate: '2026-09-04' });
    const result = proposePaymentMatches([move()], [rate38, rate()]);
    expect(result.proposals.map((proposal) => proposal.key)).toEqual(['m-0409:r-38']);
  });

  it('una proposta scartata non si conta tra le escluse', () => {
    const result = proposePaymentMatches([move()], [rate()], { invoices: [INVOICE_38, INVOICE_42], discarded: new Set(['m-0409:r-42']) });
    expect(result.proposals).toEqual([]);
    expect(result.exclusions).toEqual([]);
  });
});

describe('data di emissione e acconti', () => {
  it('un acconto che cita la fattura emessa dopo resta proposto', () => {
    const result = proposePaymentMatches([move({ details: 'ACCONTO FT 42' })], [rate()], { invoices: [INVOICE_42] });
    expect(result.exclusions).toEqual([]);
    expect(result.proposals.map((proposal) => proposal.key)).toEqual(['m-0409:r-42']);
  });

  it('lo stesso giorno dell’emissione non è prima', () => {
    const result = proposePaymentMatches([move({ details: null })], [rate({ issueDate: '2026-09-04' })], { invoices: [] });
    expect(result.exclusions).toEqual([]);
    expect(result.proposals).toHaveLength(1);
  });

  it('una combinazione con una rata emessa dopo il movimento non nasce', () => {
    const a = rate({ id: 'r-a', invoiceId: 'f-a', invoiceNumber: '50', amount: '2440.00', issueDate: '2026-08-01' });
    const b = rate({ id: 'r-b', invoiceId: 'f-b', invoiceNumber: '51', amount: '2440.00', issueDate: '2026-10-01' });
    const result = proposePaymentMatches([move({ details: null })], [a, b]);
    expect(result.proposals).toEqual([]);
    expect(result.exclusions.map((item) => [item.key, item.reason])).toEqual([['m-0409:r-a,r-b', 'BEFORE_ISSUE_DATE']]);
  });

  it('escluse le singole, si cercano le combinazioni della fattura citata', () => {
    const a = rate({ id: 'r-a', invoiceId: 'f-38', invoiceNumber: '38', amount: '2440.00', issueDate: '2026-08-01', dueDate: '2026-09-01' });
    const b = rate({ id: 'r-b', invoiceId: 'f-38', invoiceNumber: '38', amount: '2440.00', issueDate: '2026-08-01', dueDate: '2026-09-04' });
    const result = proposePaymentMatches([move()], [a, b, rate()], { invoices: [INVOICE_38, INVOICE_42] });
    expect(result.proposals.map((proposal) => proposal.key)).toEqual(['m-0409:r-a,r-b']);
    expect(result.exclusions.map((item) => item.key)).toEqual(['m-0409:r-42']);
  });
});

describe('un movimento senza citazioni resta come prima', () => {
  it('stessa proposta, stesso punteggio, nessuna esclusione', () => {
    const plain = move({ details: null, remittance: 'Bonifico', counterpartyName: 'GAMMA SERVIZI SRL', bookingDate: '2026-09-28' });
    const installment = rate({ issueDate: '2026-08-01' });
    const result = proposePaymentMatches([plain], [installment], { invoices: [INVOICE_38, INVOICE_42] });
    expect(result.exclusions).toEqual([]);
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0]?.score).toBe(scorePaymentMatch(plain, [installment]).score);
    expect(result.proposals[0]?.confidenceReasons).not.toContain('CITED_INVOICE_NOT_FOUND');
  });

  it('una citazione debole che non torna non cambia il grado', () => {
    const weak = move({ details: 'Rif. 123456', counterpartyName: 'GAMMA SERVIZI SRL', bookingDate: '2026-09-28' });
    const result = proposePaymentMatches([weak], [rate({ issueDate: '2026-08-01' })], { invoices: [INVOICE_38] });
    expect(result.exclusions).toEqual([]);
    expect(result.proposals[0]?.confidence).toBe('sure');
  });

  it('una citazione debole che torna con una fattura della controparte esclude', () => {
    const weak = move({ details: 'Rif. 38', bookingDate: '2026-09-28' });
    const result = proposePaymentMatches([weak], [rate({ issueDate: '2026-08-01' })], { invoices: [INVOICE_38] });
    expect(result.exclusions.map((item) => item.reason)).toEqual(['CITES_OTHER_INVOICE']);
  });
});

describe('verdetto, avvisi e grado', () => {
  it('paymentMatchCitationVerdict dice citata, esclusa o non trovata', () => {
    const cites = movementCitations(move());
    expect(paymentMatchCitationVerdict(move(), [rate()], cites, [INVOICE_38])).toEqual({ exclusion: 'CITES_OTHER_INVOICE', citedNotFound: false, cited: false });
    expect(paymentMatchCitationVerdict(move(), [rate({ issueDate: null })], cites, [])).toEqual({ exclusion: null, citedNotFound: true, cited: false });
    expect(paymentMatchCitationVerdict(move(), [rate({ invoiceNumber: '38' })], cites, [])).toEqual({ exclusion: null, citedNotFound: false, cited: true });
  });

  it('avvisi dell’abbinamento a mano: un’altra fattura citata e la data di emissione', () => {
    expect(paymentMatchWarnings(move(), rate(), [INVOICE_38])).toEqual(['CITES_OTHER_INVOICE', 'BEFORE_ISSUE_DATE']);
    expect(paymentMatchWarnings(move({ details: null }), rate(), [INVOICE_38])).toEqual(['BEFORE_ISSUE_DATE']);
    expect(paymentMatchWarnings(move(), rate({ issueDate: null }), [])).toEqual(['CITES_OTHER_INVOICE']);
    expect(paymentMatchWarnings(move({ details: 'ACCONTO FT 42' }), rate(), [])).toEqual([]);
  });

  it('una fattura citata non trovata rende la proposta da scegliere', () => {
    const graded = paymentMatchConfidence({
      ambiguous: false,
      movementShared: false,
      installmentShared: false,
      daysApart: 0,
      dated: true,
      scoreReasons: ['NAME_MATCH'],
      complete: true,
      citedInvoiceNotFound: true,
    });
    expect(graded).toEqual({ confidence: 'to_choose', reasons: ['CITED_INVOICE_NOT_FOUND'] });
    expect(PAYMENT_MATCH_CONFIDENCE_REASONS).toContain('CITED_INVOICE_NOT_FOUND');
    expect(PAYMENT_MATCH_EXCLUSION_REASONS).toEqual(['CITES_OTHER_INVOICE', 'BEFORE_ISSUE_DATE']);
  });

  it('FT38 attaccato vale come numero della fattura nel punteggio', () => {
    const scored = scorePaymentMatch(move({ details: 'SALDO FT38' }), [rate({ invoiceNumber: '38' })]);
    expect(scored.reasons).toContain('INVOICE_NUMBER');
  });
});
