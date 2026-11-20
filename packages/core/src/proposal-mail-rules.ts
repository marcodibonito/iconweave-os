// Email dell'offerta (puntata 37): il testo che parte al cliente lo compone il codice dalla versione dell'offerta,
// deterministico, senza modelli (regola 1). Oggetto = oggetto della versione; testo = testo della versione con dentro il
// blocco dell'offerta: la riga «Offerta n. <versione> — <titolo della trattativa>», l'elenco delle voci (codice se c'è,
// descrizione, quantità e unità, importo unitario, importo di riga), il totale con la valuta e la validità. Dove va il
// blocco lo decide `placeProposalBlock` (segnaposto `{{voci}}`, altrimenti prima della chiusura breve, altrimenti in fondo). Gli importi si scrivono in italiano
// dai valori decimali esatti salvati (mai ricalcolati in virgola mobile). Il risultato passa dagli stessi controlli di
// forma di ogni email in uscita (`checkOutboundContent`): oltre i tetti l'offerta non si invia.
//
// L'impronta del contenuto (`proposalContentHash`) fissa oggetto, testo, voci, totale, valuta e validità della versione
// al momento della preparazione: prima dell'invio si ricalcola e deve coincidere.

import { payloadHash } from './canonical.js';
import { formatCents } from './commission-rules.js';
import {
  canonicalBody,
  canonicalSubject,
  checkOutboundContent,
  formatDateIt,
  oneLine,
  type OutboundContentIssueCode,
} from './outbound-mail-rules.js';
import { parseProposalAmountCents, parseQuantityHundredths } from './proposal-rules.js';

/** Unità del listino e delle righe (le stesse della migrazione 0029). */
export type ProposalMailUnit = 'forfait' | 'ora' | 'giorno' | 'mese' | 'anno' | 'pezzo';

/** Una riga della versione come la salva il database (importi e quantità come testo decimale con il punto). */
export interface ProposalMailItem {
  position: number;
  code: string | null;
  description: string;
  quantity: string;
  unit: ProposalMailUnit;
  unitAmount: string;
  lineAmount: string;
}

/** La versione dell'offerta da comporre. */
export interface ProposalMailInput {
  opportunityTitle: string;
  version: number;
  subject: string | null;
  body: string | null;
  currency: string;
  amount: string;
  validUntil: string | null;
  items: readonly ProposalMailItem[];
}

export type ProposalMailBlockerCode =
  | 'SUBJECT_MISSING'
  | 'BODY_MISSING'
  | 'ITEMS_MISSING'
  | 'AMOUNT_MISMATCH'
  | 'VALIDITY_EXPIRED'
  | ProposalPlaceholderIssueCode
  | OutboundContentIssueCode;

/** Perché la versione non si invia: codice stabile, campo della versione e parole. */
export interface ProposalMailBlocker {
  code: ProposalMailBlockerCode;
  field: 'subject' | 'body' | 'items' | 'amount' | 'validUntil';
  message: string;
}

export type ProposalMailResult =
  | { ok: true; subject: string; body: string; contentHash: string }
  | { ok: false; blockers: ProposalMailBlocker[] };

const UNIT_WORDS: Record<ProposalMailUnit, { one: string; many: string }> = {
  forfait: { one: 'forfait', many: 'forfait' },
  ora: { one: 'ora', many: 'ore' },
  giorno: { one: 'giorno', many: 'giorni' },
  mese: { one: 'mese', many: 'mesi' },
  anno: { one: 'anno', many: 'anni' },
  pezzo: { one: 'pezzo', many: 'pezzi' },
};

const group = (integer: string) => integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** Importo decimale («1500.5») ⇒ «1.500,50 EUR»: separatore delle migliaia punto, decimali con la virgola, valuta. */
export function formatProposalAmountIt(amount: string, currency: string): string {
  const [integer = '0', decimals = '00'] = formatCents(parseProposalAmountCents(amount)).split('.');
  return `${group(integer)},${decimals} ${currency}`;
}

/** Quantità decimale ⇒ in italiano, senza zeri inutili: «2.00» ⇒ «2», «1.50» ⇒ «1,5», «1234.25» ⇒ «1.234,25». */
export function formatQuantityIt(quantity: string): string {
  const hundredths = parseQuantityHundredths(quantity);
  const integer = group((hundredths / 100n).toString());
  const decimals = (hundredths % 100n).toString().padStart(2, '0').replace(/0+$/u, '');
  return decimals === '' ? integer : `${integer},${decimals}`;
}

