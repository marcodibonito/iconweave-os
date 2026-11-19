import { describe, expect, it } from 'vitest';
import {
  composeProposalEmail,
  formatProposalAmountIt,
  formatQuantityIt,
  type ProposalMailInput,
  proposalContentHash,
  proposalItemLine,
  proposalValidityExpired,
  unitWordIt,
} from '../src/index.js';

// Email dell'offerta (puntata 37): testo composto dal codice dalla versione, deterministico, importi esatti in italiano.

const base = (over: Partial<ProposalMailInput> = {}): ProposalMailInput => ({
  opportunityTitle: 'Sito vetrina',
  version: 2,
  subject: 'Offerta per il sito',
  body: 'Gentile cliente,\nle inviamo la nostra offerta.\n\nIl team commerciale',
  currency: 'EUR',
  amount: '2150.50',
  validUntil: '2026-12-31',
  items: [
    { position: 2, code: null, description: 'Supporto', quantity: '1.50', unit: 'ora', unitAmount: '100.33', lineAmount: '150.50' },
    { position: 1, code: 'SITO-BASE', description: 'Sito vetrina', quantity: '1', unit: 'forfait', unitAmount: '2000', lineAmount: '2000.00' },
  ],
  ...over,
});

describe('formato in italiano', () => {
  it('importi con il punto delle migliaia, la virgola e la valuta', () => {
    expect(formatProposalAmountIt('1234567.5', 'EUR')).toBe('1.234.567,50 EUR');
    expect(formatProposalAmountIt('0', 'USD')).toBe('0,00 USD');
    expect(formatProposalAmountIt('999.99', 'EUR')).toBe('999,99 EUR');
  });

  it('quantità senza zeri inutili e unità accordata', () => {
    expect(formatQuantityIt('2.00')).toBe('2');
    expect(formatQuantityIt('1.50')).toBe('1,5');
    expect(formatQuantityIt('1234.25')).toBe('1.234,25');
    expect(unitWordIt('ora', '1.00')).toBe('ora');
    expect(unitWordIt('ora', '1.5')).toBe('ore');
    expect(unitWordIt('forfait', '3')).toBe('forfait');
    expect(unitWordIt('giorno', '2')).toBe('giorni');
  });

  it('riga dell’elenco con codice, descrizione, quantità, importo unitario e di riga', () => {
    expect(proposalItemLine(base().items[1]!, 0, 'EUR')).toBe('1. SITO-BASE · Sito vetrina: 1 forfait × 2.000,00 EUR = 2.000,00 EUR');
    expect(proposalItemLine(base().items[0]!, 1, 'EUR')).toBe('2. Supporto: 1,5 ore × 100,33 EUR = 150,50 EUR');
  });
});

describe('composeProposalEmail', () => {
  it('compone oggetto e testo dalla versione, voci in ordine di posizione', () => {
    const result = composeProposalEmail(base(), '2026-11-19');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.subject).toBe('Offerta per il sito');
    expect(result.body).toBe(
      [
        'Gentile cliente,',
        'le inviamo la nostra offerta.',
        '',
        'Il team commerciale',
        '',
        'Offerta n. 2 — Sito vetrina',
        '',
        '1. SITO-BASE · Sito vetrina: 1 forfait × 2.000,00 EUR = 2.000,00 EUR',
        '2. Supporto: 1,5 ore × 100,33 EUR = 150,50 EUR',
        '',
        'Totale: 2.150,50 EUR',
        'Importi in EUR.',
        'Offerta valida fino al 31/12/2026.',
      ].join('\n'),
    );
    expect(result.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('è deterministica e senza validità non scrive la riga della validità', () => {
    const a = composeProposalEmail(base({ validUntil: null }));
    const b = composeProposalEmail(base({ validUntil: null }));
    expect(a).toEqual(b);
    expect(a.ok && a.body.includes('valida fino')).toBe(false);
  });

  it('il titolo della trattativa sta su una riga', () => {
    const result = composeProposalEmail(base({ opportunityTitle: 'Sito\nvetrina\t nuovo' }));
    expect(result.ok && result.body.includes('Offerta n. 2 — Sito vetrina nuovo')).toBe(true);
  });

  it('senza oggetto, testo o voci ⇒ blocchi con il campo', () => {
    const result = composeProposalEmail(base({ subject: null, body: '  ', items: [] }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => [b.code, b.field])).toEqual([
      ['SUBJECT_MISSING', 'subject'],
      ['BODY_MISSING', 'body'],
      ['ITEMS_MISSING', 'items'],
    ]);
  });

  it('totale diverso dalla somma delle voci ⇒ blocco', () => {
    const result = composeProposalEmail(base({ amount: '2150.51' }));
    expect(!result.ok && result.blockers[0]?.code).toBe('AMOUNT_MISMATCH');
  });

  it('validità passata ⇒ blocco; il giorno stesso è ancora valido', () => {
    expect(proposalValidityExpired('2026-11-18', '2026-11-19')).toBe(true);
    expect(proposalValidityExpired('2026-11-19', '2026-11-19')).toBe(false);
    expect(proposalValidityExpired(null, '2026-11-19')).toBe(false);
    const result = composeProposalEmail(base({ validUntil: '2026-11-01' }), '2026-11-19');
    expect(!result.ok && result.blockers.map((b) => b.field)).toEqual(['validUntil']);
  });

  it('testo composto oltre i tetti delle email ⇒ blocco sul campo della email', () => {
    const result = composeProposalEmail(base({ body: 'x'.repeat(19_990) }));
    expect(!result.ok && result.blockers.map((b) => [b.code, b.field])).toEqual([['BODY_TOO_LONG', 'body']]);
    const lines = composeProposalEmail(base({ body: Array.from({ length: 995 }, () => 'riga').join('\n') }));
    expect(!lines.ok && lines.blockers[0]?.code).toBe('BODY_TOO_MANY_LINES');
  });

  it('caratteri invisibili nel testo ⇒ blocco, mai una correzione silenziosa', () => {
    const result = composeProposalEmail(base({ body: 'Ciao‮' }));
    expect(!result.ok && result.blockers[0]?.code).toBe('BODY_CONTROL_CHAR');
  });
});

describe('proposalContentHash', () => {
  it('non dipende da zeri, ordine di arrivo delle righe, titolo o versione', () => {
    const a = base();
    const b = base({
      amount: '2150.5',
      opportunityTitle: 'Altro titolo',
      version: 9,
      items: [...base().items].reverse().map((item) => ({ ...item, quantity: item.quantity === '1' ? '1.00' : item.quantity })),
    });
    expect(proposalContentHash(a)).toBe(proposalContentHash(b));
  });

  it('cambia con oggetto, testo, voci, totale, valuta o validità', () => {
    const h = proposalContentHash(base());
    expect(proposalContentHash(base({ subject: 'Altro' }))).not.toBe(h);
    expect(proposalContentHash(base({ body: 'Altro' }))).not.toBe(h);
    expect(proposalContentHash(base({ currency: 'USD' }))).not.toBe(h);
    expect(proposalContentHash(base({ validUntil: '2027-01-01' }))).not.toBe(h);
    expect(proposalContentHash(base({ validUntil: null }))).not.toBe(h);
    const items = base().items.map((item) => (item.position === 2 ? { ...item, description: 'Assistenza' } : item));
    expect(proposalContentHash(base({ items }))).not.toBe(h);
  });
});
