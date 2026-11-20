import { createHash } from 'node:crypto';
import type { ProposalMailInput } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import { renderProposalPdf } from '../../src/documents/proposal-pdf.js';
import { extractPdfText } from '../../src/pdf/extract.js';

// PDF dell'offerta (puntata 40): deterministico (stessi byte a parità d'ingresso, impronta diversa con un ingresso
// diverso), contenuto letto dal PDF con PDF.js (numero, voci, totale, validità, niente segnaposto), più pagine con il
// numero di pagina, blocchi per i caratteri non scrivibili (mai sostituiti) e per la dimensione, nome del file.

const content: ProposalMailInput = {
  opportunityTitle: 'Sito vetrina Rossi & C.',
  version: 3,
  subject: 'Offerta per il nuovo sito',
  body: 'Gentile cliente,\nle inviamo la nostra proposta per il sito.\n\n{{voci}}\n\nCordiali saluti,\nIl team commerciale',
  currency: 'EUR',
  amount: '2150.50',
  vatAmount: '473.11',
  grossAmount: '2623.61',
  validUntil: '2026-12-31',
  items: [
    {
      position: 2,
      code: null,
      description: 'Manutenzione annuale',
      quantity: '1',
      unit: 'anno',
      unitAmount: '250.50',
      lineAmount: '250.50',
      discountPercent: '0',
      lineNetAmount: '250.50',
      vatRate: '22',
      vatNature: null,
    },
    {
      position: 1,
      code: 'SITO-BASE',
      description: 'Sito vetrina con cinque pagine',
      quantity: '2',
      unit: 'giorno',
      unitAmount: '950',
      lineAmount: '1900',
      discountPercent: '0',
      lineNetAmount: '1900',
      vatRate: '22',
      vatNature: null,
    },
  ],
};
const input = { organizationName: 'Ideaware Srls', clientName: 'Rossi Costruzioni S.p.A.', content, createdAt: '2026-11-20T09:15:00.000Z' };
const LIMITS = { maxBytes: 3 * 1024 * 1024, maxPages: 50, timeoutMs: 20_000 };

async function textOf(bytes: Uint8Array): Promise<{ pages: number; text: string }> {
  const result = await extractPdfText(bytes, LIMITS);
  if (result.status !== 'ok') throw new Error(`PDF non letto: ${result.status}`);
  return { pages: result.pages, text: result.text.replace(/\s+/g, ' ') };
}

