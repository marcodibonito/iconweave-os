import { describe, expect, it } from 'vitest';
import {
  canonicalVatRate,
  checkVat,
  computeProposalAmounts,
  computeProposalVat,
  netAmountCents,
  parseDiscountHundredths,
  PROPOSAL_VAT_NATURES,
  PROPOSAL_VAT_RATES,
  vatAmountCents,
  lineAmountCents,
  parseProposalAmountCents,
  parseQuantityHundredths,
  ProposalRuleError,
  sameAmount,
} from '../src/proposal-rules.js';
import { formatCents } from '../src/commission-rules.js';

// Contenuto delle offerte (migrazione 0029): importi in centesimi esatti, arrotondamento half-up al centesimo.

describe('importi e quantità', () => {
  it('legge importi e quantità come interi esatti', () => {
    expect(parseProposalAmountCents('1250')).toBe(125000n);
    expect(parseProposalAmountCents('1250.5')).toBe(125050n);
    expect(parseProposalAmountCents('0.07')).toBe(7n);
    expect(parseQuantityHundredths('1.5')).toBe(150n);
    expect(parseQuantityHundredths('3')).toBe(300n);
  });

  it('rifiuta formati non validi, negativi e quantità zero', () => {
    for (const bad of ['', '-1', '1,50', '1.234', 'abc', '1e3', '1234567890123']) {
      expect(() => parseProposalAmountCents(bad)).toThrow(ProposalRuleError);
    }
    expect(() => parseQuantityHundredths('0')).toThrow(/maggiore di zero/);
    expect(() => parseQuantityHundredths('0.00')).toThrow(ProposalRuleError);
    expect(() => parseQuantityHundredths('123456789')).toThrow(ProposalRuleError);
  });

  it('scrive i centesimi con due cifre', () => {
    expect(formatCents(0n)).toBe('0.00');
    expect(formatCents(5n)).toBe('0.05');
    expect(formatCents(123456n)).toBe('1234.56');
  });

  it('confronta importi scritti in modo diverso', () => {
    expect(sameAmount('10', '10.00')).toBe(true);
    expect(sameAmount('10.1', '10.10')).toBe(true);
    expect(sameAmount('10.01', '10.1')).toBe(false);
    expect(sameAmount('x', '1')).toBe(false);
  });
});