/** Unità accordata alla quantità: «1 ora», «2 ore», «1,5 ore». */
export function unitWordIt(unit: ProposalMailUnit, quantity: string): string {
  const words = UNIT_WORDS[unit];
  return parseQuantityHundredths(quantity) === 100n ? words.one : words.many;
}

/** Riga dell'elenco: «1. SITO-BASE · Sito vetrina: 2 giorni × 450,00 EUR = 900,00 EUR». */
export function proposalItemLine(item: ProposalMailItem, index: number, currency: string): string {
  const label = item.code ? `${item.code} · ${oneLine(item.description)}` : oneLine(item.description);
  return `${index + 1}. ${label}: ${formatQuantityIt(item.quantity)} ${unitWordIt(item.unit, item.quantity)} × ${formatProposalAmountIt(item.unitAmount, currency)} = ${formatProposalAmountIt(item.lineAmount, currency)}`;
}

/** Forma normalizzata del contenuto (importi e quantità con due decimali, righe in ordine di posizione). */
function normalizedContent(input: Omit<ProposalMailInput, 'opportunityTitle' | 'version'>) {
  const items = [...input.items].sort((a, b) => a.position - b.position);
  return {
    subject: input.subject,
    body: input.body,
    currency: input.currency,
    amount: formatCents(parseProposalAmountCents(input.amount)),
    validUntil: input.validUntil,
    items: items.map((item) => ({
      position: item.position,
      code: item.code,
      description: item.description,
      quantity: formatCents(parseQuantityHundredths(item.quantity)),
      unit: item.unit,
      unitAmount: formatCents(parseProposalAmountCents(item.unitAmount)),
      lineAmount: formatCents(parseProposalAmountCents(item.lineAmount)),
    })),
  };
}

/**
 * Impronta del contenuto della versione: oggetto, testo, valuta, totale, validità e righe (con la posizione). Non
 * dipende dal titolo della trattativa né dal destinatario: il testo composto li contiene, ma ciò che fissa l'offerta è
 * la versione.
 */
export function proposalContentHash(input: Omit<ProposalMailInput, 'opportunityTitle' | 'version'>): string {
  return payloadHash(normalizedContent(input));
}

/** Vero se la validità è già passata oggi (il giorno della validità è ancora valido). */
export function proposalValidityExpired(validUntil: string | null, today: string): boolean {
  return validUntil !== null && validUntil < today;
}

// ---------------------------------------------------------------------------------------------------------------
// Dove va il blocco dell'offerta nel testo della versione
// ---------------------------------------------------------------------------------------------------------------

/** Segnaposto del blocco dell'offerta nel testo della versione: una sola volta, su una riga sua (spazi ammessi). */
export const PROPOSAL_ITEMS_PLACEHOLDER = '{{voci}}';

/**
 * Chiusura breve (saluti e firma): l'ultimo paragrafo del testo, se il testo ne ha almeno due, al più
 * `PROPOSAL_CLOSING_MAX_LINES` righe e al più `PROPOSAL_CLOSING_MAX_CHARS` caratteri (punti di codice, a capo esclusi).
 */
export const PROPOSAL_CLOSING_MAX_LINES = 3;
export const PROPOSAL_CLOSING_MAX_CHARS = 120;

export type ProposalPlaceholderIssueCode = 'ITEMS_PLACEHOLDER_REPEATED' | 'ITEMS_PLACEHOLDER_NOT_ALONE';

/** Dove è finito il blocco: al segnaposto, prima della chiusura breve, in fondo. */
export type ProposalBlockPlacement = 'placeholder' | 'before_closing' | 'end';

export type ProposalBlockResult =
  | { ok: true; text: string; placement: ProposalBlockPlacement }
  | { ok: false; code: ProposalPlaceholderIssueCode; message: string };

/** Ogni scrittura del segnaposto, anche con spazi o maiuscole dentro le graffe («{{ Voci }}»): conta per il doppione. */
const PLACEHOLDER_ANY = /\{\{\s*voci\s*\}\}/giu;

const isBlank = (line: string) => line.trim() === '';

