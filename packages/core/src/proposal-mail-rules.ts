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
//
// Sconto e IVA (migrazione 0035, puntata 41): ogni riga mostra lo sconto se diverso da zero e l'aliquota; in fondo
// «Imponibile», una riga per aliquota («IVA 22% su …» oppure «Operazione senza IVA, natura N…») e «Totale» (imponibile +
// IVA). Il riepilogo per aliquota lo ricalcola `computeProposalVat` dagli imponibili salvati e deve coincidere con l'IVA
// salvata sulla versione. Una riga senza aliquota (versioni nate prima della 0035) ⇒ blocco `VAT_MISSING`: la
// versione non si invia né si allega.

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
import {
  canonicalVatRate,
  computeProposalVat,
  parseDiscountHundredths,
  parseProposalAmountCents,
  parseQuantityHundredths,
  type ProposalVatSummaryEntry,
  type ProposalVatTotals,
  ProposalRuleError,
} from './proposal-rules.js';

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
  /** Quantità × importo unitario, prima dello sconto. */
  lineAmount: string;
  /** Sconto in percentuale («0.00» per le righe senza sconto o nate prima della migrazione 0035). */
  discountPercent: string;
  /** Imponibile di riga dopo lo sconto. */
  lineNetAmount: string;
  /** Aliquota IVA; null per le righe nate prima della migrazione 0035. */
  vatRate: string | null;
  /** Natura dell'operazione, solo con l'aliquota 0. */
  vatNature: string | null;
}

/** La versione dell'offerta da comporre. */
export interface ProposalMailInput {
  opportunityTitle: string;
  version: number;
  subject: string | null;
  body: string | null;
  currency: string;
  /** Imponibile della versione (somma degli imponibili di riga). */
  amount: string;
  /** IVA e totale salvati sulla versione; null per le versioni senza IVA indicata. */
  vatAmount: string | null;
  grossAmount: string | null;
  validUntil: string | null;
  items: readonly ProposalMailItem[];
}

export type ProposalMailBlockerCode =
  | 'SUBJECT_MISSING'
  | 'BODY_MISSING'
  | 'ITEMS_MISSING'
  | 'AMOUNT_MISMATCH'
  | 'VAT_MISSING'
  | 'VALIDITY_EXPIRED'
  | ProposalPlaceholderIssueCode
  | OutboundContentIssueCode;

