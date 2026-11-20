// PDF dell'offerta allegato all'email (puntata 40): le regole pure che non dipendono dalla libreria che scrive il PDF.
// Il documento lo genera `renderProposalPdf` di `@iconweave/integrations` (pdf-lib, caratteri standard, codifica
// WinAnsi); qui stanno il nome del file, il tipo, il tetto della dimensione, il testo della versione senza il segnaposto
// e le regole dell'allegato di un'email in uscita (uno solo, solo PDF, solo per l'origine `proposal`).
// Un carattere che il PDF non sa scrivere non si sostituisce mai: è un blocco con il campo e il punto di codice.
// La tabella delle voci sta nello stesso punto del testo in cui l'email mette il blocco dell'offerta.
import {
  type ProposalBlockPlacement,
  type ProposalPlaceholderIssueCode,
  splitProposalBody,
} from './proposal-mail-rules.js';

/** Tipo dell'unico allegato ammesso. */
export const PROPOSAL_PDF_CONTENT_TYPE = 'application/pdf';
/** Tetto della dimensione del PDF (2 MiB, molto sotto i 25 MB di Gmail): oltre, l'offerta non si prepara. */
export const PROPOSAL_PDF_MAX_BYTES = 2 * 1024 * 1024;
/** Lunghezza massima del nome del file (ASCII, senza spazi). */
export const PROPOSAL_PDF_FILENAME_MAX = 80;
/** Forma del nome del file: minuscole ASCII, cifre e trattini, `.pdf` in fondo. */
export const PROPOSAL_PDF_FILENAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*\.pdf$/;

/** Codici dei blocchi del PDF; quelli del segnaposto sono gli stessi dell'email (la versione non si compone). */
/** `VAT_MISSING` (migrazione 0035): una riga senza aliquota, come per l'email; il PDF non si genera. */
export type ProposalPdfBlockerCode = 'PDF_UNSUPPORTED_CHARACTER' | 'PDF_TOO_LARGE' | 'VAT_MISSING' | ProposalPlaceholderIssueCode;

/** Perché il PDF non si genera: codice stabile, campo (anche `items.N.description`) e parole. */
export interface ProposalPdfBlocker {
  code: ProposalPdfBlockerCode;
  field: string;
  message: string;
}

/** «U+00E9»: punto di codice in esadecimale maiuscolo, almeno quattro cifre. */
export function codePointLabel(codePoint: number): string {
  return `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`;
}

/** Frammento ASCII del titolo per il nome del file: accenti tolti, minuscole, tutto il resto diventa un trattino. */
export function asciiSlug(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Nome del file deterministico e sicuro: `offerta-<versione>-<titolo>.pdf`, solo ASCII senza spazi, al più 80
 * caratteri (il titolo si accorcia a una parola intera quando può); titolo senza lettere ⇒ `offerta-<versione>.pdf`.
 */
export function proposalPdfFilename(version: number, title: string): string {
  if (!Number.isInteger(version) || version < 1) throw new RangeError('Versione non valida');
  const head = `offerta-${version}`;
  const room = PROPOSAL_PDF_FILENAME_MAX - head.length - '.pdf'.length - 1;
  let slug = asciiSlug(title);
  if (slug.length > room) {
    const cut = slug.slice(0, room);
    const lastDash = cut.lastIndexOf('-');
    slug = (lastDash > 0 ? cut.slice(0, lastDash) : cut).replace(/-+$/g, '');
  }
  return slug === '' ? `${head}.pdf` : `${head}-${slug}.pdf`;
}

/** Righe di un pezzo di testo per il PDF: spazi in coda tolti, mai due righe vuote di fila, né in testa o in coda. */
function tidyPdfText(text: string): string {
  const out: string[] = [];
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/[ \t]+$/u, '');
    if (line === '' && (out.length === 0 || out.at(-1) === '')) continue;
    out.push(line);
  }
  while (out.at(-1) === '') out.pop();
  return out.join('\n');
}

export type ProposalPdfBodyParts =
  | { ok: true; before: string; after: string; placement: ProposalBlockPlacement }
  | { ok: false; code: ProposalPlaceholderIssueCode; message: string };

/**
 * Testo della versione per il PDF, diviso dove va la tabella delle voci con la stessa regola dell'email
 * (`splitProposalBody`, che usa anche `placeProposalBlock`): al posto di `{{voci}}`; senza segnaposto prima
 * dell'ultimo paragrafo se è una chiusura breve, altrimenti in fondo. Segnaposto ripetuto o non da solo ⇒ lo stesso
 * errore dell'email.
 */