describe('importo di riga', () => {
  it('quantità × importo unitario, half-up al centesimo', () => {
    // 1.5 × 33.33 = 49.995 ⇒ 50.00
    expect(lineAmountCents(150n, 3333n)).toBe(5000n);
    // 0.33 × 0.10 = 0.033 ⇒ 0.03
    expect(lineAmountCents(33n, 10n)).toBe(3n);
    // 0.5 × 0.01 = 0.005 ⇒ 0.01
    expect(lineAmountCents(50n, 1n)).toBe(1n);
    // 2 × 0 = 0
    expect(lineAmountCents(200n, 0n)).toBe(0n);
  });

  it('righe e totale come testo decimale', () => {
    expect(
      computeProposalAmounts([
        { quantity: '1.5', unitAmount: '33.33' },
        { quantity: '10', unitAmount: '80' },
        { quantity: '1', unitAmount: '0.5' },
      ]),
    ).toEqual({ lines: ['50.00', '800.00', '0.50'], netLines: ['50.00', '800.00', '0.50'], total: '850.50', vat: null });
    expect(computeProposalAmounts([])).toEqual({ lines: [], netLines: [], total: '0.00', vat: null });
  });

  it('indica la riga sbagliata e rifiuta importi oltre numeric(14,2)', () => {
    expect(() => computeProposalAmounts([{ quantity: '1', unitAmount: '1' }, { quantity: '0', unitAmount: '1' }])).toThrow(/Riga 2/);
    expect(() => computeProposalAmounts([{ quantity: '99999999', unitAmount: '999999999999' }])).toThrow(
      expect.objectContaining({ code: 'AMOUNT_TOO_LARGE' }),
    );
    expect(() =>
      computeProposalAmounts([
        { quantity: '1', unitAmount: '999999999999.99' },
        { quantity: '1', unitAmount: '1' },
      ]),
    ).toThrow(expect.objectContaining({ code: 'AMOUNT_TOO_LARGE' }));
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Sconto e IVA (migrazione 0035, puntata 41)
// ---------------------------------------------------------------------------------------------------------------

describe('sconto per riga', () => {
  it('imponibile = importo di riga × (100 − sconto) / 100, half-up al centesimo', () => {
    expect(netAmountCents(100000n, 1000n)).toBe(90000n);
    // 33,33 × (1 − 0,15) = 28,3305 ⇒ 28,33; 0,05 × 0,5 = 0,025 ⇒ 0,03 (half-up).
    expect(netAmountCents(3333n, 1500n)).toBe(2833n);
    expect(netAmountCents(5n, 5000n)).toBe(3n);
    expect(netAmountCents(1n, 5000n)).toBe(1n);
    expect(netAmountCents(12345n, 0n)).toBe(12345n);
    expect(netAmountCents(12345n, 10000n)).toBe(0n);
  });

  it('legge lo sconto tra 0 e 100 con al più due decimali', () => {
    expect(parseDiscountHundredths('0')).toBe(0n);
    expect(parseDiscountHundredths('12.5')).toBe(1250n);
    expect(parseDiscountHundredths('100')).toBe(10000n);
    for (const bad of ['-1', '100.01', '101', '1.234', 'x', '', '1,5']) {
      expect(() => parseDiscountHundredths(bad)).toThrow(ProposalRuleError);
    }
  });
});

describe('aliquote e natura', () => {
  it('elenco chiuso; forma canonica senza zeri', () => {
    expect([...PROPOSAL_VAT_RATES]).toEqual(['22', '10', '5', '4', '0']);
    expect(canonicalVatRate('22.00')).toBe('22');
    expect(canonicalVatRate('0.00')).toBe('0');
    expect(canonicalVatRate(null)).toBeNull();
    for (const bad of ['21', '22.5', '-22', 'iva', '100']) expect(() => canonicalVatRate(bad)).toThrow(/Aliquota IVA non ammessa/);
  });

  it('natura obbligatoria con lo zero, vietata altrimenti, dall’elenco della fattura elettronica', () => {
    expect(checkVat('0', 'N2.2')).toEqual({ vatRate: '0', vatNature: 'N2.2' });
    expect(checkVat('22', null)).toEqual({ vatRate: '22', vatNature: null });
    expect(() => checkVat('0', null)).toThrow(expect.objectContaining({ code: 'VAT_NATURE_REQUIRED', field: 'vatNature' }));
    expect(() => checkVat('0', 'N2')).toThrow(expect.objectContaining({ code: 'VAT_NATURE_INVALID' }));
    expect(() => checkVat('22', 'N4')).toThrow(expect.objectContaining({ code: 'VAT_NATURE_NOT_ALLOWED' }));
    expect(PROPOSAL_VAT_NATURES).toHaveLength(21);
    expect(PROPOSAL_VAT_NATURES).toContain('N3.6');
    expect(PROPOSAL_VAT_NATURES).not.toContain('N6');
  });
});

describe('computeProposalAmounts con sconto e IVA', () => {
  it('IVA per aliquota sulla somma degli imponibili, non riga per riga', () => {
    // Tre righe da 0,05 al 22%: riga per riga 0,011 ⇒ 0,01 × 3 = 0,03; sul totale 0,15 × 22% = 0,033 ⇒ 0,03.
    // Tre righe da 0,07: riga per riga 0,0154 ⇒ 0,02 × 3 = 0,06; sul totale 0,21 × 22% = 0,0462 ⇒ 0,05.
    const lines = Array.from({ length: 3 }, () => ({ quantity: '1', unitAmount: '0.07', vatRate: '22' }));
    const result = computeProposalAmounts(lines);
    expect(result.total).toBe('0.21');
    expect(result.vat).toEqual({
      summary: [{ vatRate: '22', vatNature: null, taxableAmount: '0.21', vatAmount: '0.05' }],
      vatAmount: '0.05',
      grossAmount: '0.26',
    });
  });

  it('sconto, due aliquote e un’operazione senza IVA; riepilogo dalla più alta, natura in ordine', () => {
    const result = computeProposalAmounts([
      { quantity: '2', unitAmount: '400', discountPercent: '10', vatRate: '10' },
      { quantity: '1', unitAmount: '1000', vatRate: '22.00' },
      { quantity: '1', unitAmount: '300', vatRate: '0', vatNature: 'N4' },
      { quantity: '1', unitAmount: '200', vatRate: '0', vatNature: 'N2.2' },
      { quantity: '3', unitAmount: '33.33', discountPercent: '15', vatRate: '22' },
    ]);
    expect(result.lines).toEqual(['800.00', '1000.00', '300.00', '200.00', '99.99']);
    // 99,99 × 0,85 = 84,9915 ⇒ 84,99.
    expect(result.netLines).toEqual(['720.00', '1000.00', '300.00', '200.00', '84.99']);
    expect(result.total).toBe('2304.99');
    expect(result.vat?.summary).toEqual([
      // 1084,99 × 22% = 238,6978 ⇒ 238,70.
      { vatRate: '22', vatNature: null, taxableAmount: '1084.99', vatAmount: '238.70' },
      { vatRate: '10', vatNature: null, taxableAmount: '720.00', vatAmount: '72.00' },
      { vatRate: '0', vatNature: 'N2.2', taxableAmount: '200.00', vatAmount: '0.00' },
      { vatRate: '0', vatNature: 'N4', taxableAmount: '300.00', vatAmount: '0.00' },
    ]);
    expect(result.vat?.vatAmount).toBe('310.70');
    expect(result.vat?.grossAmount).toBe('2615.69');
  });

  it('half-up esatto sul mezzo centesimo dell’IVA', () => {
    // 0,25 × 22% = 0,055 ⇒ 0,06; 0,25 × 10% = 0,025 ⇒ 0,03; 0,10 × 5% = 0,005 ⇒ 0,01; 0,12 × 4% = 0,0048 ⇒ 0,00.
    expect(computeProposalAmounts([{ quantity: '1', unitAmount: '0.25', vatRate: '22' }]).vat?.vatAmount).toBe('0.06');
    expect(computeProposalAmounts([{ quantity: '1', unitAmount: '0.25', vatRate: '10' }]).vat?.vatAmount).toBe('0.03');
    expect(computeProposalAmounts([{ quantity: '1', unitAmount: '0.10', vatRate: '5' }]).vat?.vatAmount).toBe('0.01');
    expect(computeProposalAmounts([{ quantity: '1', unitAmount: '0.12', vatRate: '4' }]).vat?.vatAmount).toBe('0.00');
  });

  it('una riga senza aliquota ⇒ IVA non indicata (null); senza sconto l’imponibile è l’importo di riga', () => {
    const result = computeProposalAmounts([
      { quantity: '1', unitAmount: '10', vatRate: '22' },
      { quantity: '1', unitAmount: '5' },
    ]);
    expect(result.vat).toBeNull();
    expect(result.netLines).toEqual(['10.00', '5.00']);
    expect(result.total).toBe('15.00');
  });

  it('errori con l’indice e il campo della riga', () => {
    const at = (items: Parameters<typeof computeProposalAmounts>[0]) => {
      try {
        computeProposalAmounts(items);
      } catch (error) {
        return error instanceof ProposalRuleError ? [error.code, error.index, error.field] : error;
      }
      return null;
    };
    expect(at([{ quantity: '1', unitAmount: '1', vatRate: '22' }, { quantity: '1', unitAmount: '1', discountPercent: '120', vatRate: '22' }])).toEqual(['DISCOUNT_INVALID', 1, 'discountPercent']);
    expect(at([{ quantity: '1', unitAmount: '1', vatRate: '21' }])).toEqual(['VAT_RATE_INVALID', 0, 'vatRate']);
    expect(at([{ quantity: '1', unitAmount: '1', vatRate: '0' }])).toEqual(['VAT_NATURE_REQUIRED', 0, 'vatNature']);
    expect(at([{ quantity: '1', unitAmount: '1', vatNature: 'N4' }])).toEqual(['VAT_NATURE_NOT_ALLOWED', 0, 'vatNature']);
    expect(at([{ quantity: '0', unitAmount: '1', vatRate: '22' }])).toEqual(['QUANTITY_INVALID', 0, 'quantity']);
    expect(at([{ quantity: '1', unitAmount: 'x', vatRate: '22' }])).toEqual(['AMOUNT_INVALID', 0, 'unitAmount']);
  });

  it('computeProposalVat dagli imponibili salvati: vuoto o riga senza aliquota ⇒ null', () => {
    expect(computeProposalVat([])).toBeNull();
    expect(computeProposalVat([{ netAmount: '10.00', vatRate: null, vatNature: null }])).toBeNull();
    expect(computeProposalVat([{ netAmount: '10.00', vatRate: '22.00', vatNature: null }])?.grossAmount).toBe('12.20');
    expect(vatAmountCents(1000n, 2200n)).toBe(220n);
  });
});