describe('renderProposalPdf', () => {
  it('deterministico: due generazioni dello stesso ingresso danno byte identici', async () => {
    const a = await renderProposalPdf(input);
    const b = await renderProposalPdf(structuredClone(input));
    if (!a.ok || !b.ok) throw new Error('PDF atteso');
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
    expect(a.sha256).toBe(b.sha256);
    expect(a.sha256).toBe(createHash('sha256').update(a.bytes).digest('hex'));
    expect(a.sizeBytes).toBe(a.bytes.length);
    expect(a.contentType).toBe('application/pdf');
    expect(Buffer.from(a.bytes.subarray(0, 5)).toString('latin1')).toBe('%PDF-');
  });

  it('un ingresso diverso dà un’impronta diversa (testo, voce, data della versione, cliente)', async () => {
    const base = await renderProposalPdf(input);
    const variants = await Promise.all([
      renderProposalPdf({ ...input, content: { ...content, body: `${content.body}.` } }),
      renderProposalPdf({ ...input, content: { ...content, items: [{ ...content.items[0]!, quantity: '2', lineAmount: '501', lineNetAmount: '501' }, content.items[1]!], amount: '2401', vatAmount: '528.22', grossAmount: '2929.22' } }),
      renderProposalPdf({ ...input, createdAt: '2026-11-21T09:15:00.000Z' }),
      renderProposalPdf({ ...input, clientName: 'Bianchi Srl' }),
    ]);
    if (!base.ok) throw new Error('PDF atteso');
    const hashes = new Set([base.sha256, ...variants.map((v) => (v.ok ? v.sha256 : 'errore'))]);
    expect(hashes.size).toBe(5);
  });

  it('non usa l’orologio: le date dei metadati sono quelle della versione', async () => {
    const result = await renderProposalPdf(input);
    if (!result.ok) throw new Error('PDF atteso');
    const raw = Buffer.from(result.bytes).toString('latin1');
    expect(raw).not.toContain('pdf-lib');
    // Le stringhe dei metadati sono compresse negli stream d'oggetti: si controlla sul documento ricaricato.
    const { PDFDocument } = await import('pdf-lib');
    const doc = await PDFDocument.load(result.bytes, { updateMetadata: false });
    expect(doc.getCreationDate()?.toISOString()).toBe('2026-11-20T09:15:00.000Z');
    expect(doc.getModificationDate()?.toISOString()).toBe('2026-11-20T09:15:00.000Z');
    expect(doc.getProducer()).toBe('Iconweave OS');
    expect(doc.getTitle()).toBe('Offerta n. 3 — Sito vetrina Rossi & C.');
  });

  it('contenuto: azienda, cliente, numero e titolo, data, testo senza segnaposto, voci, totale, validità', async () => {
    const result = await renderProposalPdf(input);
    if (!result.ok) throw new Error('PDF atteso');
    const { pages, text } = await textOf(result.bytes);
    expect(pages).toBe(1);
    for (const expected of [
      'Ideaware Srls',
      'Cliente: Rossi Costruzioni S.p.A.',
      'Offerta n. 3 — Sito vetrina Rossi & C.',
      'Data: 20/11/2026',
      'Oggetto: Offerta per il nuovo sito',
      'le inviamo la nostra proposta per il sito.',
      'Il team commerciale',
      'SITO-BASE · Sito vetrina con cinque pagine',
      '950,00 EUR',
      '1.900,00 EUR',
      'Manutenzione annuale',
      '250,50 EUR',
      'giorni',
      'anno',
      'Imponibile',
      '2.150,50 EUR',
      'IVA 22% su 2.150,50 EUR',
      '473,11 EUR',
      'Totale',
      '2.623,61 EUR',
      'Importi in EUR.',
      'Offerta valida fino al 31/12/2026.',
      'Pagina 1 di 1',
    ]) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain('{{voci}}');
    // Voci in ordine di posizione.
    expect(text.indexOf('SITO-BASE')).toBeLessThan(text.indexOf('Manutenzione annuale'));
  });

  it('voci al posto di {{voci}}: testo prima, tabella, totale e validità, poi i saluti', async () => {
    const result = await renderProposalPdf({
      ...input,
      content: { ...content, body: 'Gentile cliente,\n\ncome concordato le inviamo la proposta.\n\n{{voci}}\n\nCordiali saluti,\nIl team commerciale' },
    });
    if (!result.ok) throw new Error('PDF atteso');
    const { text } = await textOf(result.bytes);
    const at = (part: string) => {
      const index = text.indexOf(part);
      expect(index, part).toBeGreaterThanOrEqual(0);
      return index;
    };
    expect(at('come concordato')).toBeLessThan(at('SITO-BASE'));
    expect(at('SITO-BASE')).toBeLessThan(at('Totale'));
    expect(at('Totale')).toBeLessThan(at('Importi in EUR.'));
    expect(at('Importi in EUR.')).toBeLessThan(at('Offerta valida fino al 31/12/2026.'));
    expect(at('Offerta valida fino al 31/12/2026.')).toBeLessThan(at('Cordiali saluti'));
    expect(at('Cordiali saluti')).toBeLessThan(at('Il team commerciale'));
    expect(text).not.toContain('{{voci}}');
  });

  it('senza segnaposto: tabella prima della chiusura breve, come nell’email; testo senza chiusura ⇒ tabella in fondo', async () => {
    const closing = await renderProposalPdf({
      ...input,
      content: { ...content, body: 'Gentile cliente,\nle inviamo la proposta.\n\nCordiali saluti,\nIl team commerciale' },
    });
    if (!closing.ok) throw new Error('PDF atteso');
    const a = (await textOf(closing.bytes)).text;
    expect(a.indexOf('le inviamo la proposta.')).toBeLessThan(a.indexOf('Totale'));
    expect(a.indexOf('Offerta valida fino al')).toBeLessThan(a.indexOf('Cordiali saluti'));

    const longEnd = 'Questa ultima parte è lunga e non è una chiusura breve: spiega con calma tutto quello che serve sapere prima di leggere le voci.';
    const end = await renderProposalPdf({ ...input, content: { ...content, body: `Gentile cliente,\n\n${longEnd}` } });
    if (!end.ok) throw new Error('PDF atteso');
    const b = (await textOf(end.bytes)).text;
    expect(b.indexOf('prima di leggere le voci.')).toBeLessThan(b.indexOf('SITO-BASE'));
  });

  it('segnaposto ripetuto ⇒ lo stesso blocco dell’email, nessun PDF', async () => {
    const result = await renderProposalPdf({ ...input, content: { ...content, body: 'A\n{{voci}}\n{{voci}}' } });
    expect(result).toMatchObject({ ok: false, blockers: [{ code: 'ITEMS_PLACEHOLDER_REPEATED', field: 'body' }] });
  });

  it('testo lungo e molte voci: a capo automatico e più pagine, ognuna col suo numero', async () => {
    const long = Array.from({ length: 160 }, (_, i) => `Riga ${i + 1} del testo dell'offerta con qualche parola in più per andare a capo da sola quando serve.`).join('\n');
    const items = Array.from({ length: 15 }, (_, i) => ({
      position: i + 1,
      code: null,
      description: `Voce ${i + 1} con una descrizione molto lunga che non sta in una sola riga della colonna della tabella delle voci`,
      quantity: '1',
      unit: 'pezzo' as const,
      unitAmount: '10',
      lineAmount: '10',
      discountPercent: '0',
      lineNetAmount: '10',
      vatRate: '22',
      vatNature: null,
    }));
    const result = await renderProposalPdf({ ...input, content: { ...content, body: long, items, amount: '150', vatAmount: '33', grossAmount: '183' } });
    if (!result.ok) throw new Error('PDF atteso');
    const { pages, text } = await textOf(result.bytes);
    expect(pages).toBeGreaterThan(2);
    expect(text).toContain(`Pagina 1 di ${pages}`);
    expect(text).toContain(`Pagina ${pages} di ${pages}`);
    expect(text).toContain('Riga 160 del testo');
    expect(text).toContain('Voce 15 con una descrizione');
    expect(text).toContain('150,00 EUR');
  });

  it('carattere non scrivibile in WinAnsi ⇒ blocco col campo e U+XXXX, mai sostituito', async () => {
    const result = await renderProposalPdf({
      ...input,
      content: {
        ...content,
        subject: 'Offerta ✓',
        body: 'Gentile cliente 😀\n{{voci}}',
        items: [{ ...content.items[1]!, description: 'Sito ★' }, content.items[0]!],
      },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => [b.code, b.field])).toEqual([
      ['PDF_UNSUPPORTED_CHARACTER', 'subject'],
      ['PDF_UNSUPPORTED_CHARACTER', 'body'],
      ['PDF_UNSUPPORTED_CHARACTER', 'items.0.description'],
    ]);
    expect(result.blockers[0]?.message).toContain('U+2713');
    expect(result.blockers[1]?.message).toContain('U+1F600');
    expect(result.blockers[2]?.message).toContain('U+2605');
    expect(result.blockers[2]?.message).toContain('voce 1');
  });

  it('accenti, euro, lineetta e apostrofo tipografico si scrivono; anche nel nome del cliente', async () => {
    const result = await renderProposalPdf({ ...input, clientName: 'Società Café — l’ottima € ×' });
    expect(result.ok).toBe(true);
    const bad = await renderProposalPdf({ ...input, clientName: 'Ωmega' });
    expect(bad.ok ? [] : bad.blockers.map((b) => b.field)).toEqual(['clientName']);
  });

  it('oltre il tetto della dimensione ⇒ PDF_TOO_LARGE', async () => {
    const result = await renderProposalPdf(input, { maxBytes: 500 });
    expect(result).toMatchObject({ ok: false, blockers: [{ code: 'PDF_TOO_LARGE', field: 'attachment' }] });
  });

  it('IVA e sconti (migrazione 0035): colonna «Sconto» solo se c’è, IVA per riga, riepilogo per aliquota, totale', async () => {
    const plain = await renderProposalPdf(input);
    if (!plain.ok) throw new Error('PDF atteso');
    const plainText = (await textOf(plain.bytes)).text;
    expect(plainText).not.toContain('Sconto');
    expect(plainText).toContain('22%');

    const mixed: ProposalMailInput = {
      ...content,
      amount: '1220',
      vatAmount: '188.40',
      grossAmount: '1408.40',
      items: [
        { ...content.items[1]!, quantity: '1', unitAmount: '800', lineAmount: '800', discountPercent: '10', lineNetAmount: '720' },
        { ...content.items[0]!, quantity: '1', unitAmount: '300', lineAmount: '300', lineNetAmount: '300', vatRate: '10' },
        { ...content.items[0]!, position: 3, description: 'Corso di formazione', unitAmount: '200', lineAmount: '200', lineNetAmount: '200', vatRate: '0', vatNature: 'N4' },
      ],
    };
    const result = await renderProposalPdf({ ...input, content: mixed });
    if (!result.ok) throw new Error('PDF atteso');
    const { text } = await textOf(result.bytes);
    for (const expected of [
      'Sconto',
      '10%',
      '720,00 EUR',
      '0% N4',
      'Imponibile',
      '1.220,00 EUR',
      'IVA 22% su 720,00 EUR',
      '158,40 EUR',
      'IVA 10% su 300,00 EUR',
      '30,00 EUR',
      'Operazione senza IVA, natura N4,',
      'su 200,00 EUR',
      'Totale',
      '1.408,40 EUR',
    ]) {
      expect(text).toContain(expected);
    }
    expect(text.indexOf('IVA 22% su')).toBeLessThan(text.indexOf('IVA 10% su'));
    expect(text.indexOf('IVA 10% su')).toBeLessThan(text.indexOf('Operazione senza IVA'));
    expect(text.indexOf('Operazione senza IVA')).toBeLessThan(text.indexOf('Totale'));
  });

  it('una voce senza aliquota (versione precedente) ⇒ VAT_MISSING sul campo della voce, nessun PDF', async () => {
    const result = await renderProposalPdf({
      ...input,
      content: { ...content, vatAmount: null, grossAmount: null, items: [content.items[0]!, { ...content.items[1]!, vatRate: null }] },
    });
    expect(result).toMatchObject({ ok: false, blockers: [{ code: 'VAT_MISSING', field: 'items.0.vatRate' }] });
  });

  it('nome del file dalla versione e dal titolo, ASCII e senza spazi', async () => {
    const result = await renderProposalPdf(input);
    expect(result.ok && result.filename).toBe('offerta-3-sito-vetrina-rossi-c.pdf');
  });
});
