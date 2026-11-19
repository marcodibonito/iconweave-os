// Email dell'offerta (puntata 37): il testo che parte al cliente lo compone il codice dalla versione dell'offerta,
// deterministico, senza modelli (regola 1). Oggetto = oggetto della versione; testo = testo della versione, poi la riga
// «Offerta n. <versione> — <titolo della trattativa>», l'elenco delle voci (codice se c'è, descrizione, quantità e
// unità, importo unitario, importo di riga), il totale con la valuta e la validità. Gli importi si scrivono in italiano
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

/**
 * Compone oggetto e testo della email dell'offerta. Deterministico: la stessa versione dà sempre lo stesso testo.
 * Mancano oggetto, testo o righe, oppure il totale non è la somma delle righe ⇒ blocchi con il campo; il testo
 * composto oltre i tetti delle email in uscita ⇒ blocchi sul campo dell'email (`subject` o `body`).
 */
export function composeProposalEmail(input: ProposalMailInput, today?: string): ProposalMailResult {
  const blockers: ProposalMailBlocker[] = [];
  const subjectText = input.subject === null ? '' : canonicalSubject(input.subject);
  const bodyText = input.body === null ? '' : canonicalBody(input.body);
  if (subjectText === '') {
    blockers.push({ code: 'SUBJECT_MISSING', field: 'subject', message: "La versione non ha un oggetto: serve per la email. Crea una nuova versione con l'oggetto." });
  }
  if (bodyText.trim() === '') {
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
  if (blockers.length > 0) return { ok: false, blockers };

  const items = [...input.items].sort((a, b) => a.position - b.position);
  const lines = [
    bodyText,
    '',
    `Offerta n. ${input.version} — ${oneLine(input.opportunityTitle)}`,
    '',
    ...items.map((item, index) => proposalItemLine(item, index, input.currency)),
    '',
    `Totale: ${formatProposalAmountIt(input.amount, input.currency)}`,
    `Importi in ${input.currency}.`,
    ...(input.validUntil ? [`Offerta valida fino al ${formatDateIt(input.validUntil)}.`] : []),
  ];
  const subject = subjectText;
  const body = canonicalBody(lines.join('\n'));
  const issues = checkOutboundContent({ subject, body });
  if (issues.length > 0) {
    return { ok: false, blockers: issues.map((issue) => ({ code: issue.code, field: issue.field, message: `Email dell'offerta: ${issue.message}` })) };
  }
  return { ok: true, subject, body, contentHash: proposalContentHash(input) };
}