function trimBlankLines(lines: readonly string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && isBlank(lines[start] as string)) start += 1;
  while (end > start && isBlank(lines[end - 1] as string)) end -= 1;
  return lines.slice(start, end);
}

/** Testo prima e dopo il blocco, senza righe vuote in testa o in coda. */
function around(before: readonly string[], after: readonly string[]): { before: string; after: string } {
  return { before: trimBlankLines(before).join('\n'), after: trimBlankLines(after).join('\n') };
}

/** Paragrafi del testo: gruppi di righe non vuote separati da una o più righe vuote, con la riga d'inizio. */
function paragraphsOf(lines: readonly string[]): Array<{ start: number; lines: string[] }> {
  const paragraphs: Array<{ start: number; lines: string[] }> = [];
  let current: { start: number; lines: string[] } | null = null;
  lines.forEach((line, index) => {
    if (isBlank(line)) {
      current = null;
      return;
    }
    if (current === null) {
      current = { start: index, lines: [] };
      paragraphs.push(current);
    }
    current.lines.push(line);
  });
  return paragraphs;
}

/** Vero se il paragrafo è una chiusura breve: al più 3 righe e 120 caratteri (a capo esclusi). */
export function isShortClosing(paragraph: readonly string[]): boolean {
  const chars = paragraph.reduce((total, line) => total + Array.from(line.trim()).length, 0);
  return paragraph.length <= PROPOSAL_CLOSING_MAX_LINES && chars <= PROPOSAL_CLOSING_MAX_CHARS;
}

/** Vero se il testo, tolto il segnaposto, non ha nulla da dire. */
export function proposalBodyIsEmpty(body: string): boolean {
  return body.replace(PLACEHOLDER_ANY, '').trim() === '';
}

/**
 * Mette il blocco dell'offerta nel testo della versione (già in forma canonica). Pura e deterministica:
 * 1. segnaposto `{{voci}}` una sola volta su una riga sua (spazi ammessi) ⇒ il blocco al suo posto; scritto più volte
 *    (in qualunque grafia) o non da solo sulla riga ⇒ errore, la versione non si invia;
 * 2. senza segnaposto, testo di almeno due paragrafi e ultimo paragrafo chiusura breve (`isShortClosing`) ⇒ il blocco
 *    prima dell'ultimo paragrafo;
 * 3. altrimenti in fondo.
 * Intorno al blocco una sola riga vuota per parte (mai due di fila, mai in testa o in coda); il resto del testo resta
 * com'è.
 */
export function placeProposalBlock(body: string, block: string): ProposalBlockResult {
  const split = splitProposalBody(body);
  if (!split.ok) return split;
  const parts = [split.before, block, split.after].filter((part) => part !== '');
  return { ok: true, text: parts.join('\n\n'), placement: split.placement };
}

export type ProposalBodySplit =
  | { ok: true; before: string; after: string; placement: ProposalBlockPlacement }
  | { ok: false; code: ProposalPlaceholderIssueCode; message: string };

/**
 * Dove va il blocco dell'offerta, senza il blocco: il testo prima e quello dopo (senza righe vuote in testa o in coda,
 * il segnaposto tolto), con la stessa regola di `placeProposalBlock`, che la usa. Serve anche al PDF, dove il blocco è
 * una tabella: email e PDF mettono le voci nello stesso punto del testo.
 */
export function splitProposalBody(body: string): ProposalBodySplit {
  const occurrences = [...body.matchAll(PLACEHOLDER_ANY)].length;
  const lines = body.split('\n');
  if (occurrences > 1) {
    return {
      ok: false,
      code: 'ITEMS_PLACEHOLDER_REPEATED',
      message: `Il segnaposto ${PROPOSAL_ITEMS_PLACEHOLDER} compare ${occurrences} volte nel testo: deve comparire una volta sola, su una riga sua. Crea una nuova versione con il testo corretto.`,
    };
  }
  if (occurrences === 1) {
    const index = lines.findIndex((line) => line.trim() === PROPOSAL_ITEMS_PLACEHOLDER);
    if (index === -1) {
      return {
        ok: false,
        code: 'ITEMS_PLACEHOLDER_NOT_ALONE',
        message: `Il segnaposto ${PROPOSAL_ITEMS_PLACEHOLDER} deve stare da solo su una riga, scritto esattamente così. Crea una nuova versione con il testo corretto.`,
      };
    }
    return { ok: true, ...around(lines.slice(0, index), lines.slice(index + 1)), placement: 'placeholder' };
  }
  const paragraphs = paragraphsOf(lines);
  const last = paragraphs.at(-1);
  if (paragraphs.length >= 2 && last && isShortClosing(last.lines)) {
    return { ok: true, ...around(lines.slice(0, last.start), lines.slice(last.start)), placement: 'before_closing' };
  }
  return { ok: true, ...around(lines, []), placement: 'end' };
}