/** Perché la versione non si invia: codice stabile, campo della versione e parole. */
export interface ProposalMailBlocker {
  code: ProposalMailBlockerCode;
  /** `subject`, `body`, `items`, `amount`, `vatAmount`, `validUntil` oppure `items.N.vatRate`. */
  field: 'subject' | 'body' | 'items' | 'amount' | 'vatAmount' | 'validUntil' | `items.${number}.vatRate`;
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

/** Percentuale («10.50») in italiano senza zeri inutili: «10,5». */
export function formatPercentIt(percent: string): string {
  const value = parseDiscountHundredths(percent);
  const integer = (value / 100n).toString();
  const decimals = (value % 100n).toString().padStart(2, '0').replace(/0+$/u, '');
  return decimals === '' ? integer : `${integer},${decimals}`;
}

/** Aliquota della riga in parole: «IVA 22%», «senza IVA, natura N2.2», «IVA non indicata». */
export function vatLabelIt(vatRate: string | null, vatNature: string | null): string {
  const rate = canonicalVatRate(vatRate);
  if (rate === null) return 'IVA non indicata';
  if (rate === '0') return `senza IVA, natura ${vatNature ?? '?'}`;
  return `IVA ${rate}%`;
}

/** Riga del riepilogo IVA: «IVA 22% su 1.000,00 EUR: 220,00 EUR» o «Operazione senza IVA, natura N2.2, su 500,00 EUR». */
export function proposalVatSummaryLine(entry: ProposalVatSummaryEntry, currency: string): string {
  if (entry.vatRate === '0') {
    return `Operazione senza IVA, natura ${entry.vatNature ?? '?'}, su ${formatProposalAmountIt(entry.taxableAmount, currency)}`;
  }
  return `IVA ${entry.vatRate}% su ${formatProposalAmountIt(entry.taxableAmount, currency)}: ${formatProposalAmountIt(entry.vatAmount, currency)}`;
}

const hasDiscount = (item: ProposalMailItem) => parseDiscountHundredths(item.discountPercent) !== 0n;

/**
 * Riga dell'elenco: «1. SITO-BASE · Sito vetrina: 2 giorni × 450,00 EUR = 900,00 EUR, IVA 22%»; con lo sconto
 * «… = 900,00 EUR, sconto 10% = 810,00 EUR, IVA 22%».
 */
export function proposalItemLine(item: ProposalMailItem, index: number, currency: string): string {
  const label = item.code ? `${item.code} · ${oneLine(item.description)}` : oneLine(item.description);
  const discount = hasDiscount(item)
    ? `, sconto ${formatPercentIt(item.discountPercent)}% = ${formatProposalAmountIt(item.lineNetAmount, currency)}`
    : '';
  return `${index + 1}. ${label}: ${formatQuantityIt(item.quantity)} ${unitWordIt(item.unit, item.quantity)} × ${formatProposalAmountIt(item.unitAmount, currency)} = ${formatProposalAmountIt(item.lineAmount, currency)}${discount}, ${vatLabelIt(item.vatRate, item.vatNature)}`;
}

/** Riepilogo IVA ricalcolato dagli imponibili salvati; null se una riga non ha l'aliquota. */
export function proposalVatTotals(input: Pick<ProposalMailInput, 'items'>): ProposalVatTotals | null {
  const items = [...input.items].sort((a, b) => a.position - b.position);
  return computeProposalVat(items.map((item) => ({ netAmount: item.lineNetAmount, vatRate: item.vatRate, vatNature: item.vatNature })));
}

const two = (value: string) => formatCents(parseProposalAmountCents(value));

/** Vero se la versione è nella forma di prima della migrazione 0035: nessuno sconto, nessuna aliquota, nessuna IVA. */
function legacyContent(input: Omit<ProposalMailInput, 'opportunityTitle' | 'version'>): boolean {
  return (
    input.vatAmount === null &&
    input.grossAmount === null &&
    input.items.every((item) => item.vatRate === null && item.vatNature === null && !hasDiscount(item) && two(item.lineNetAmount) === two(item.lineAmount))
  );
}

/**
 * Forma normalizzata del contenuto (importi e quantità con due decimali, righe in ordine di posizione). Una versione
 * senza sconti né IVA (nata prima della migrazione 0035) mantiene la forma di prima, così l'impronta delle email già
 * preparate non cambia; altrimenti la forma comprende sconto, imponibile, aliquota e natura di ogni riga, IVA e totale.
 */
function normalizedContent(input: Omit<ProposalMailInput, 'opportunityTitle' | 'version'>) {
  const items = [...input.items].sort((a, b) => a.position - b.position);
  const legacy = legacyContent(input);
  const base = {
    subject: input.subject,
    body: input.body,
    currency: input.currency,
    amount: two(input.amount),
    validUntil: input.validUntil,
  };
  const baseItem = (item: ProposalMailItem) => ({
    position: item.position,
    code: item.code,
    description: item.description,
    quantity: formatCents(parseQuantityHundredths(item.quantity)),
    unit: item.unit,
    unitAmount: two(item.unitAmount),
    lineAmount: two(item.lineAmount),
  });
  if (legacy) return { ...base, items: items.map(baseItem) };
  return {
    ...base,
    vatAmount: input.vatAmount === null ? null : two(input.vatAmount),
    grossAmount: input.grossAmount === null ? null : two(input.grossAmount),
    items: items.map((item) => ({
      ...baseItem(item),
      discountPercent: formatCents(parseDiscountHundredths(item.discountPercent)),
      lineNetAmount: two(item.lineNetAmount),
      vatRate: canonicalVatRate(item.vatRate),
      vatNature: item.vatNature,
    })),
  };
}

/**
 * Impronta del contenuto della versione: oggetto, testo, valuta, imponibile, IVA, totale, validità e righe (con la
 * posizione, lo sconto e l'aliquota). Non dipende dal titolo della trattativa né dal destinatario: il testo composto li
 * contiene, ma ciò che fissa l'offerta è la versione.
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

/**
 * Blocco dell'offerta: «Offerta n. …», le voci in ordine di posizione, l'imponibile, il riepilogo per aliquota, il
 * totale, la valuta e la validità. Senza IVA indicata (versioni vecchie: la email non parte, `VAT_MISSING`) il totale è
 * l'imponibile, come prima.
 */
export function proposalOfferBlock(input: ProposalMailInput): string {
  const items = [...input.items].sort((a, b) => a.position - b.position);
  let vat: ProposalVatTotals | null = null;
  try {
    vat = proposalVatTotals(input);
  } catch (error) {
    if (!(error instanceof ProposalRuleError)) throw error;
  }
  const totals =
    vat === null
      ? [`Totale: ${formatProposalAmountIt(input.amount, input.currency)}`]
      : [
          `Imponibile: ${formatProposalAmountIt(input.amount, input.currency)}`,
          ...vat.summary.map((entry) => proposalVatSummaryLine(entry, input.currency)),
          `Totale: ${formatProposalAmountIt(vat.grossAmount, input.currency)}`,
        ];
  return [
    `Offerta n. ${input.version} — ${oneLine(input.opportunityTitle)}`,
    '',
    ...items.map((item, index) => proposalItemLine(item, index, input.currency)),
    '',
    ...totals,
    `Importi in ${input.currency}.`,
    ...(input.validUntil ? [`Offerta valida fino al ${formatDateIt(input.validUntil)}.`] : []),
  ].join('\n');
}

/**
 * Blocchi dell'IVA di una versione con righe: riga senza aliquota ⇒ `VAT_MISSING` su `items.N.vatRate` (una per riga);
 * IVA o totale salvati diversi dal ricalcolo ⇒ `AMOUNT_MISMATCH` su `vatAmount`.
 */
export function proposalVatBlockers(input: Pick<ProposalMailInput, 'items' | 'amount' | 'vatAmount' | 'grossAmount'>): ProposalMailBlocker[] {
  const items = [...input.items].sort((a, b) => a.position - b.position);
  const missing = items.flatMap((item, index) => (item.vatRate === null ? [index] : []));
  if (missing.length > 0) {
    return missing.map((index) => ({
      code: 'VAT_MISSING' as const,
      field: `items.${index}.vatRate` as const,
      message: `La voce ${index + 1} non ha l'aliquota IVA (versione nata prima dell'IVA nelle offerte): crea una nuova versione con l'aliquota di ogni voce.`,
    }));
  }
  let vat: ProposalVatTotals | null;
  try {
    vat = proposalVatTotals(input);
  } catch {
    vat = null;
  }
  if (
    vat === null ||
    input.vatAmount === null ||
    input.grossAmount === null ||
    parseProposalAmountCents(vat.vatAmount) !== parseProposalAmountCents(input.vatAmount) ||
    parseProposalAmountCents(vat.grossAmount) !== parseProposalAmountCents(input.grossAmount)
  ) {
    return [{ code: 'AMOUNT_MISMATCH', field: 'vatAmount', message: "L'IVA o il totale della versione non coincidono con il riepilogo per aliquota." }];
  }
  return [];
}

/**
 * Compone oggetto e testo della email dell'offerta. Deterministico: la stessa versione dà sempre lo stesso testo.
 * Mancano oggetto, testo (il solo segnaposto non è un testo) o righe, l'imponibile non è la somma delle righe, una riga
 * non ha l'aliquota (`VAT_MISSING`), l'IVA salvata non è quella del riepilogo, oppure il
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
    const sum = input.items.reduce((total, item) => total + parseProposalAmountCents(item.lineNetAmount), 0n);
    if (sum !== parseProposalAmountCents(input.amount)) {
      blockers.push({ code: 'AMOUNT_MISMATCH', field: 'amount', message: "L'imponibile della versione non è la somma delle voci." });
    }
    blockers.push(...proposalVatBlockers(input));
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
