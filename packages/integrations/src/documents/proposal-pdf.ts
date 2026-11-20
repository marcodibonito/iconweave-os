import { createHash } from 'node:crypto';
import {
  canonicalBody,
  firstUnsupportedCharacter,
  formatDateIt,
  formatProposalAmountIt,
  formatQuantityIt,
  oneLine,
  PROPOSAL_PDF_CONTENT_TYPE,
  PROPOSAL_PDF_MAX_BYTES,
  type ProposalMailInput,
  type ProposalPdfBlocker,
  codePointLabel,
  proposalPdfBodyParts,
  proposalPdfFilename,
  romeDate,
  unitWordIt,
} from '@iconweave/core';
import { type PDFFont, PDFDocument, type PDFPage, rgb, StandardFonts } from 'pdf-lib';

// PDF dell'offerta (puntata 40): lo genera il codice dalla versione dell'offerta, mai un modello (regola 1). Puro e
// deterministico: stesso ingresso, stessi byte. Niente orologio (date dei metadati = istante di creazione della
// versione), niente identificativi casuali, nessun carattere incorporato: Helvetica standard con la codifica WinAnsi.
// Un carattere che WinAnsi non sa scrivere è un blocco con il campo e il punto di codice, mai una sostituzione.
// Libreria: pdf-lib 1.17.1 (MIT, solo JavaScript, senza dipendenze native). Vive qui e non in `@iconweave/core`, che
// resta senza dipendenze; l'API la usa per l'anteprima e per la preparazione, il worker non rigenera mai il file.
//
// Contenuto: azienda; cliente; «Offerta n. <versione> — <titolo>», data della versione (a Roma); oggetto; testo della
// versione senza il segnaposto `{{voci}}`; tabella delle voci (descrizione, quantità, unità, importo unitario, importo
// di riga); totale e valuta; «Offerta valida fino al gg/mm/aaaa». Importi con le stesse funzioni dell'email. A capo
// automatico, più pagine con l'intestazione della tabella ripetuta, «Pagina N di M» in fondo a ogni pagina.

export interface ProposalPdfInput {
  /** Nome dell'azienda che scrive (`organizations.name`). */
  organizationName: string;
  /** Ragione sociale o nome del cliente della trattativa. */
  clientName: string;
  /** La versione dell'offerta (la stessa forma dell'email). */
  content: ProposalMailInput;
  /** Istante di creazione della versione: data mostrata e date dei metadati (mai l'orologio). */
  createdAt: Date | string;
}

export type ProposalPdfResult =
  | {
      ok: true;
      bytes: Uint8Array;
      filename: string;
      contentType: typeof PROPOSAL_PDF_CONTENT_TYPE;
      sizeBytes: number;
      sha256: string;
    }
  | { ok: false; blockers: ProposalPdfBlocker[] };

const PAGE: [number, number] = [595.28, 841.89];
const MARGIN = 50;
const TOP = PAGE[1] - MARGIN;
const BOTTOM = 64;
const WIDTH = PAGE[0] - 2 * MARGIN;
const INK = rgb(0.12, 0.12, 0.12);
const MUTED = rgb(0.4, 0.4, 0.4);
const RULE = rgb(0.75, 0.75, 0.75);
const TAB = '    ';

/** Colonne della tabella: larghezza e allineamento (somma = larghezza utile). */
const COLUMNS = [
  { key: 'description', title: 'Descrizione', width: 205, align: 'left' },
  { key: 'quantity', title: 'Quantità', width: 50, align: 'right' },
  { key: 'unit', title: 'Unità', width: 60, align: 'left' },
  { key: 'unitAmount', title: 'Importo unitario', width: 90, align: 'right' },
  { key: 'lineAmount', title: 'Importo', width: 90, align: 'right' },
] as const;
type ColumnKey = (typeof COLUMNS)[number]['key'];
const CELL_PAD = 4;

const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Spezza una riga in righe che stanno in `width`; una parola troppo lunga si spezza fra i caratteri. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  if (text === '') return [''];
  const fits = (value: string) => font.widthOfTextAtSize(value, size) <= width;
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(' ')) {
    const candidate = current === '' ? word : `${current} ${word}`;
    if (fits(candidate)) {
      current = candidate;
      continue;
    }
    if (current !== '') lines.push(current);
    current = '';
    let piece = '';
    for (const char of word) {
      if (fits(piece + char)) piece += char;
      else {
        if (piece !== '') lines.push(piece);
        piece = char;
      }
    }
    current = piece;
  }
  lines.push(current);
  return lines;
}

/** Pagine e posizione corrente; una pagina nuova quando lo spazio non basta. */
class Layout {
  page: PDFPage;
  y = TOP;
  /** Disegnata in cima a ogni pagina nuova (intestazione della tabella mentre la si scrive). */
  onNewPage: (() => void) | null = null;

  constructor(
    readonly doc: PDFDocument,
    readonly regular: PDFFont,
    readonly bold: PDFFont,
  ) {
    this.page = doc.addPage(PAGE);
  }

  ensure(height: number): void {
    if (this.y - height >= BOTTOM) return;
    this.page = this.doc.addPage(PAGE);
    this.y = TOP;
    this.onNewPage?.();
  }