export function proposalPdfBodyParts(body: string): ProposalPdfBodyParts {
  const split = splitProposalBody(body.replace(/\r\n?/g, '\n'));
  if (!split.ok) return split;
  return { ok: true, before: tidyPdfText(split.before), after: tidyPdfText(split.after), placement: split.placement };
}

/**
 * Primo carattere che il carattere standard non sa scrivere, con il suo punto di codice; null se si scrive tutto.
 * `supported` è l'insieme dei punti di codice del carattere (WinAnsi per Helvetica). A capo e tabulazione non contano:
 * sono impaginazione (la tabulazione diventa spazi).
 */
export function firstUnsupportedCharacter(text: string, supported: ReadonlySet<number>): { char: string; codePoint: number } | null {
  for (const char of text) {
    const codePoint = char.codePointAt(0) as number;
    if (codePoint === 0x0a || codePoint === 0x09) continue;
    if (!supported.has(codePoint)) return { char, codePoint };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Allegati di un'email in uscita
// ---------------------------------------------------------------------------------------------------------------

/** Allegato dichiarato nel payload dell'invio: mai i byte, solo nome, tipo, dimensione e impronta. */
export interface OutboundAttachmentRef {
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
}

export type OutboundAttachmentIssueCode =
  | 'ATTACHMENTS_NOT_ALLOWED'
  | 'ATTACHMENTS_TOO_MANY'
  | 'ATTACHMENT_SHAPE'
  | 'ATTACHMENT_TYPE'
  | 'ATTACHMENT_FILENAME'
  | 'ATTACHMENT_SIZE'
  | 'ATTACHMENT_HASH';

export interface OutboundAttachmentIssue {
  code: OutboundAttachmentIssueCode;
  message: string;
}

/** Al più un allegato per email. */
export const OUTBOUND_MAX_ATTACHMENTS = 1;

/**
 * Regole dell'allegato di un'email in uscita: solo l'origine `proposal` ne porta, uno solo, solo PDF, nome sicuro,
 * dimensione tra 1 byte e il tetto, impronta SHA-256 in esadecimale minuscolo; chiavi esattamente quelle dichiarate.
 * `value` è ciò che sta nel payload (`undefined` se il payload non ha la chiave). Lista vuota ⇒ ammesso.
 */
export function checkOutboundAttachments(value: unknown, options: { allowed: boolean }): OutboundAttachmentIssue[] {
  if (value === undefined) return [];
  if (!options.allowed) {
    return [{ code: 'ATTACHMENTS_NOT_ALLOWED', message: 'Solo l’email di un’offerta porta un allegato.' }];
  }
  if (!Array.isArray(value) || value.length === 0) {
    return [{ code: 'ATTACHMENT_SHAPE', message: 'Allegati: serve una lista con un allegato.' }];
  }
  if (value.length > OUTBOUND_MAX_ATTACHMENTS) {
    return [{ code: 'ATTACHMENTS_TOO_MANY', message: 'Al più un allegato per email.' }];
  }
  const issues: OutboundAttachmentIssue[] = [];
  const [item] = value as unknown[];
  if (typeof item !== 'object' || item === null || Array.isArray(item)) {
    return [{ code: 'ATTACHMENT_SHAPE', message: 'Allegato senza la forma attesa.' }];
  }
  const record = item as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.join(',') !== 'contentType,filename,sha256,sizeBytes') {
    issues.push({ code: 'ATTACHMENT_SHAPE', message: 'Allegato: campi ammessi filename, contentType, sizeBytes e sha256.' });
  }
  if (record.contentType !== PROPOSAL_PDF_CONTENT_TYPE) {
    issues.push({ code: 'ATTACHMENT_TYPE', message: 'Si allega solo un PDF.' });
  }
  if (
    typeof record.filename !== 'string' ||
    record.filename.length > PROPOSAL_PDF_FILENAME_MAX ||
    !PROPOSAL_PDF_FILENAME_PATTERN.test(record.filename)
  ) {
    issues.push({ code: 'ATTACHMENT_FILENAME', message: 'Nome del file non ammesso (ASCII, senza spazi, .pdf).' });
  }
  if (
    typeof record.sizeBytes !== 'number' ||
    !Number.isInteger(record.sizeBytes) ||
    record.sizeBytes < 1 ||
    record.sizeBytes > PROPOSAL_PDF_MAX_BYTES
  ) {
    issues.push({ code: 'ATTACHMENT_SIZE', message: `Dimensione dell'allegato fuori dai limiti (al più ${PROPOSAL_PDF_MAX_BYTES} byte).` });
  }
  if (typeof record.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(record.sha256)) {
    issues.push({ code: 'ATTACHMENT_HASH', message: 'Impronta SHA-256 dell’allegato non valida.' });
  }
  return issues;
}
