import { describe, expect, it } from 'vitest';
import {
  asciiSlug,
  checkOutboundAttachments,
  codePointLabel,
  firstUnsupportedCharacter,
  PROPOSAL_PDF_FILENAME_MAX,
  PROPOSAL_PDF_FILENAME_PATTERN,
  PROPOSAL_PDF_MAX_BYTES,
  placeProposalBlock,
  proposalPdfBodyParts,
  splitProposalBody,
  proposalPdfFilename,
} from '../src/index.js';

// Regole pure del PDF dell'offerta (puntata 40): nome del file, testo senza segnaposto, caratteri non scrivibili,
// regole dell'allegato di un'email in uscita.

const ref = { filename: 'offerta-1-sito.pdf', contentType: 'application/pdf', sizeBytes: 1234, sha256: 'a'.repeat(64) };

describe('nome del file', () => {
  it('offerta-<versione>-<titolo>.pdf, ASCII, senza accenti né spazi', () => {
    expect(proposalPdfFilename(3, 'Sito vetrina — Società Rossi & C.')).toBe('offerta-3-sito-vetrina-societa-rossi-c.pdf');
    expect(asciiSlug('  Più   città!! ')).toBe('piu-citta');
  });

  it('titolo senza lettere ⇒ solo la versione', () => {
    expect(proposalPdfFilename(7, '★★★')).toBe('offerta-7.pdf');
  });

  it('al più 80 caratteri, tagliato a una parola intera; sempre nella forma ammessa', () => {
    const name = proposalPdfFilename(12, 'Progettazione e sviluppo della piattaforma gestionale per la logistica integrata del gruppo');
    expect(name.length).toBeLessThanOrEqual(PROPOSAL_PDF_FILENAME_MAX);
    expect(name).toMatch(PROPOSAL_PDF_FILENAME_PATTERN);
    expect(name.endsWith('-.pdf')).toBe(false);
    const oneWord = proposalPdfFilename(1, 'a'.repeat(200));
    expect(oneWord.length).toBeLessThanOrEqual(PROPOSAL_PDF_FILENAME_MAX);
    expect(oneWord).toMatch(PROPOSAL_PDF_FILENAME_PATTERN);
  });

  it('versione non valida ⇒ errore', () => {
    expect(() => proposalPdfFilename(0, 'x')).toThrow(RangeError);
  });
});

describe('testo per il PDF: la tabella dove l’email mette il blocco', () => {
  it('con {{voci}}: testo prima e dopo il segnaposto', () => {
    expect(proposalPdfBodyParts('Gentile cliente,\n\ncome concordato.\n\n{{voci}}\n\nCordiali saluti,\nIl team commerciale')).toEqual({
      ok: true,
      before: 'Gentile cliente,\n\ncome concordato.',
      after: 'Cordiali saluti,\nIl team commerciale',
      placement: 'placeholder',
    });
    expect(proposalPdfBodyParts('  {{voci}}  \nTesto')).toMatchObject({ ok: true, before: '', after: 'Testo' });
  });

  it('senza segnaposto: prima della chiusura breve, altrimenti in fondo; righe vuote doppie tolte', () => {
    expect(proposalPdfBodyParts('Gentile cliente,\n\n\nla proposta.\n\nCordiali saluti')).toEqual({
      ok: true,
      before: 'Gentile cliente,\n\nla proposta.',
      after: 'Cordiali saluti',
      placement: 'before_closing',
    });
    expect(proposalPdfBodyParts('Un solo paragrafo lungo.')).toEqual({ ok: true, before: 'Un solo paragrafo lungo.', after: '', placement: 'end' });
  });

  it('segnaposto ripetuto o non da solo ⇒ lo stesso errore dell’email', () => {
    expect(proposalPdfBodyParts('{{voci}}\n{{ VOCI }}')).toMatchObject({ ok: false, code: 'ITEMS_PLACEHOLDER_REPEATED' });
    expect(proposalPdfBodyParts('Ecco {{voci}} qui')).toMatchObject({ ok: false, code: 'ITEMS_PLACEHOLDER_NOT_ALONE' });
  });

  it('stessa divisione dell’email: placeProposalBlock = prima + blocco + dopo', () => {
    for (const body of ['A\n\n{{voci}}\n\nB', 'A\n\nSaluti', 'Solo testo', '{{voci}}\nFine', 'A\nB\n\n' + 'x'.repeat(200)]) {
      const split = splitProposalBody(body);
      const placed = placeProposalBlock(body, 'BLOCCO');
      if (!split.ok || !placed.ok) throw new Error('atteso ok');
      expect(placed.text).toBe([split.before, 'BLOCCO', split.after].filter((p) => p !== '').join('\n\n'));
      expect(placed.placement).toBe(split.placement);
    }
  });
});

describe('caratteri non scrivibili', () => {
  const supported = new Set([...'abc €'].map((c) => c.codePointAt(0) as number));
  it('primo carattere fuori dall’insieme, con il punto di codice; a capo e tabulazione non contano', () => {
    expect(firstUnsupportedCharacter('ab\tc\n€', supported)).toBeNull();
    expect(firstUnsupportedCharacter('abz😀', supported)).toEqual({ char: 'z', codePoint: 0x7a });
    expect(firstUnsupportedCharacter('a😀', supported)).toEqual({ char: '😀', codePoint: 0x1f600 });
    expect(codePointLabel(0x1f600)).toBe('U+1F600');
    expect(codePointLabel(0xe9)).toBe('U+00E9');
  });
});

describe('allegato di un’email in uscita', () => {
  it('senza la chiave: sempre ammesso', () => {
    expect(checkOutboundAttachments(undefined, { allowed: false })).toEqual([]);
  });
  it('solo dove ammesso (email d’offerta)', () => {
    expect(checkOutboundAttachments([ref], { allowed: false }).map((i) => i.code)).toEqual(['ATTACHMENTS_NOT_ALLOWED']);
    expect(checkOutboundAttachments([ref], { allowed: true })).toEqual([]);
  });
  it('uno solo, solo PDF, nome, dimensione e impronta controllati, nessun campo in più', () => {
    expect(checkOutboundAttachments([ref, ref], { allowed: true }).map((i) => i.code)).toEqual(['ATTACHMENTS_TOO_MANY']);
    expect(checkOutboundAttachments([], { allowed: true }).map((i) => i.code)).toEqual(['ATTACHMENT_SHAPE']);
    expect(checkOutboundAttachments([{ ...ref, contentType: 'text/html' }], { allowed: true }).map((i) => i.code)).toEqual(['ATTACHMENT_TYPE']);
    expect(checkOutboundAttachments([{ ...ref, filename: '../x.pdf' }], { allowed: true }).map((i) => i.code)).toEqual(['ATTACHMENT_FILENAME']);
    expect(checkOutboundAttachments([{ ...ref, sizeBytes: PROPOSAL_PDF_MAX_BYTES + 1 }], { allowed: true }).map((i) => i.code)).toEqual(['ATTACHMENT_SIZE']);
    expect(checkOutboundAttachments([{ ...ref, sha256: 'A'.repeat(64) }], { allowed: true }).map((i) => i.code)).toEqual(['ATTACHMENT_HASH']);
    expect(checkOutboundAttachments([{ ...ref, data: 'JVBERi0=' }], { allowed: true }).map((i) => i.code)).toEqual(['ATTACHMENT_SHAPE']);
  });
});