/** Blocco dell'offerta: «Offerta n. …», le voci in ordine di posizione, il totale, la valuta e la validità. */
export function proposalOfferBlock(input: ProposalMailInput): string {
  const items = [...input.items].sort((a, b) => a.position - b.position);
  return [
    `Offerta n. ${input.version} — ${oneLine(input.opportunityTitle)}`,
    '',
    ...items.map((item, index) => proposalItemLine(item, index, input.currency)),
    '',
    `Totale: ${formatProposalAmountIt(input.amount, input.currency)}`,
    `Importi in ${input.currency}.`,
    ...(input.validUntil ? [`Offerta valida fino al ${formatDateIt(input.validUntil)}.`] : []),
  ].join('\n');
}

/**
 * Compone oggetto e testo della email dell'offerta. Deterministico: la stessa versione dà sempre lo stesso testo.
 * Mancano oggetto, testo (il solo segnaposto non è un testo) o righe, il totale non è la somma delle righe, oppure il
 * segnaposto `{{voci}}` è ripetuto o non sta da solo sulla riga ⇒ blocchi con il campo; il testo
 * composto oltre i tetti delle email in uscita ⇒ blocchi sul campo dell'email (`subject` o `body`).
 */
export function composeProposalEmail(input: ProposalMailInput, today?: string): ProposalMailResult {
  const blockers: ProposalMailBlocker[] = [];
  const subjectText = input.subject === null ? '' : canonicalSubject(input.subject);
  const bodyText = input.body === null ? '' : canonicalBody(input.body);
  if (subjectText === '') {
    blockers.push({ code: 'SUBJECT_MISSING', field: 'subject', message: "La versione non ha un oggetto: serve per la email. Crea una nuova versione con l'oggetto." });
  }
  if (proposalBodyIsEmpty(bodyText)) {
    blockers.push({ code: 'BODY_MISSING', field: 'body', message: 'La versione non ha un testo: crea una nuova versione con il testo.' });
  }
  if (input.items.length === 0) {
    blockers.push({ code: 'ITEMS_MISSING', field: 'items', message: 'La versione non ha voci: crea una nuova versione con le voci e gli importi.' });
  } else {
    const sum = input.items.reduce((total, item) => total + parseProposalAmountCents(item.lineAmount), 0n);
    if (sum !== parseProposalAmountCents(input.amount)) {
      blockers.push({ code: 'AMOUNT_MISMATCH', field: 'amount', message: 'Il totale della versione non è la somma delle voci.' });
    }
  }
  if (today !== undefined && proposalValidityExpired(input.validUntil, today)) {
    blockers.push({
      code: 'VALIDITY_EXPIRED',
      field: 'validUntil',
      message: `La validità dell'offerta è finita il ${formatDateIt(input.validUntil as string)}: crea una nuova versione con una validità nuova.`,
    });
  }
  // Il segnaposto sbagliato è un blocco anche insieme agli altri (lo si dice tutto in una volta).
  const placement = bodyText.trim() === '' ? null : placeProposalBlock(bodyText, proposalOfferBlock(input));
  if (placement && !placement.ok) blockers.push({ code: placement.code, field: 'body', message: placement.message });
  if (blockers.length > 0 || placement === null || !placement.ok) return { ok: false, blockers };

  const subject = subjectText;
  const body = canonicalBody(placement.text);
  const issues = checkOutboundContent({ subject, body });
  if (issues.length > 0) {
    return { ok: false, blockers: issues.map((issue) => ({ code: issue.code, field: issue.field, message: `Email dell'offerta: ${issue.message}` })) };
  }
  return { ok: true, subject, body, contentHash: proposalContentHash(input) };
}