  text(value: string, options: { size: number; bold?: boolean; color?: ReturnType<typeof rgb>; gap?: number; x?: number; width?: number }): void {
    const font = options.bold ? this.bold : this.regular;
    const lineHeight = options.size * 1.35;
    const x = options.x ?? MARGIN;
    for (const line of wrap(value, font, options.size, options.width ?? WIDTH)) {
      this.ensure(lineHeight);
      this.y -= lineHeight;
      if (line !== '') this.page.drawText(line, { x, y: this.y, size: options.size, font, color: options.color ?? INK });
    }
    this.y -= options.gap ?? 0;
  }

  rule(gap = 4): void {
    this.ensure(gap * 2);
    this.y -= gap;
    this.page.drawLine({ start: { x: MARGIN, y: this.y }, end: { x: MARGIN + WIDTH, y: this.y }, thickness: 0.5, color: RULE });
    this.y -= gap;
  }

  space(height: number): void {
    this.y -= height;
  }

  /** Una riga della tabella: celle già spezzate in righe; i numeri solo sulla prima. */
  row(cells: Record<ColumnKey, string[]>, options: { size: number; bold?: boolean }): void {
    const font = options.bold ? this.bold : this.regular;
    const lineHeight = options.size * 1.35;
    const count = Math.max(...COLUMNS.map((c) => cells[c.key].length));
    for (let line = 0; line < count; line++) {
      this.ensure(lineHeight + 4);
      this.y -= lineHeight;
      let x = MARGIN;
      for (const column of COLUMNS) {
        const value = cells[column.key][line] ?? '';
        if (value !== '') {
          const width = font.widthOfTextAtSize(value, options.size);
          const at = column.align === 'right' ? x + column.width - CELL_PAD - width : x + CELL_PAD;
          this.page.drawText(value, { x: at, y: this.y, size: options.size, font, color: INK });
        }
        x += column.width;
      }
    }
    this.y -= 3;
    this.page.drawLine({ start: { x: MARGIN, y: this.y }, end: { x: MARGIN + WIDTH, y: this.y }, thickness: 0.5, color: RULE });
    this.y -= 1;
  }
}

const FIX_IN_VERSION = 'cambialo in una nuova versione dell’offerta';

/** Dove compare un campo, in parole, e come si corregge. */
function fieldWords(field: string): { where: string; fix: string } {
  if (field === 'organizationName') return { where: 'nel nome dell’azienda', fix: 'cambialo nel nome dell’azienda' };
  if (field === 'clientName') return { where: 'nel nome del cliente', fix: 'cambialo nell’anagrafica del cliente' };
  if (field === 'opportunityTitle') return { where: 'nel titolo della trattativa', fix: 'cambialo nel titolo della trattativa' };
  if (field === 'subject') return { where: 'nell’oggetto', fix: FIX_IN_VERSION };
  if (field === 'body') return { where: 'nel testo', fix: FIX_IN_VERSION };
  const item = /^items\.(\d+)\.(description|code)$/.exec(field);
  if (item) {
    return {
      where: `nella ${item[2] === 'code' ? 'sigla' : 'descrizione'} della voce ${Number(item[1]) + 1}`,
      fix: FIX_IN_VERSION,
    };
  }
  return { where: `nel campo ${field}`, fix: FIX_IN_VERSION };
}

/** Insieme dei punti di codice che entrambi i caratteri (normale e grassetto) sanno scrivere. */
function supportedCodePoints(regular: PDFFont, bold: PDFFont): Set<number> {
  const boldSet = new Set(bold.getCharacterSet());
  return new Set(regular.getCharacterSet().filter((codePoint) => boldSet.has(codePoint)));
}

/**
 * Genera il PDF dell'offerta. Deterministico: due chiamate con lo stesso ingresso danno gli stessi byte. Blocchi:
 * `PDF_UNSUPPORTED_CHARACTER` (uno per campo, col primo carattere non scrivibile e il suo `U+XXXX`) e `PDF_TOO_LARGE`
 * (oltre `maxBytes`, predefinito `PROPOSAL_PDF_MAX_BYTES`).
 */
