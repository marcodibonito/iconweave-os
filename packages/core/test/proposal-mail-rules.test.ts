import { describe, expect, it } from 'vitest';
import {
  composeProposalEmail,
  formatProposalAmountIt,
  formatQuantityIt,
  type ProposalMailInput,
  proposalContentHash,
  isShortClosing,
  placeProposalBlock,
  PROPOSAL_ITEMS_PLACEHOLDER,
  proposalItemLine,
  proposalOfferBlock,
  proposalValidityExpired,
  unitWordIt,
  payloadHash,
} from '../src/index.js';

// Email dell'offerta (puntata 37): testo composto dal codice dalla versione, deterministico, importi esatti in italiano.

const base = (over: Partial<ProposalMailInput> = {}): ProposalMailInput => ({
  opportunityTitle: 'Sito vetrina',
  version: 2,
  subject: 'Offerta per il sito',
  body: 'Gentile cliente,\nle inviamo la nostra offerta.\n\nIl team commerciale',
  currency: 'EUR',
  amount: '2150.50',
  vatAmount: '473.11',
  grossAmount: '2623.61',
  validUntil: '2026-12-31',
  items: [
    { position: 2, code: null, description: 'Supporto', quantity: '1.50', unit: 'ora', unitAmount: '100.33', lineAmount: '150.50', discountPercent: '0.00', lineNetAmount: '150.50', vatRate: '22.00', vatNature: null },
    { position: 1, code: 'SITO-BASE', description: 'Sito vetrina', quantity: '1', unit: 'forfait', unitAmount: '2000', lineAmount: '2000.00', discountPercent: '0', lineNetAmount: '2000.00', vatRate: '22', vatNature: null },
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
    expect(proposalItemLine(base().items[1]!, 0, 'EUR')).toBe('1. SITO-BASE · Sito vetrina: 1 forfait × 2.000,00 EUR = 2.000,00 EUR, IVA 22%');
    expect(proposalItemLine(base().items[0]!, 1, 'EUR')).toBe('2. Supporto: 1,5 ore × 100,33 EUR = 150,50 EUR, IVA 22%');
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
        'Offerta n. 2 — Sito vetrina',
        '',
        '1. SITO-BASE · Sito vetrina: 1 forfait × 2.000,00 EUR = 2.000,00 EUR, IVA 22%',
        '2. Supporto: 1,5 ore × 100,33 EUR = 150,50 EUR, IVA 22%',
        '',
        'Imponibile: 2.150,50 EUR',
        'IVA 22% su 2.150,50 EUR: 473,11 EUR',
        'Totale: 2.623,61 EUR',
        'Importi in EUR.',
        'Offerta valida fino al 31/12/2026.',
        '',
        'Il team commerciale',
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

describe('placeProposalBlock: dove va il blocco dell’offerta', () => {
  const BLOCK = 'BLOCCO\n\nRIGA';

  it('segnaposto su una riga sua (spazi ammessi) ⇒ il blocco al suo posto, una riga vuota prima e dopo', () => {
    const result = placeProposalBlock('Gentile cliente,\necco la proposta.\n  {{voci}}  \nCordiali saluti,\nIl team commerciale', BLOCK);
    expect(result).toEqual({
      ok: true,
      placement: 'placeholder',
      text: 'Gentile cliente,\necco la proposta.\n\nBLOCCO\n\nRIGA\n\nCordiali saluti,\nIl team commerciale',
    });
  });

  it('segnaposto con righe vuote in eccesso intorno ⇒ mai due righe vuote di fila', () => {
    const result = placeProposalBlock('Testo.\n\n\n\n{{voci}}\n\n\nSaluti', BLOCK);
    expect(result.ok && result.text).toBe('Testo.\n\nBLOCCO\n\nRIGA\n\nSaluti');
  });

  it('segnaposto in testa o in coda ⇒ nessuna riga vuota in testa o in coda', () => {
    expect(placeProposalBlock('{{voci}}\n\nSaluti', BLOCK)).toMatchObject({ ok: true, text: 'BLOCCO\n\nRIGA\n\nSaluti' });
    expect(placeProposalBlock('Testo lungo che non chiude.\n{{voci}}', BLOCK)).toMatchObject({ ok: true, text: 'Testo lungo che non chiude.\n\nBLOCCO\n\nRIGA' });
  });

  it('segnaposto vince sulla chiusura breve', () => {
    const result = placeProposalBlock('Gentile cliente,\n{{voci}}\nAltro paragrafo.\n\nIl team commerciale', BLOCK);
    expect(result.ok && result.placement).toBe('placeholder');
    expect(result.ok && result.text).toBe('Gentile cliente,\n\nBLOCCO\n\nRIGA\n\nAltro paragrafo.\n\nIl team commerciale');
  });

  it('segnaposto doppio, anche in grafie diverse ⇒ errore', () => {
    const twice = placeProposalBlock('{{voci}}\nTesto\n{{voci}}', BLOCK);
    expect(!twice.ok && twice.code).toBe('ITEMS_PLACEHOLDER_REPEATED');
    expect(!twice.ok && twice.message).toContain('2 volte');
    const variants = placeProposalBlock('{{voci}}\nTesto {{ Voci }}', BLOCK);
    expect(!variants.ok && variants.code).toBe('ITEMS_PLACEHOLDER_REPEATED');
  });

  it('segnaposto non da solo sulla riga, o scritto diverso ⇒ errore', () => {
    const inline = placeProposalBlock('Ecco le voci: {{voci}}\n\nSaluti', BLOCK);
    expect(!inline.ok && inline.code).toBe('ITEMS_PLACEHOLDER_NOT_ALONE');
    const spaced = placeProposalBlock('Testo\n{{ voci }}\n\nSaluti', BLOCK);
    expect(!spaced.ok && spaced.code).toBe('ITEMS_PLACEHOLDER_NOT_ALONE');
  });

  it('senza segnaposto, ultimo paragrafo breve ⇒ il blocco prima della chiusura', () => {
    const result = placeProposalBlock('Gentile cliente,\nle proponiamo il sito.\n\nCordiali saluti,\nIl team commerciale', BLOCK);
    expect(result).toEqual({
      ok: true,
      placement: 'before_closing',
      text: 'Gentile cliente,\nle proponiamo il sito.\n\nBLOCCO\n\nRIGA\n\nCordiali saluti,\nIl team commerciale',
    });
  });

  it('senza segnaposto, righe vuote in eccesso fra i paragrafi ⇒ una sola intorno al blocco', () => {
    const result = placeProposalBlock('Primo paragrafo.\n\n\nSecondo.\n\n\n\nSaluti', BLOCK);
    expect(result.ok && result.text).toBe('Primo paragrafo.\n\n\nSecondo.\n\nBLOCCO\n\nRIGA\n\nSaluti');
  });

  it('ultimo paragrafo lungo (oltre 3 righe o 120 caratteri) ⇒ il blocco in fondo', () => {
    const fourLines = placeProposalBlock('Testo.\n\nuno\ndue\ntre\nquattro', BLOCK);
    expect(fourLines).toEqual({ ok: true, placement: 'end', text: 'Testo.\n\nuno\ndue\ntre\nquattro\n\nBLOCCO\n\nRIGA' });
    const long = placeProposalBlock(`Testo.\n\n${'a'.repeat(121)}`, BLOCK);
    expect(long.ok && long.placement).toBe('end');
    const edge = placeProposalBlock(`Testo.\n\n${'a'.repeat(60)}\n${'b'.repeat(60)}`, BLOCK);
    expect(edge.ok && edge.placement).toBe('before_closing');
  });

  it('testo di un solo paragrafo ⇒ il blocco in fondo, anche se breve', () => {
    expect(placeProposalBlock('Gentile cliente,\necco la proposta.\nIl team commerciale', BLOCK)).toEqual({
      ok: true,
      placement: 'end',
      text: 'Gentile cliente,\necco la proposta.\nIl team commerciale\n\nBLOCCO\n\nRIGA',
    });
  });

  it('chiusura breve: soglie dichiarate', () => {
    expect(isShortClosing(['Cordiali saluti,', 'Il team commerciale'])).toBe(true);
    expect(isShortClosing(['a', 'b', 'c'])).toBe(true);
    expect(isShortClosing(['a', 'b', 'c', 'd'])).toBe(false);
    expect(isShortClosing(['x'.repeat(120)])).toBe(true);
    expect(isShortClosing(['x'.repeat(121)])).toBe(false);
    expect(PROPOSAL_ITEMS_PLACEHOLDER).toBe('{{voci}}');
  });
});

describe('composeProposalEmail con il segnaposto', () => {
  it('il blocco va al posto del segnaposto e l’impronta resta quella della versione', () => {
    const input = base({ body: 'Gentile cliente,\nle inviamo la nostra offerta.\n{{voci}}\nResto a disposizione per ogni chiarimento e per una chiamata.\nCordiali saluti\nIl team commerciale\nIdeaware' });
    const result = composeProposalEmail(input, '2026-11-19');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.body).toBe(
      `Gentile cliente,\nle inviamo la nostra offerta.\n\n${proposalOfferBlock(input)}\n\nResto a disposizione per ogni chiarimento e per una chiamata.\nCordiali saluti\nIl team commerciale\nIdeaware`,
    );
    expect(result.body.includes('{{voci}}')).toBe(false);
    expect(result.contentHash).toBe(proposalContentHash(input));
    expect(composeProposalEmail(input, '2026-11-19')).toEqual(result);
  });

  it('segnaposto doppio o non da solo ⇒ blocco sul testo, insieme agli altri', () => {
    const twice = composeProposalEmail(base({ body: 'Testo\n{{voci}}\n{{voci}}' }));
    expect(!twice.ok && twice.blockers.map((b) => [b.code, b.field])).toEqual([['ITEMS_PLACEHOLDER_REPEATED', 'body']]);
    const inline = composeProposalEmail(base({ subject: null, body: 'Le voci: {{voci}}' }));
    expect(!inline.ok && inline.blockers.map((b) => [b.code, b.field])).toEqual([
      ['SUBJECT_MISSING', 'subject'],
      ['ITEMS_PLACEHOLDER_NOT_ALONE', 'body'],
    ]);
  });

  it('il solo segnaposto non è un testo', () => {
    const result = composeProposalEmail(base({ body: '\n {{voci}} \n' }));
    expect(!result.ok && result.blockers.map((b) => b.code)).toEqual(['BODY_MISSING']);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Sconto e IVA (migrazione 0035, puntata 41)
// ---------------------------------------------------------------------------------------------------------------

const mixed = (over: Partial<ProposalMailInput> = {}): ProposalMailInput =>
  base({
    // 1000 al 22%, sconto 10% su 800 ⇒ 720 al 10%, 500 senza IVA (N2.2): imponibile 2220, IVA 220 + 72 = 292.
    amount: '2220.00',
    vatAmount: '292.00',
    grossAmount: '2512.00',
    items: [
      { position: 1, code: 'SITO', description: 'Sito', quantity: '1', unit: 'forfait', unitAmount: '1000', lineAmount: '1000.00', discountPercent: '0', lineNetAmount: '1000.00', vatRate: '22', vatNature: null },
      { position: 2, code: null, description: 'Libri', quantity: '2', unit: 'pezzo', unitAmount: '400', lineAmount: '800.00', discountPercent: '10.00', lineNetAmount: '720.00', vatRate: '10', vatNature: null },
      { position: 3, code: null, description: 'Servizio estero', quantity: '1', unit: 'forfait', unitAmount: '500', lineAmount: '500.00', discountPercent: '0', lineNetAmount: '500.00', vatRate: '0', vatNature: 'N2.2' },
    ],
    ...over,
  });

describe('email con sconto e IVA', () => {
  it('lo sconto si scrive solo se diverso da zero, poi imponibile, IVA per aliquota e totale', () => {
    const result = composeProposalEmail(mixed(), '2026-11-19');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.body).toContain('1. SITO · Sito: 1 forfait × 1.000,00 EUR = 1.000,00 EUR, IVA 22%');
    expect(result.body).toContain('2. Libri: 2 pezzi × 400,00 EUR = 800,00 EUR, sconto 10% = 720,00 EUR, IVA 10%');
    expect(result.body).toContain('3. Servizio estero: 1 forfait × 500,00 EUR = 500,00 EUR, senza IVA, natura N2.2');
    expect(result.body).toContain(
      ['Imponibile: 2.220,00 EUR', 'IVA 22% su 1.000,00 EUR: 220,00 EUR', 'IVA 10% su 720,00 EUR: 72,00 EUR', 'Operazione senza IVA, natura N2.2, su 500,00 EUR', 'Totale: 2.512,00 EUR'].join('\n'),
    );
    expect(composeProposalEmail(mixed(), '2026-11-19')).toEqual(result);
  });

  it('riga senza aliquota ⇒ VAT_MISSING sul campo della riga', () => {
    const items = base().items.map((item) => (item.position === 2 ? { ...item, vatRate: null } : item));
    const result = composeProposalEmail(base({ items, vatAmount: null, grossAmount: null }));
    expect(!result.ok && result.blockers.map((b) => [b.code, b.field])).toEqual([['VAT_MISSING', 'items.1.vatRate']]);
  });

  it('IVA salvata diversa dal riepilogo ⇒ AMOUNT_MISMATCH su vatAmount', () => {
    const result = composeProposalEmail(mixed({ vatAmount: '292.01', grossAmount: '2512.01' }));
    expect(!result.ok && result.blockers.map((b) => [b.code, b.field])).toEqual([['AMOUNT_MISMATCH', 'vatAmount']]);
  });

  it('l’impronta comprende sconto, aliquota, natura e IVA', () => {
    const h = proposalContentHash(mixed());
    const swap = (patch: Partial<ProposalMailInput['items'][number]>, position = 3) =>
      mixed({ items: mixed().items.map((item) => (item.position === position ? { ...item, ...patch } : item)) });
    expect(proposalContentHash(swap({ vatNature: 'N2.1' }))).not.toBe(h);
    expect(proposalContentHash(swap({ discountPercent: '10.00', lineNetAmount: '720.00' }, 2))).toBe(h);
    expect(proposalContentHash(swap({ discountPercent: '15', lineNetAmount: '680.00' }, 2))).not.toBe(h);
    expect(proposalContentHash(mixed({ vatAmount: '292.01' }))).not.toBe(h);
  });

  it('una versione senza sconti né IVA (prima della 0035) ha l’impronta di prima', () => {
    const legacy = base({
      vatAmount: null,
      grossAmount: null,
      items: base().items.map((item) => ({ ...item, vatRate: null, discountPercent: '0.00' })),
    });
    // Valore calcolato con la forma della puntata 37 (senza i campi nuovi): le email già preparate restano valide.
    const { vatAmount: _v, grossAmount: _g, ...rest } = legacy;
    const oldForm = {
      subject: rest.subject,
      body: rest.body,
      currency: rest.currency,
      amount: '2150.50',
      validUntil: rest.validUntil,
      items: [...rest.items]
        .sort((a, b) => a.position - b.position)
        .map((item) => ({
          position: item.position,
          code: item.code,
          description: item.description,
          quantity: item.position === 1 ? '1.00' : '1.50',
          unit: item.unit,
          unitAmount: item.position === 1 ? '2000.00' : '100.33',
          lineAmount: item.lineAmount,
        })),
    };
    expect(proposalContentHash(legacy)).toBe(payloadHash(oldForm));
  });
});