export async function renderProposalPdf(input: ProposalPdfInput, options: { maxBytes?: number } = {}): Promise<ProposalPdfResult> {
  const content = input.content;
  const createdAt = new Date(input.createdAt);
  if (Number.isNaN(createdAt.getTime())) throw new RangeError('Istante di creazione della versione non valido');
  const items = [...content.items].sort((a, b) => a.position - b.position);
  const organization = oneLine(input.organizationName);
  const client = oneLine(input.clientName);
  const title = oneLine(content.opportunityTitle);
  const subject = oneLine(content.subject ?? '');
  // Il testo si divide dove va la tabella delle voci, con la stessa regola dell'email (`splitProposalBody`).
  const parts = proposalPdfBodyParts(canonicalBody(content.body ?? ''));
  if (!parts.ok) return { ok: false, blockers: [{ code: parts.code, field: 'body', message: parts.message }] };
  const { before, after } = parts;
  const body = [before, after].filter((part) => part !== '').join('\n');

  const doc = await PDFDocument.create({ updateMetadata: false });
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  // Prima di scrivere: ogni testo deve stare nella codifica dei caratteri standard.
  const supported = supportedCodePoints(regular, bold);
  const texts: Array<[string, string]> = [
    ['organizationName', organization],
    ['clientName', client],
    ['opportunityTitle', title],
    ['subject', subject],
    ['body', body],
    ...items.flatMap((item, index): Array<[string, string]> => [
      ...(item.code ? ([[`items.${index}.code`, oneLine(item.code)]] as Array<[string, string]>) : []),
      [`items.${index}.description`, oneLine(item.description)],
    ]),
  ];
  const blockers: ProposalPdfBlocker[] = [];
  for (const [field, text] of texts) {
    const found = firstUnsupportedCharacter(text, supported);
    if (!found) continue;
    const { where, fix } = fieldWords(field);
    blockers.push({
      code: 'PDF_UNSUPPORTED_CHARACTER',
      field,
      message: `Il carattere «${found.char}» (${codePointLabel(found.codePoint)}) ${where} non si può scrivere nel PDF con i caratteri standard: ${fix}.`,
    });
  }
  if (blockers.length > 0) return { ok: false, blockers };

  const layout = new Layout(doc, regular, bold);
  layout.text(organization, { size: 16, bold: true, gap: 2 });
  layout.rule(6);
  layout.text(`Cliente: ${client}`, { size: 11, gap: 10 });
  layout.text(`Offerta n. ${content.version} — ${title}`, { size: 14, bold: true, gap: 2 });
  layout.text(`Data: ${formatDateIt(romeDate(createdAt))}`, { size: 10, color: MUTED, gap: 4 });
  if (subject !== '') layout.text(`Oggetto: ${subject}`, { size: 10, gap: 10 });

  const paragraph = (text: string) => {
    for (const line of text.split('\n')) layout.text(line.replace(/\t/g, TAB), { size: 10 });
  };
  if (before !== '') {
    paragraph(before);
    layout.space(14);
  }

  const header = () => {
    const cells = Object.fromEntries(COLUMNS.map((c) => [c.key, [c.title]])) as Record<ColumnKey, string[]>;
    layout.row(cells, { size: 9, bold: true });
  };
  layout.ensure(40);
  header();
  layout.onNewPage = header;
  items.forEach((item) => {
    const label = item.code ? `${oneLine(item.code)} · ${oneLine(item.description)}` : oneLine(item.description);
    const descriptionWidth = (COLUMNS[0].width as number) - 2 * CELL_PAD;
    layout.row(
      {
        description: wrap(label, regular, 9, descriptionWidth),
        quantity: [formatQuantityIt(item.quantity)],
        unit: [unitWordIt(item.unit, item.quantity)],
        unitAmount: [formatProposalAmountIt(item.unitAmount, content.currency)],
        lineAmount: [formatProposalAmountIt(item.lineAmount, content.currency)],
      },
      { size: 9 },
    );
  });
  layout.onNewPage = null;
  layout.row(
    { description: ['Totale'], quantity: [], unit: [], unitAmount: [], lineAmount: [formatProposalAmountIt(content.amount, content.currency)] },
    { size: 10, bold: true },
  );
  layout.space(8);
  layout.text(`Importi in ${content.currency}.`, { size: 10 });
  if (content.validUntil) layout.text(`Offerta valida fino al ${formatDateIt(content.validUntil)}.`, { size: 10, bold: true });
  if (after !== '') {
    layout.space(14);
    paragraph(after);
  }

  const pages = doc.getPages();
  pages.forEach((page, index) => {
    const label = `Pagina ${index + 1} di ${pages.length}`;
    const width = regular.widthOfTextAtSize(label, 8);
    page.drawText(label, { x: MARGIN + WIDTH - width, y: 36, size: 8, font: regular, color: MUTED });
    page.drawText(`Offerta n. ${content.version}`, { x: MARGIN, y: 36, size: 8, font: regular, color: MUTED });
  });

  doc.setTitle(`Offerta n. ${content.version} — ${title}`);
  doc.setAuthor(organization);
  doc.setCreator('Iconweave OS');
  doc.setProducer('Iconweave OS');
  doc.setLanguage('it-IT');
  doc.setCreationDate(createdAt);
  doc.setModificationDate(createdAt);

  const bytes = await doc.save();
  const maxBytes = options.maxBytes ?? PROPOSAL_PDF_MAX_BYTES;
  if (bytes.length > maxBytes) {
    return {
      ok: false,
      blockers: [
        {
          code: 'PDF_TOO_LARGE',
          field: 'attachment',
          message: `Il PDF dell'offerta pesa ${bytes.length} byte, oltre il tetto di ${maxBytes}: accorcia il testo o le voci in una nuova versione.`,
        },
      ],
    };
  }
  return {
    ok: true,
    bytes,
    filename: proposalPdfFilename(content.version, title),
    contentType: PROPOSAL_PDF_CONTENT_TYPE,
    sizeBytes: bytes.length,
    sha256: sha256Hex(bytes),
  };
}
