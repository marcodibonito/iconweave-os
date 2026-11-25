// Riconciliazione delle rate delle fatture con i movimenti di banca e PayPal (puntata 57). Regole pure e deterministiche
// (regole 1 e 11: nessun modello): il codice propone gli abbinamenti e li ordina con un punteggio; nessun abbinamento si
// conferma da solo, la conferma è sempre del proprietario. Importi in centesimi interi (`bigint`), mai in virgola mobile;
// nessuna data di sistema: le date sono `AAAA-MM-GG` (giorno contabile) e la finestra si misura tra due giorni di
// calendario, quindi il fuso non entra nel calcolo. Nessun IBAN e nessuna partita IVA: solo nomi, numeri e causali.

import { amountToCents, centsToAmount } from './camt053-rules.js';
import { daysApart } from './internal-transfer-rules.js';

/** Distanza massima in giorni tra il movimento e la data della rata (pagata il, o scadenza): oltre non si propone (proposta). */
export const PAYMENT_MATCH_MAX_DAYS = 60;
/** Entro questi giorni la data «è vicina» (motivo del punteggio). */
export const PAYMENT_MATCH_NEAR_DAYS = 7;
/** Rate al più in una proposta multipla (un movimento con più rate). */
export const PAYMENT_MATCH_MAX_COMBINATION_SIZE = 5;
/**
 * Rate della stessa controparte considerate per le combinazioni di un movimento: le più vicine per data. Con 12 rate i
 * sottoinsiemi da 2 a 5 sono 1573, sotto il tetto qui sotto.
 */
export const PAYMENT_MATCH_MAX_COMBINATION_CANDIDATES = 12;
/** Sottoinsiemi esaminati al più per un movimento: oltre la ricerca si ferma e l'elenco lo dice (`truncated`). */
export const PAYMENT_MATCH_MAX_COMBINATIONS_PER_MOVEMENT = 2000;
/** Due proposte che condividono un movimento o una rata con punteggi a questa distanza o meno sono ambigue. */
export const PAYMENT_MATCH_AMBIGUITY_MARGIN = 10;
/** Movimenti e rate letti al più per le proposte (come i giroconti): oltre l'elenco lo dice (`truncated`). */
export const PAYMENT_MATCH_CANDIDATE_LIMIT = 5000;

export type MatchInvoiceDirection = 'issued' | 'received';
export type MatchDocumentType = 'invoice' | 'credit_note';

/** Movimento come lo leggono le regole della riconciliazione. */
export interface MatchMovement {
  id: string;
  accountId: string;
  bookingDate: string;
  /** Importo col segno, in euro, stringa decimale. */
  amount: string;
  currency: string;
  entryKind: 'transaction' | 'fee';
  /** Importo e valuta d'origine di un pagamento PayPal convertito (mai EUR), col segno. */
  originalAmount: string | null;
  originalCurrency: string | null;
  counterpartyName: string | null;
  remittance: string | null;
  /** Riferimento dell'operazione (per PayPal la «N. fattura pro-forma»). */
  transactionId: string | null;
  /**
   * Dettagli dell'operazione (la colonna lunga dei file CSV ed Excel, puntata 57 prompt 4): dentro c'è spesso la causale
   * vera, con l'ordinante e il numero della fattura. Facoltativi: assenti valgono null.
   */
  details?: string | null;
  inInternalTransfer: boolean;
  /** Già assegnato negli abbinamenti non annullati (positivo), nella valuta delle assegnazioni. */
  allocated: string;
  /** Valuta delle assegnazioni (una sola per movimento); null se non ce ne sono. */
  allocatedCurrency: string | null;
}

/** Rata come la leggono le regole della riconciliazione. */
export interface MatchInstallment {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  direction: MatchInvoiceDirection;
  documentType: MatchDocumentType;
  /** Cliente (emesse) o fornitore (ricevute). */
  counterpartyId: string | null;
  counterpartyName: string | null;
  amount: string;
  currency: string;
  status: 'paid' | 'not_paid' | 'reversed';
  paidOn: string | null;
  dueDate: string | null;
  removed: boolean;
  /** Il documento non è più presente in Fatture in Cloud (`missing_since` della fattura). */
  documentMissing: boolean;
  /**
   * Il documento è stornato: almeno una sua rata non rimossa è `reversed`. Lo dice Fatture in Cloud; il codice non lo
   * ricava mai da somiglianze tra note di credito e fatture (stesso cliente, stesso importo).
   */
  documentReversed: boolean;
  /** Già assegnato negli abbinamenti non annullati, nella valuta della rata. */
  allocated: string;
  /**
   * Data di emissione della fattura (`invoices.issue_date`, puntata 57 prompt 6): un movimento precedente non paga la
   * fattura, salvo che la citi. Facoltativa: assente vale null (nessun controllo).
   */
  issueDate?: string | null;
}

const abs = (value: bigint): bigint => (value < 0n ? -value : value);

/** Segno atteso del movimento: fattura emessa o nota di credito ricevuta ⇒ entrata (+1); il resto ⇒ uscita (−1). */
export function expectedMovementSign(direction: MatchInvoiceDirection, documentType: MatchDocumentType): 1 | -1 {
  return (direction === 'issued') === (documentType === 'invoice') ? 1 : -1;
}

/**
 * Importo del movimento confrontabile con una rata nella valuta `currency`, in centesimi positivi: in euro l'importo
 * del movimento; in un'altra valuta l'importo d'origine, se il movimento ha proprio quella valuta d'origine; altrimenti
 * null (non confrontabile).
 */
export function comparableCents(movement: Pick<MatchMovement, 'amount' | 'currency' | 'originalAmount' | 'originalCurrency'>, currency: string): bigint | null {
  if (movement.currency === currency) return abs(amountToCents(movement.amount));
  if (movement.originalCurrency === currency && movement.originalAmount !== null) return abs(amountToCents(movement.originalAmount));
  return null;
}

/** Importo confrontabile di un movimento verso una rata: valuta e verso coerenti, altrimenti null. */
export function comparableAmount(movement: MatchMovement, installment: Pick<MatchInstallment, 'currency' | 'direction' | 'documentType'>): string | null {
  const sign = amountToCents(movement.amount) > 0n ? 1 : -1;
  if (sign !== expectedMovementSign(installment.direction, installment.documentType)) return null;
  const cents = comparableCents(movement, installment.currency);
  return cents === null ? null : centsToAmount(cents);
}

/** Residuo del movimento nella valuta `currency`: confrontabile meno già assegnato; null se non confrontabile o già abbinato in un'altra valuta. */
export function movementResidualCents(movement: MatchMovement, currency: string): bigint | null {
  if (movement.allocatedCurrency !== null && movement.allocatedCurrency !== currency) return null;
  const comparable = comparableCents(movement, currency);
  if (comparable === null) return null;
  return comparable - amountToCents(movement.allocated);
}

/** Residuo della rata: importo meno già assegnato. */
export function installmentResidualCents(installment: Pick<MatchInstallment, 'amount' | 'allocated'>): bigint {
  return amountToCents(installment.amount) - amountToCents(installment.allocated);
}

/** Perché un movimento e una rata non si abbinano (copiati nei contratti). */
export const PAYMENT_MATCH_INVALID_REASONS = [
  'MOVEMENT_IS_FEE',
  'MOVEMENT_IN_TRANSFER',
  'INSTALLMENT_REMOVED',
  'INSTALLMENT_REVERSED',
  // la rata è già pagata in Fatture in Cloud: chiusa, non da riconciliare (Prompt 3)
  'INSTALLMENT_PAID_IN_FIC',
  // il documento è stornato (una sua rata è `reversed`): non è più da incassare né da pagare
  'DOCUMENT_REVERSED',
  // il documento non è più presente in Fatture in Cloud
  'DOCUMENT_MISSING',
  'DIRECTION_MISMATCH',
  'CURRENCY_MISMATCH',
  'SHAPE_INVALID',
  'DUPLICATE_PAIR',
  'MIXED_DIRECTIONS',
] as const;
export type PaymentMatchInvalidReason = (typeof PAYMENT_MATCH_INVALID_REASONS)[number];

/** Motivi per cui una rata non è aperta (sottoinsieme di `PAYMENT_MATCH_INVALID_REASONS`, nell'ordine di `installmentOpenBlockers`). */
export const INSTALLMENT_NOT_OPEN_REASONS = [
  'INSTALLMENT_REMOVED',
  'INSTALLMENT_REVERSED',
  'DOCUMENT_REVERSED',
  'INSTALLMENT_PAID_IN_FIC',
  'DOCUMENT_MISSING',
] as const satisfies readonly PaymentMatchInvalidReason[];
export type InstallmentNotOpenReason = (typeof INSTALLMENT_NOT_OPEN_REASONS)[number];

export type MatchInstallmentState = Pick<MatchInstallment, 'status' | 'removed' | 'documentMissing' | 'documentReversed'>;

/**
 * Perché una rata non è aperta, a prescindere dagli importi (vuoto ⇒ stato e documento la lasciano aprire): rimossa da
 * Fatture in Cloud; stornata lei; stornato il documento (una sua rata è stornata, e allora nessuna delle sue rate si
 * abbina); già pagata in Fatture in Cloud; documento non più presente. Una sola regola per proposte, abbinamento a mano,
 * lotti e situazioni; il guardiano del database (migrazione 0053) applica le stesse condizioni.
 */
export function installmentOpenBlockers(installment: MatchInstallmentState): InstallmentNotOpenReason[] {
  const reasons: InstallmentNotOpenReason[] = [];
  if (installment.removed) reasons.push('INSTALLMENT_REMOVED');
  if (installment.status === 'reversed') reasons.push('INSTALLMENT_REVERSED');
  else if (installment.documentReversed) reasons.push('DOCUMENT_REVERSED');
  if (installment.status === 'paid') reasons.push('INSTALLMENT_PAID_IN_FIC');
  if (installment.documentMissing) reasons.push('DOCUMENT_MISSING');
  return reasons;
}

/**
 * Rata aperta, cioè ancora da incassare o da pagare e quindi da riconciliare: stato `not_paid`, non rimossa né
 * stornata, documento ancora presente in Fatture in Cloud e non stornato (`installmentOpenBlockers` vuoto), importo
 * maggiore di zero e residuo (importo meno già assegnato) maggiore di zero. Solo le rate aperte si abbinano; gli
 * abbinamenti già confermati restano validi e si annullano come prima.
 */
export function isInstallmentOpen(installment: MatchInstallmentState & Pick<MatchInstallment, 'amount' | 'allocated'>): boolean {
  return installmentOpenBlockers(installment).length === 0 && amountToCents(installment.amount) > 0n && installmentResidualCents(installment) > 0n;
}

/**
 * Motivi per cui un movimento e una rata non si possono abbinare, a prescindere dagli importi (vuoto ⇒ ammessi). Un
 * residuo esaurito o un importo a zero li dicono i controlli degli importi (`checkPaymentMatch`).
 */
export function allocationBlockers(movement: MatchMovement, installment: MatchInstallment): PaymentMatchInvalidReason[] {
  const reasons: PaymentMatchInvalidReason[] = [];
  if (movement.entryKind !== 'transaction') reasons.push('MOVEMENT_IS_FEE');
  if (movement.inInternalTransfer) reasons.push('MOVEMENT_IN_TRANSFER');
  reasons.push(...installmentOpenBlockers(installment));
  const sign = amountToCents(movement.amount) > 0n ? 1 : -1;
  if (sign !== expectedMovementSign(installment.direction, installment.documentType)) reasons.push('DIRECTION_MISMATCH');
  if (comparableCents(movement, installment.currency) === null) reasons.push('CURRENCY_MISMATCH');
  else if (movement.allocatedCurrency !== null && movement.allocatedCurrency !== installment.currency) reasons.push('CURRENCY_MISMATCH');
  return reasons;
}

/** Problemi di un abbinamento chiesto (copiati nei contratti). */
export const PAYMENT_MATCH_ISSUE_KINDS = ['invalid', 'amount_too_high', 'residual_exceeded'] as const;

export interface PaymentMatchIssue {
  /** Indice dell'assegnazione (null: l'abbinamento nel suo insieme). */
  index: number | null;
  kind: (typeof PAYMENT_MATCH_ISSUE_KINDS)[number];
  /** Per `invalid`: il motivo; per gli importi: quale limite (movimento o rata). */
  reason: PaymentMatchInvalidReason | null;
  limit: 'movement' | 'installment' | null;
  /** Per gli importi: quanto resta (residuo) o il massimo, stringa decimale. */
  available: string | null;
}

export interface PaymentMatchAllocationInput {
  movement: MatchMovement;
  installment: MatchInstallment;
  /** Importo assegnato in centesimi, nella valuta della rata. */
  amountCents: bigint;
}

/**
 * Controlla un abbinamento chiesto: forma (un movimento e N rate o N movimenti e una rata, nessuna coppia ripetuta,
 * fatture nello stesso verso), coppie ammesse, importi positivi; per ogni movimento e ogni rata la somma delle
 * assegnazioni chieste non supera il totale (`amount_too_high`) né il residuo (`residual_exceeded`). Vuoto ⇒ ammesso.
 */
export function checkPaymentMatch(allocations: readonly PaymentMatchAllocationInput[]): PaymentMatchIssue[] {
  const issues: PaymentMatchIssue[] = [];
  const invalid = (index: number | null, reason: PaymentMatchInvalidReason) => issues.push({ index, kind: 'invalid', reason, limit: null, available: null });
  if (allocations.length === 0) {
    invalid(null, 'SHAPE_INVALID');
    return issues;
  }
  const movementIds = new Set(allocations.map((a) => a.movement.id));
  const installmentIds = new Set(allocations.map((a) => a.installment.id));
  if (movementIds.size > 1 && installmentIds.size > 1) invalid(null, 'SHAPE_INVALID');
  if (new Set(allocations.map((a) => a.installment.direction)).size > 1) invalid(null, 'MIXED_DIRECTIONS');
  const seen = new Set<string>();
  allocations.forEach((allocation, index) => {
    const pair = `${allocation.movement.id}|${allocation.installment.id}`;
    if (seen.has(pair)) invalid(index, 'DUPLICATE_PAIR');
    seen.add(pair);
    for (const reason of allocationBlockers(allocation.movement, allocation.installment)) invalid(index, reason);
  });
  if (issues.length > 0) return issues;
  // somme per movimento e per rata, nell'ordine delle assegnazioni: l'indice segnalato è quello che supera il limite
  const movementUsed = new Map<string, bigint>();
  const installmentUsed = new Map<string, bigint>();
  allocations.forEach((allocation, index) => {
    const { movement, installment, amountCents } = allocation;
    const currency = installment.currency;
    const comparable = comparableCents(movement, currency) ?? 0n;
    const movementTotal = (movementUsed.get(movement.id) ?? 0n) + amountCents;
    movementUsed.set(movement.id, movementTotal);
    const installmentTotal = (installmentUsed.get(installment.id) ?? 0n) + amountCents;
    installmentUsed.set(installment.id, installmentTotal);
    const amount = amountToCents(installment.amount);
    if (movementTotal > comparable) {
      issues.push({ index, kind: 'amount_too_high', reason: null, limit: 'movement', available: centsToAmount(comparable) });
    } else if (movementTotal > comparable - amountToCents(movement.allocated)) {
      issues.push({ index, kind: 'residual_exceeded', reason: null, limit: 'movement', available: centsToAmount(comparable - amountToCents(movement.allocated)) });
    }
    if (installmentTotal > amount) {
      issues.push({ index, kind: 'amount_too_high', reason: null, limit: 'installment', available: centsToAmount(amount) });
    } else if (installmentTotal > installmentResidualCents(installment)) {
      issues.push({ index, kind: 'residual_exceeded', reason: null, limit: 'installment', available: centsToAmount(installmentResidualCents(installment)) });
    }
  });
  return issues;
}

// ---------------------------------------------------------------------------------------------------------------
// Nomi e numeri
// ---------------------------------------------------------------------------------------------------------------

/** Forme societarie e parole vuote tolte dai nomi prima del confronto. */
export const PAYMENT_MATCH_NAME_STOPWORDS: ReadonlySet<string> = new Set([
  'srl', 'srls', 'spa', 'sapa', 'sas', 'snc', 'ss', 'scarl', 'scrl', 'scpa', 'coop', 'soc', 'societa', 'unipersonale',
  'ltd', 'limited', 'llc', 'llp', 'inc', 'corp', 'corporation', 'co', 'company', 'gmbh', 'ag', 'kg', 'bv', 'nv', 'sa',
  'sarl', 'sl', 'slu', 'plc', 'oy', 'ab', 'as', 'aps', 'pte', 'pty', 'di', 'de', 'del', 'della', 'e', 'and', 'the',
  'of', 'la', 'il', 'lo', 'le', 'dei', 'des', 'du',
]);

/**
 * Parole di un nome per il confronto: minuscole, senza accenti, i punti tolti (così «S.r.l.» diventa «srl»), il resto
 * della punteggiatura come spazio; tolte forme societarie, parole vuote e lettere isolate.
 */
export function nameTokens(value: string | null): string[] {
  if (value === null) return [];
  const plain = value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (plain === '') return [];
  const tokens = plain.split(' ').filter((token) => token.length > 1 && !PAYMENT_MATCH_NAME_STOPWORDS.has(token));
  return [...new Set(tokens)];
}

/** Somiglianza di due nomi da 0 a 100: coefficiente di Dice sulle parole (`nameTokens`), arrotondato per difetto. */
export function nameSimilarity(a: string | null, b: string | null): number {
  const left = nameTokens(a);
  const right = new Set(nameTokens(b));
  if (left.length === 0 || right.size === 0) return 0;
  const common = left.filter((token) => right.has(token)).length;
  return Math.floor((200 * common) / (left.length + right.size));
}

/** Parole che annunciano un numero di fattura breve («fatt. 12», «n. 3»). */
const INVOICE_WORDS: ReadonlySet<string> = new Set(['fattura', 'fatture', 'fatt', 'fat', 'ft', 'fa', 'invoice', 'inv', 'n', 'nr', 'num', 'no', 'numero', 'rif']);

/** Numero di fattura normalizzato: minuscolo, senza spazi; per un numero di sole cifre senza zeri in testa. */
export function invoiceNumberKey(number: string): string {
  const compact = number.toLowerCase().replace(/\s+/g, '');
  return /^\d+$/.test(compact) ? compact.replace(/^0+(?=\d)/, '') : compact;
}

const textTokens = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[\s,;:()[\]{}"'#]+/)
    .map((token) => token.replace(/^[.\-]+|[.\-]+$/g, ''))
    .filter((token) => token !== '');

/**
 * Il numero della fattura compare come parola intera nel testo (causale o riferimento). Un numero di sole cifre è
 * confrontato senza zeri in testa e, se ha meno di 3 cifre, conta solo dopo una parola come «fattura», «ft», «n.».
 */
export function invoiceNumberInText(number: string, text: string | null): boolean {
  if (text === null) return false;
  const key = invoiceNumberKey(number);
  if (key === '') return false;
  const numeric = /^\d+$/.test(key);
  const tokens = textTokens(text);
  return tokens.some((token, index) => {
    const candidate = numeric && /^\d+$/.test(token) ? token.replace(/^0+(?=\d)/, '') : token;
    if (candidate !== key) return false;
    if (!numeric || key.length >= 3) return true;
    const previous = tokens[index - 1];
    return previous !== undefined && INVOICE_WORDS.has(previous);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Fatture citate nel testo del movimento (puntata 57, prompt 6)
// ---------------------------------------------------------------------------------------------------------------

/** Cifre al più di un numero di fattura citato: oltre è un codice (COD.DISP., CRO, TRN, IBAN). */
export const INVOICE_CITATION_MAX_DIGITS = 8;
/** Un intervallo «38-39» vale come elenco solo se il secondo è maggiore e la distanza è al più questa. */
export const INVOICE_CITATION_MAX_RANGE = 10;
/** Numeri al più in un elenco dopo la stessa parola («FT 38, 39 e 40»). */
export const INVOICE_CITATION_MAX_LIST = 10;

/**
 * Parole di fattura «forti»: annunciano sempre un numero di fattura (FT, FT., Fatt, Fatt., Fat, Fat., Fattura, Fatture,
 * Invoice; anche seguite da «n.», «nr», «num», «numero», «no»: «Fatt.n.», «Ft n.»).
 */
const STRONG_INVOICE_WORDS: ReadonlySet<string> = new Set(['fattura', 'fatture', 'fatt', 'fat', 'ft', 'invoice']);
/** Parole che dopo una parola forte dicono «numero» («Fatt. n. 38», «Ft nr 38»). */
const NUMBER_WORDS: ReadonlySet<string> = new Set(['n', 'nr', 'num', 'numero', 'no']);
/**
 * Parole «deboli»: «n.», «nr», «num», «numero», «rif» da sole precedono anche numeri che non sono fatture («N. 5 rate»,
 * «Rif. 123456», «Via Roma n. 5»). Contano solo con le restrizioni di `citedInvoices`.
 */
const WEAK_INVOICE_WORDS: ReadonlySet<string> = new Set(['n', 'nr', 'num', 'numero', 'rif']);
/**
 * Parole che prima di una parola debole dicono che il numero è di altro: un indirizzo, un telefono, un altro documento
 * («ordine n. 45», «contratto n. 12», «DDT n. 5», «prot. n. 7»). La parola debole allora non cita una fattura.
 */
const NOT_INVOICE_CONTEXT: ReadonlySet<string> = new Set([
  'via', 'viale', 'piazza', 'piazzale', 'corso', 'largo', 'vicolo', 'strada', 'contrada', 'localita', 'loc', 'civico',
  'tel', 'telefono', 'cell', 'cellulare', 'fax', 'cap', 'prot', 'protocollo', 'ordine', 'ord', 'ddt', 'bolla', 'contratto',
  'pratica', 'preventivo', 'offerta', 'polizza', 'rata', 'rate', 'cliente', 'cod', 'codice', 'conto', 'cc', 'pos', 'carta',
  'mandato', 'sdd', 'bolletta', 'ticket', 'matricola', 'targa', 'iscrizione', 'tessera', 'utenza', 'pod', 'pdr', 'cro', 'trn',
]);
/** Parole dopo un numero che lo rendono una quantità («n. 5 rate», «n. 3 fatture», «e 2 mesi»): non è una fattura. */
const QUANTITY_WORDS: ReadonlySet<string> = new Set([
  'rata', 'rate', 'mese', 'mesi', 'giorno', 'giorni', 'gg', 'ore', 'anno', 'anni', 'settimana', 'settimane', 'pezzi', 'pz',
  'bonifici', 'bonifico', 'fattura', 'fatture', 'volte', 'unita', 'persone', 'notti', 'copie', 'licenze', 'utenti', 'quote',
  'canoni', 'mensilita', 'ricevute', 'pagamenti', 'acconti', 'abbonamenti',
]);
/** Parole e segni d'importo dopo un numero («n. 50 euro», «38 €»): è un importo, non una fattura. */
const CURRENCY_WORDS: ReadonlySet<string> = new Set(['eur', 'euro', 'euri', '€', 'usd', '$', 'gbp', '£', 'chf']);

export type InvoiceCitationStrength = 'strong' | 'weak';

/** Una fattura citata: il numero (senza zeri in testa), l'anno se scritto (38/2026), la forza della parola che la annuncia. */
export interface InvoiceCitation {
  number: string;
  year: number | null;
  /** `strong` dopo FT, Fatt., Fattura…; `weak` dopo «n.», «nr», «num», «rif» da soli. */
  strength: InvoiceCitationStrength;
}

type Token = { kind: 'word' | 'digits' | 'space' | 'mark'; value: string };

/** Testo in gettoni: parole (lettere senza accenti), cifre, spazi, segni uno per uno. */
function citationTokens(text: string): Token[] {
  const plain = text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const tokens: Token[] = [];
  for (const match of plain.matchAll(/[a-z]+|\d+|\s+|[^a-z\d\s]/g)) {
    const value = match[0];
    const kind: Token['kind'] = /^[a-z]/.test(value) ? 'word' : /^\d/.test(value) ? 'digits' : /^\s/.test(value) ? 'space' : 'mark';
    tokens.push({ kind, value });
  }
  return tokens;
}

/** Segni ammessi tra la parola e il numero («FT.38», «FT/38», «FT-38», «n°38», «Fatt.: 38», «nr#38»). */
const BETWEEN_MARKS: ReadonlySet<string> = new Set(['.', ':', '/', '-', '°', 'º', '#', '_']);
const isYear = (value: string): boolean => value.length === 4 && Number(value) >= 2000 && Number(value) <= 2099;
const at = (tokens: readonly Token[], index: number): Token | undefined => tokens[index];
const isDigits = (token: Token | undefined, value?: string): token is Token => token !== undefined && token.kind === 'digits' && (value === undefined || token.value === value);
const isMark = (token: Token | undefined, marks: string): boolean => token !== undefined && token.kind === 'mark' && marks.includes(token.value);

/** Primo gettone dopo gli spazi, a partire da `index`. */
function skipSpaces(tokens: readonly Token[], index: number): number {
  let i = index;
  while (at(tokens, i)?.kind === 'space') i += 1;
  return i;
}

/** Dopo il numero c'è un importo o una quantità («38 €», «5 rate», «22%»)? */
function amountOrQuantityAfter(tokens: readonly Token[], index: number): boolean {
  const next = at(tokens, skipSpaces(tokens, index));
  if (next === undefined) return false;
  if (next.kind === 'mark') return CURRENCY_WORDS.has(next.value) || next.value === '%';
  return next.kind === 'word' && (CURRENCY_WORDS.has(next.value) || QUANTITY_WORDS.has(next.value));
}

/**
 * Legge un numero di fattura a partire dal gettone di cifre `index`. Null se non lo è: oltre
 * `INVOICE_CITATION_MAX_DIGITS` cifre (un codice), attaccato a lettere (38AB), seguito da decimali o migliaia (38,50,
 * 4.880), una data (04/09/2025, 04-09-2025, 04.09.2025), una percentuale; con `strict` anche se segue un importo o una
 * quantità. «38/2026» o «38-2026» danno 38 con l'anno; «38-39» l'intervallo se il secondo è maggiore e vicino.
 */
function readCitedNumber(tokens: readonly Token[], index: number, strict: boolean): { numbers: Array<{ number: string; year: number | null }>; end: number } | null {
  const first = at(tokens, index);
  if (!isDigits(first) || first.value.length > INVOICE_CITATION_MAX_DIGITS) return null;
  const value = Number(first.value);
  if (value === 0) return null;
  const next = at(tokens, index + 1);
  if (next?.kind === 'word') return null;
  if (isMark(next, '.,') && isDigits(at(tokens, index + 2))) return null;
  if (isMark(next, '%')) return null;
  let end = index + 1;
  let numbers: Array<{ number: string; year: number | null }> = [{ number: String(value), year: null }];
  if (isMark(next, '/-') && isDigits(at(tokens, index + 2))) {
    const second = at(tokens, index + 2) as Token;
    // tre parti (04/09/2025, 04-09-2025): una data, non una fattura
    if (isMark(at(tokens, index + 3), '/-.') && isDigits(at(tokens, index + 4))) return null;
    if (at(tokens, index + 3)?.kind === 'word') return null;
    end = index + 3;
    const secondValue = Number(second.value);
    if (isYear(second.value)) numbers = [{ number: String(value), year: secondValue }];
    // anno e numero («FT 2026/15», come i numeri di Fatture in Cloud «2026/15»)
    else if (isYear(first.value) && second.value.length <= INVOICE_CITATION_MAX_DIGITS && secondValue > 0) numbers = [{ number: String(secondValue), year: value }];
    else if (next?.value === '-' && second.value.length <= INVOICE_CITATION_MAX_DIGITS && secondValue > value && secondValue - value <= INVOICE_CITATION_MAX_RANGE) {
      numbers = [];
      for (let n = value; n <= secondValue; n += 1) numbers.push({ number: String(n), year: null });
    }
  }
  if (strict && amountOrQuantityAfter(tokens, end)) return null;
  return { numbers, end };
}

/** Fino a `max` parole prima del gettone `index`, dalla più vicina; si ferma a cifre, virgole, punti e virgola, a capo. */
function wordsBefore(tokens: readonly Token[], index: number, max: number): string[] {
  const words: string[] = [];
  for (let i = index - 1; i >= 0 && words.length < max; i -= 1) {
    const token = tokens[i] as Token;
    if (token.kind === 'word') words.push(token.value);
    else if (token.kind === 'digits' || (token.kind === 'mark' && ',;'.includes(token.value)) || (token.kind === 'space' && token.value.includes('\n'))) break;
  }
  return words;
}

/** Parole d'indirizzo: fino a quattro parole prima di «n.» dicono un numero civico («Via Giuseppe Verdi n. 5»). */
const ADDRESS_WORDS: ReadonlySet<string> = new Set(['via', 'viale', 'piazza', 'piazzale', 'corso', 'largo', 'vicolo', 'strada', 'contrada', 'localita', 'loc', 'borgo', 'frazione']);

/**
 * Fatture citate nel testo (causale e dettagli dell'operazione insieme), nell'ordine in cui compaiono, una volta sola
 * (numero e anno; vale la forza maggiore). Regola pura e ripetibile, nessun modello.
 *
 * Una citazione è un numero che segue una parola di fattura, anche attaccata (FT38, FT.38, FT/38, FT-38, n.38): con al
 * più 3 segni tra loro (`.`, `:`, `/`, `-`, `°`, `#`) e spazi.
 * - Parole forti (`strong`): FT, Fatt, Fat, Fattura, Fatture, Invoice, anche con il punto e seguite da «n.», «nr»,
 *   «num», «numero», «no» (Fatt.n. 38, Ft n. 38). Dopo il primo numero valgono gli elenchi («FT 38 e 39», «FT 38, 39»,
 *   «FT 38 + 39») e gli intervalli brevi («FT 38-39», se il secondo è maggiore e dista al più
 *   `INVOICE_CITATION_MAX_RANGE`); «38/2026» e «38-2026» valgono come 38 con l'anno, e così «2026/38» (anno e numero,
 *   come i numeri di Fatture in Cloud).
 * - Parole deboli (`weak`): «n.», «nr», «num», «numero», «rif» da sole. Contano solo se non c'è prima una parola di
 *   indirizzo, telefono o di un altro documento (via, civico, tel, ordine, contratto, DDT, prot., rata, cod., CRO…) e se
 *   dopo il numero non c'è un importo o una quantità (euro, €, %, rate, mesi, fatture…): «Via Roma n. 5», «N. 5 rate»,
 *   «ordine n. 45» non citano fatture. «Rif. 123456» resta una citazione debole: conta solo se una fattura della
 *   controparte ha davvero quel numero (`paymentMatchExclusion`), e non rende mai una proposta «da scegliere».
 * Non contano mai: le date (04/09/2025, 04.09.2025), gli importi (38,50, 4.880,00), i codici lunghi (oltre
 * `INVOICE_CITATION_MAX_DIGITS` cifre: COD.DISP., CRO, TRN, IBAN), i numeri attaccati a lettere, lo zero e i numeri non
 * preceduti da una parola di fattura.
 */
export function citedInvoices(text: string | null): InvoiceCitation[] {
  if (text === null || text.trim() === '') return [];
  const tokens = citationTokens(text);
  const found = new Map<string, InvoiceCitation>();
  const add = (number: string, year: number | null, strength: InvoiceCitationStrength) => {
    const key = `${number}|${year ?? ''}`;
    const current = found.get(key);
    if (current === undefined) found.set(key, { number, year, strength });
    else if (strength === 'strong') current.strength = 'strong';
  };
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i] as Token;
    if (token.kind !== 'word') continue;
    // una parola attaccata a cifre prima di sé (AB12FT) fa parte di un codice
    if (isDigits(at(tokens, i - 1))) continue;
    const strong = STRONG_INVOICE_WORDS.has(token.value);
    const weak = !strong && WEAK_INVOICE_WORDS.has(token.value);
    if (!strong && !weak) continue;
    if (weak) {
      const before = wordsBefore(tokens, i, 4);
      const nearest = before[0];
      if (nearest !== undefined && (NOT_INVOICE_CONTEXT.has(nearest) || STRONG_INVOICE_WORDS.has(nearest))) continue;
      if (before.some((word) => ADDRESS_WORDS.has(word))) continue;
    }
    let j = i + 1;
    let marks = 0;
    const skipBetween = () => {
      while (j < tokens.length) {
        const current = tokens[j] as Token;
        if (current.kind === 'space') j += 1;
        else if (current.kind === 'mark' && BETWEEN_MARKS.has(current.value) && marks < 3) {
          marks += 1;
          j += 1;
        } else break;
      }
    };
    skipBetween();
    if (strong && at(tokens, j)?.kind === 'word' && NUMBER_WORDS.has((tokens[j] as Token).value)) {
      j += 1;
      marks = 0;
      skipBetween();
    }
    const strength: InvoiceCitationStrength = strong ? 'strong' : 'weak';
    const read = readCitedNumber(tokens, j, weak);
    if (read === null) continue;
    for (const item of read.numbers) add(item.number, item.year, strength);
    // elenco: «38, 39», «38 e 39», «38 + 39», «38 & 39», con le restrizioni delle parole deboli
    let end = read.end;
    for (let listed = 1; listed < INVOICE_CITATION_MAX_LIST; listed += 1) {
      let k = skipSpaces(tokens, end);
      const joiner = at(tokens, k);
      if (joiner === undefined) break;
      const isJoiner = (joiner.kind === 'mark' && ',+&'.includes(joiner.value)) || (joiner.kind === 'word' && (joiner.value === 'e' || joiner.value === 'and'));
      if (!isJoiner) break;
      k = skipSpaces(tokens, k + 1);
      const more = readCitedNumber(tokens, k, true);
      if (more === null) break;
      for (const item of more.numbers) add(item.number, item.year, strength);
      end = more.end;
    }
    i = end - 1;
  }
  return [...found.values()];
}

/** Numeri delle fatture citate nel testo (senza zeri in testa), una volta sola, nell'ordine in cui compaiono. */
export function citedInvoiceNumbers(text: string | null): string[] {
  return [...new Set(citedInvoices(text).map((citation) => citation.number))];
}

/** Testo del movimento in cui si cercano le fatture citate: causale e dettagli dell'operazione insieme. */
export function movementCitationText(movement: Pick<MatchMovement, 'remittance' | 'details'>): string | null {
  const parts = [movement.remittance, movement.details ?? null].filter((part): part is string => part !== null && part.trim() !== '');
  return parts.length === 0 ? null : parts.join('\n');
}

/** Fatture citate nella causale e nei dettagli del movimento. */
export function movementCitations(movement: Pick<MatchMovement, 'remittance' | 'details'>): InvoiceCitation[] {
  return citedInvoices(movementCitationText(movement));
}

/**
 * Numero di una fattura come si confronta con una citazione: le cifre del numero senza zeri in testa («38», «0038»,
 * «38/2026», «FPR 38/26» ⇒ «38»; «2026/38» ⇒ «38») e l'anno se il numero lo scrive in quattro cifre; null se il numero
 * non ha cifre o ne ha più di `INVOICE_CITATION_MAX_DIGITS`.
 */
export function invoiceCitationKey(invoiceNumber: string): { number: string; year: number | null } | null {
  const groups = invoiceNumber.match(/\d+/g);
  if (groups === null) return null;
  const [a, b] = groups;
  let main = a as string;
  let year: number | null = null;
  if (b !== undefined && isYear(main) && !isYear(b)) {
    year = Number(main);
    main = b;
  } else if (b !== undefined && isYear(b)) year = Number(b);
  if (main.length > INVOICE_CITATION_MAX_DIGITS || Number(main) === 0) return null;
  return { number: String(Number(main)), year };
}

/** Una fattura è citata: stesso numero e, se la citazione dice l'anno, stesso anno (dall'emissione, o dal numero). */
export function invoiceIsCited(invoice: { invoiceNumber: string; issueDate?: string | null }, citations: readonly InvoiceCitation[]): boolean {
  if (citations.length === 0) return false;
  const key = invoiceCitationKey(invoice.invoiceNumber);
  if (key === null) return false;
  const year = invoice.issueDate ? Number(invoice.issueDate.slice(0, 4)) : key.year;
  return citations.some((citation) => citation.number === key.number && (citation.year === null || year === null || citation.year === year));
}

/**
 * La controparte di una fattura è riconosciuta nel movimento: nome simile a quello del movimento (somiglianza almeno 50)
 * o tutte le sue parole nella causale e nei dettagli. Solo per dirlo nella scheda, mai per decidere.
 */
export function counterpartyNamedInMovement(movement: Pick<MatchMovement, 'counterpartyName' | 'remittance' | 'details'>, name: string | null): boolean {
  if (name === null) return false;
  if (nameSimilarity(movement.counterpartyName, name) >= 50) return true;
  const wanted = nameTokens(name);
  const texts = new Set([...nameTokens(movement.remittance), ...nameTokens(movement.details ?? null)]);
  return wanted.length > 0 && wanted.every((token) => texts.has(token));
}

/** Fattura come la leggono le regole delle citazioni (anche chiusa: serve a sapere se il numero citato esiste). */
export interface MatchInvoice {
  invoiceId: string;
  invoiceNumber: string;
  direction: MatchInvoiceDirection;
  documentType: MatchDocumentType;
  counterpartyId: string | null;
  issueDate: string | null;
}

/** Perché una proposta che avrebbe lo stesso importo non nasce (copiati nei contratti). */
export const PAYMENT_MATCH_EXCLUSION_REASONS = [
  // il movimento cita una fattura della stessa controparte nel verso giusto, e nessuna rata della proposta è sua
  'CITES_OTHER_INVOICE',
  // il movimento è precedente all'emissione della fattura, e non la cita (un acconto la cita)
  'BEFORE_ISSUE_DATE',
] as const;
export type PaymentMatchExclusionReason = (typeof PAYMENT_MATCH_EXCLUSION_REASONS)[number];

/** Avvisi dell'abbinamento a mano (che si fa comunque: la scelta è del proprietario). Stessi codici delle esclusioni. */
export type PaymentMatchWarning = PaymentMatchExclusionReason;

export interface PaymentMatchCitationVerdict {
  /** La proposta non nasce, con il motivo; null se nasce. */
  exclusion: PaymentMatchExclusionReason | null;
  /** Il movimento cita (con una parola forte) una fattura che non c'è tra quelle della controparte: al più «da scegliere». */
  citedNotFound: boolean;
  /** Almeno una rata della proposta è di una fattura citata. */
  cited: boolean;
}

/**
 * Le citazioni del movimento contro una proposta (o un abbinamento a mano) con le sue rate. Le fatture conosciute
 * `invoices` sono quelle della controparte, anche chiuse in Fatture in Cloud; contano solo quelle della stessa
 * controparte delle rate (o le fatture delle rate stesse) e nel verso del movimento.
 * - Il movimento cita almeno una fattura, nessuna rata è di una fattura citata e una fattura citata esiste tra quelle
 *   della controparte ⇒ `CITES_OTHER_INVOICE`: paga quella, non questa.
 * - Cita, nessuna rata è citata e nessuna fattura citata esiste ⇒ nasce, ma se la citazione è forte resta al più «da
 *   scegliere» (`citedNotFound`): il numero non torna con le fatture conosciute. Una citazione debole non trovata non
 *   conta (probabilmente non era una fattura).
 * - Altrimenti, una rata di una fattura emessa dopo il giorno del movimento e non citata ⇒ `BEFORE_ISSUE_DATE` (un
 *   pagamento non precede la fattura, salvo un acconto che la cita).
 */
export function paymentMatchCitationVerdict(
  movement: Pick<MatchMovement, 'amount' | 'bookingDate'>,
  installments: ReadonlyArray<Pick<MatchInstallment, 'invoiceId' | 'invoiceNumber' | 'direction' | 'documentType' | 'counterpartyId' | 'issueDate'>>,
  citations: readonly InvoiceCitation[],
  invoices: readonly MatchInvoice[],
): PaymentMatchCitationVerdict {
  const cited = installments.some((installment) => invoiceIsCited(installment, citations));
  if (citations.length > 0 && !cited) {
    const sign = amountToCents(movement.amount) > 0n ? 1 : -1;
    const counterparties = new Set(installments.map((installment) => installment.counterpartyId).filter((id): id is string => id !== null));
    const own = new Set(installments.map((installment) => installment.invoiceId));
    const known = invoices.filter(
      (invoice) =>
        ((invoice.counterpartyId !== null && counterparties.has(invoice.counterpartyId)) || own.has(invoice.invoiceId)) &&
        expectedMovementSign(invoice.direction, invoice.documentType) === sign,
    );
    if (known.some((invoice) => invoiceIsCited(invoice, citations))) return { exclusion: 'CITES_OTHER_INVOICE', citedNotFound: false, cited };
    const citedNotFound = citations.some((citation) => citation.strength === 'strong');
    const before = installments.some((installment) => isBeforeIssue(movement, installment, citations));
    return { exclusion: before ? 'BEFORE_ISSUE_DATE' : null, citedNotFound, cited };
  }
  const before = installments.some((installment) => isBeforeIssue(movement, installment, citations));
  return { exclusion: before ? 'BEFORE_ISSUE_DATE' : null, citedNotFound: false, cited };
}

function isBeforeIssue(
  movement: Pick<MatchMovement, 'bookingDate'>,
  installment: Pick<MatchInstallment, 'invoiceNumber' | 'issueDate'>,
  citations: readonly InvoiceCitation[],
): boolean {
  const issueDate = installment.issueDate ?? null;
  return issueDate !== null && movement.bookingDate < issueDate && !invoiceIsCited(installment, citations);
}

/**
 * Avvisi della conferma di un abbinamento a mano tra un movimento e una rata (l'abbinamento si fa comunque): il
 * movimento cita un'altra fattura (anche una che non c'è tra quelle conosciute, con una parola forte), o precede
 * l'emissione della fattura senza citarla.
 */
export function paymentMatchWarnings(
  movement: Pick<MatchMovement, 'amount' | 'bookingDate' | 'remittance' | 'details'>,
  installment: Pick<MatchInstallment, 'invoiceId' | 'invoiceNumber' | 'direction' | 'documentType' | 'counterpartyId' | 'issueDate'>,
  invoices: readonly MatchInvoice[],
): PaymentMatchWarning[] {
  const citations = movementCitations(movement);
  const verdict = paymentMatchCitationVerdict(movement, [installment], citations, invoices);
  const warnings: PaymentMatchWarning[] = [];
  if (verdict.exclusion === 'CITES_OTHER_INVOICE' || verdict.citedNotFound) warnings.push('CITES_OTHER_INVOICE');
  if (isBeforeIssue(movement, installment, citations)) warnings.push('BEFORE_ISSUE_DATE');
  return warnings;
}

// ---------------------------------------------------------------------------------------------------------------
// Punteggio
// ---------------------------------------------------------------------------------------------------------------

/** Motivi del punteggio (copiati nei contratti): perché il codice propone l'abbinamento. */
export const PAYMENT_MATCH_SCORE_REASONS = [
  'SAME_DAY',
  'NEAR_PAYMENT_DATE',
  'NEAR_DUE_DATE',
  'NAME_MATCH',
  'NAME_PARTIAL',
  'NAME_IN_REMITTANCE',
  'INVOICE_NUMBER',
] as const;
export type PaymentMatchScoreReason = (typeof PAYMENT_MATCH_SCORE_REASONS)[number];

export type PaymentMatchDateBasis = 'paid_on' | 'due_date';

/** Data della rata con cui si confronta il movimento: pagata il, se c'è, altrimenti la scadenza; null se nessuna. */
export function installmentReferenceDate(installment: Pick<MatchInstallment, 'paidOn' | 'dueDate'>): { date: string; basis: PaymentMatchDateBasis } | null {
  if (installment.paidOn !== null) return { date: installment.paidOn, basis: 'paid_on' };
  if (installment.dueDate !== null) return { date: installment.dueDate, basis: 'due_date' };
  return null;
}

/**
 * Punteggio di un movimento con una o più rate (della stessa controparte), solo per ordinare: mai per confermare.
 * - Data (fino a 30): 30 meno la metà dei giorni (per difetto) dalla data della rata più lontana; `SAME_DAY` a zero
 *   giorni, `NEAR_PAYMENT_DATE` o `NEAR_DUE_DATE` entro `PAYMENT_MATCH_NEAR_DAYS`.
 * - Nome (fino a 40): somiglianza tra la controparte del movimento e il cliente o fornitore ≥ 80 ⇒ +40 (`NAME_MATCH`),
 *   ≥ 50 ⇒ +20 (`NAME_PARTIAL`); altrimenti, se tutte le parole del nome compaiono nella causale e nei dettagli
 *   dell'operazione presi insieme, +20 (`NAME_IN_REMITTANCE`).
 * - Numero (30): il numero di una delle fatture nella causale, nel riferimento o nei dettagli dell'operazione del
 *   movimento (`INVOICE_NUMBER`), con la regola di `invoiceNumberInText` su ciascun testo, oppure una fattura citata
 *   nella causale e nei dettagli (`citedInvoices`: anche attaccata, «FT38»).
 * Numero e nome trovati nei dettagli valgono come riscontro sul documento anche per il grado «sicura»
 * (`PAYMENT_MATCH_DOCUMENT_EVIDENCE`), come quelli della causale.
 */
export function scorePaymentMatch(movement: MatchMovement, installments: readonly MatchInstallment[]): { score: number; reasons: PaymentMatchScoreReason[]; daysApart: number } {
  const reasons: PaymentMatchScoreReason[] = [];
  const dated = installments.map((installment) => {
    const reference = installmentReferenceDate(installment);
    return reference === null ? null : { days: daysApart(movement.bookingDate, reference.date), basis: reference.basis };
  });
  const worst = dated.reduce<{ days: number; basis: PaymentMatchDateBasis } | null>(
    (current, item) => (item === null ? current : current === null || item.days > current.days ? item : current),
    null,
  );
  const days = worst?.days ?? PAYMENT_MATCH_MAX_DAYS;
  let score = Math.max(0, 30 - Math.floor(days / 2));
  if (worst !== null) {
    if (worst.days === 0) reasons.push('SAME_DAY');
    else if (worst.days <= PAYMENT_MATCH_NEAR_DAYS) reasons.push(dated.every((item) => item?.basis === 'paid_on') ? 'NEAR_PAYMENT_DATE' : 'NEAR_DUE_DATE');
  }
  const counterparty = installments[0]?.counterpartyName ?? null;
  const similarity = nameSimilarity(movement.counterpartyName, counterparty);
  if (similarity >= 80) {
    score += 40;
    reasons.push('NAME_MATCH');
  } else if (similarity >= 50) {
    score += 20;
    reasons.push('NAME_PARTIAL');
  } else {
    const wanted = nameTokens(counterparty);
    const texts = new Set([...nameTokens(movement.remittance), ...nameTokens(movement.details ?? null)]);
    if (wanted.length > 0 && wanted.every((token) => texts.has(token))) {
      score += 20;
      reasons.push('NAME_IN_REMITTANCE');
    }
  }
  const numberTexts = [movement.remittance, movement.transactionId, movement.details ?? null];
  const citations = movementCitations(movement);
  if (installments.some((installment) => numberTexts.some((text) => invoiceNumberInText(installment.invoiceNumber, text)) || invoiceIsCited(installment, citations))) {
    score += 30;
    reasons.push('INVOICE_NUMBER');
  }
  return { score, reasons, daysApart: days };
}

// ---------------------------------------------------------------------------------------------------------------
// Proposte
// ---------------------------------------------------------------------------------------------------------------

/** Chiave di una proposta (e del suo scarto): movimento e rate in ordine crescente. */
export function paymentMatchProposalKey(movementId: string, installmentIds: readonly string[]): string {
  return `${movementId}:${[...installmentIds].sort().join(',')}`;
}

export interface PaymentMatchProposalLine {
  installment: MatchInstallment;
  /** Importo proposto: il residuo della rata, nella sua valuta. */
  amount: string;
  daysApart: number | null;
  dateBasis: PaymentMatchDateBasis | null;
}

export interface PaymentMatchProposal {
  key: string;
  kind: 'single' | 'combination';
  movement: MatchMovement;
  lines: PaymentMatchProposalLine[];
  /** Valuta delle rate (e del confronto). */
  currency: string;
  /** Somma proposta, uguale al residuo del movimento nella valuta delle rate. */
  amount: string;
  daysApart: number;
  score: number;
  scoreReasons: PaymentMatchScoreReason[];
  /** Un'altra proposta con lo stesso movimento o una stessa rata ha un punteggio vicino: va scelta a mano. */
  ambiguous: boolean;
  /** Grado della proposta (`paymentMatchConfidence`): solo per ordinare ed evidenziare, mai una conferma. */
  confidence: PaymentMatchConfidence;
  /** Perché non è sicura (vuoto per una sicura). */
  confidenceReasons: PaymentMatchConfidenceReason[];
}

/** Una proposta che avrebbe lo stesso importo ma non nasce, con il motivo (contata a parte, mai mostrata come proposta). */
export interface PaymentMatchExclusion {
  key: string;
  movement: MatchMovement;
  installments: MatchInstallment[];
  reason: PaymentMatchExclusionReason;
}

export interface PaymentMatchProposalResult {
  proposals: PaymentMatchProposal[];
  /** Proposte escluse dalle citazioni o dalla data di emissione (`paymentMatchCitationVerdict`), mai le scartate. */
  exclusions: PaymentMatchExclusion[];
  /** La ricerca delle combinazioni si è fermata al tetto per almeno un movimento. */
  truncated: boolean;
}

interface Candidate {
  installment: MatchInstallment;
  residual: bigint;
  days: number;
  basis: PaymentMatchDateBasis;
}

/** Rata aperta (`isInstallmentOpen`) con una data entro la finestra: altrimenti null. */
function candidateOf(movement: MatchMovement, installment: MatchInstallment, maxDays: number): Candidate | null {
  if (!isInstallmentOpen(installment)) return null;
  const residual = installmentResidualCents(installment);
  const reference = installmentReferenceDate(installment);
  if (reference === null) return null;
  const days = daysApart(movement.bookingDate, reference.date);
  if (days > maxDays) return null;
  return { installment, residual, days, basis: reference.basis };
}

const byDateThenId = (a: Candidate, b: Candidate): number => (a.days !== b.days ? a.days - b.days : a.installment.id < b.installment.id ? -1 : a.installment.id > b.installment.id ? 1 : 0);

/** Sottoinsiemi di 2..`maxSize` candidati con la somma dei residui uguale a `target`; si ferma dopo `budget` esaminati. */
function combinations(candidates: readonly Candidate[], target: bigint, maxSize: number, budget: { left: number }): Candidate[][] {
  const found: Candidate[][] = [];
  const pick: Candidate[] = [];
  const walk = (start: number, sum: bigint) => {
    if (budget.left <= 0) return;
    for (let i = start; i < candidates.length; i += 1) {
      const candidate = candidates[i] as Candidate;
      const next = sum + candidate.residual;
      if (next > target) continue;
      pick.push(candidate);
      budget.left -= 1;
      if (next === target && pick.length >= 2) found.push([...pick]);
      else if (next < target && pick.length < maxSize) walk(i + 1, next);
      pick.pop();
      if (budget.left <= 0) return;
    }
  };
  walk(0, 0n);
  return found;
}

export interface PaymentMatchProposalOptions {
  maxDays?: number;
  /** Chiavi delle proposte scartate (`paymentMatchProposalKey`): non si ripropongono. */
  discarded?: ReadonlySet<string>;
  /**
   * Falso se movimenti o rate letti non sono tutti quelli aperti (lettura oltre il tetto, filtri): un'altra proposta
   * sullo stesso movimento o sulla stessa rata potrebbe mancare, quindi nessuna è sicura. Predefinito vero.
   */
  complete?: boolean;
  /**
   * Fatture conosciute (anche chiuse) per le citazioni: una fattura citata della stessa controparte esclude le proposte
   * sulle altre (`CITES_OTHER_INVOICE`). Predefinite: le fatture delle rate date.
   */
  invoices?: readonly MatchInvoice[];
}

// ---------------------------------------------------------------------------------------------------------------
// Grado della proposta
// ---------------------------------------------------------------------------------------------------------------

/** Gradi di una proposta (copiati nei contratti), dal più al meno certo. */
export const PAYMENT_MATCH_CONFIDENCES = ['sure', 'likely', 'to_choose'] as const;
export type PaymentMatchConfidence = (typeof PAYMENT_MATCH_CONFIDENCES)[number];

/** Perché una proposta non è sicura (copiati nei contratti); una sicura non ne ha. */
export const PAYMENT_MATCH_CONFIDENCE_REASONS = [
  // un'altra proposta sullo stesso movimento o sulla stessa rata ha un punteggio vicino ⇒ da scegliere
  'AMBIGUOUS',
  // il movimento compare anche in un'altra proposta
  'MOVEMENT_IN_OTHER_PROPOSAL',
  // una delle rate compare anche in un'altra proposta
  'INSTALLMENT_IN_OTHER_PROPOSAL',
  // le date distano più di `PAYMENT_MATCH_NEAR_DAYS` giorni (o la rata non ha data)
  'DATES_NOT_NEAR',
  // nessun riscontro sul documento: né il numero della fattura, né il nome della controparte uguale o nella causale (o
  // nei dettagli dell'operazione)
  'NO_DOCUMENT_EVIDENCE',
  // non tutti i movimenti o le rate aperti sono stati letti: un'altra proposta potrebbe mancare
  'SEARCH_INCOMPLETE',
  // il movimento cita una fattura (con una parola forte) che non c'è tra quelle della controparte ⇒ da scegliere
  'CITED_INVOICE_NOT_FOUND',
] as const;
export type PaymentMatchConfidenceReason = (typeof PAYMENT_MATCH_CONFIDENCE_REASONS)[number];

/** Motivi del punteggio che valgono come riscontro sul documento (numero della fattura, nome uguale o nella causale). */
export const PAYMENT_MATCH_DOCUMENT_EVIDENCE: ReadonlySet<PaymentMatchScoreReason> = new Set(['INVOICE_NUMBER', 'NAME_MATCH', 'NAME_IN_REMITTANCE']);

export interface PaymentMatchConfidenceInput {
  ambiguous: boolean;
  /** Il movimento compare in un'altra proposta. */
  movementShared: boolean;
  /** Almeno una rata compare in un'altra proposta. */
  installmentShared: boolean;
  /** Distanza in giorni dalla data della rata più lontana (`scorePaymentMatch`). */
  daysApart: number;
  /** Vero se tutte le rate hanno una data (pagata il o scadenza). */
  dated: boolean;
  scoreReasons: readonly PaymentMatchScoreReason[];
  /** Falso se la lettura non è completa (`PaymentMatchProposalOptions.complete`). */
  complete: boolean;
  /** Il movimento cita una fattura che non c'è tra quelle della controparte (`paymentMatchCitationVerdict`). */
  citedInvoiceNotFound?: boolean;
}

/**
 * Grado di una proposta, solo per ordinare ed evidenziare (non conferma niente: la conferma è sempre del proprietario).
 * `to_choose` se è ambigua o se il movimento cita una fattura che non c'è tra quelle della controparte. `sure` solo se non è ambigua, se il movimento e le rate non compaiono in nessun'altra
 * proposta, se le date distano al più `PAYMENT_MATCH_NEAR_DAYS` giorni, se c'è almeno un riscontro sul documento
 * (`PAYMENT_MATCH_DOCUMENT_EVIDENCE`) e se la lettura è completa. Altrimenti `likely`. I motivi dicono che cosa manca per
 * essere sicura, nell'ordine di `PAYMENT_MATCH_CONFIDENCE_REASONS`.
 */
export function paymentMatchConfidence(input: PaymentMatchConfidenceInput): { confidence: PaymentMatchConfidence; reasons: PaymentMatchConfidenceReason[] } {
  const reasons: PaymentMatchConfidenceReason[] = [];
  if (input.ambiguous) reasons.push('AMBIGUOUS');
  if (input.movementShared) reasons.push('MOVEMENT_IN_OTHER_PROPOSAL');
  if (input.installmentShared) reasons.push('INSTALLMENT_IN_OTHER_PROPOSAL');
  if (!input.dated || input.daysApart > PAYMENT_MATCH_NEAR_DAYS) reasons.push('DATES_NOT_NEAR');
  if (!input.scoreReasons.some((reason) => PAYMENT_MATCH_DOCUMENT_EVIDENCE.has(reason))) reasons.push('NO_DOCUMENT_EVIDENCE');
  if (!input.complete) reasons.push('SEARCH_INCOMPLETE');
  if (input.citedInvoiceNotFound === true) reasons.push('CITED_INVOICE_NOT_FOUND');
  const confidence: PaymentMatchConfidence = input.ambiguous || input.citedInvoiceNotFound === true ? 'to_choose' : reasons.length === 0 ? 'sure' : 'likely';
  return { confidence, reasons };
}

const CONFIDENCE_ORDER: Readonly<Record<PaymentMatchConfidence, number>> = { sure: 0, likely: 1, to_choose: 2 };

/**
 * Proposte di abbinamento. Per ogni movimento lordo fuori dai giroconti e per ogni valuta in cui è confrontabile
 * (l'euro e, se c'è, la valuta d'origine), con il residuo del movimento:
 * (a) una rata con lo stesso residuo, del verso giusto, entro `maxDays` giorni dalla sua data;
 * (b) solo se il movimento non ha nessuna proposta (a): da 2 a `PAYMENT_MATCH_MAX_COMBINATION_SIZE` rate della stessa
 *     controparte (dunque anche della stessa fattura) la cui somma dei residui è uguale, tra le
 *     `PAYMENT_MATCH_MAX_COMBINATION_CANDIDATES` più vicine per data, esaminando al più
 *     `PAYMENT_MATCH_MAX_COMBINATIONS_PER_MOVEMENT` sottoinsiemi.
 * Mai le proposte scartate. Le citazioni del movimento (`paymentMatchCitationVerdict`, con le fatture conosciute
 * `options.invoices`) escludono una proposta che non riguarda la fattura citata quando questa esiste tra le fatture della
 * controparte (`CITES_OTHER_INVOICE`), o una fattura emessa dopo il movimento e non citata (`BEFORE_ISSUE_DATE`): le
 * escluse non nascono, si contano in `exclusions` e non impediscono le combinazioni (b). Ambigua una proposta che condivide un movimento o una rata con un'altra il cui punteggio
 * dista al più `PAYMENT_MATCH_AMBIGUITY_MARGIN`. Ogni proposta ha il suo grado (`paymentMatchConfidence`; una ricerca delle
 * combinazioni fermata al tetto rende la lettura incompleta). Ordine: grado (sicure, probabili, da scegliere), punteggio
 * decrescente, data del movimento più recente, chiave.
 */
export function proposePaymentMatches(
  movements: readonly MatchMovement[],
  installments: readonly MatchInstallment[],
  options: PaymentMatchProposalOptions = {},
): PaymentMatchProposalResult {
  const maxDays = options.maxDays ?? PAYMENT_MATCH_MAX_DAYS;
  const discarded = options.discarded ?? new Set<string>();
  const bySignCurrency = new Map<string, MatchInstallment[]>();
  for (const installment of installments) {
    const key = `${expectedMovementSign(installment.direction, installment.documentType)}|${installment.currency}`;
    const list = bySignCurrency.get(key) ?? [];
    list.push(installment);
    bySignCurrency.set(key, list);
  }
  const proposals: Array<Omit<PaymentMatchProposal, 'ambiguous' | 'confidence' | 'confidenceReasons'> & { citedNotFound: boolean }> = [];
  const exclusions: PaymentMatchExclusion[] = [];
  const invoices: readonly MatchInvoice[] = options.invoices ?? invoicesOfInstallments(installments);
  let truncated = false;
  for (const movement of movements) {
    if (movement.entryKind !== 'transaction' || movement.inInternalTransfer) continue;
    const sign = amountToCents(movement.amount) > 0n ? 1 : -1;
    const currencies = [movement.currency, ...(movement.originalCurrency !== null ? [movement.originalCurrency] : [])];
    const groups: Array<{ currency: string; residual: bigint; candidates: Candidate[] }> = [];
    for (const currency of currencies) {
      const residual = movementResidualCents(movement, currency);
      if (residual === null || residual <= 0n) continue;
      const candidates = (bySignCurrency.get(`${sign}|${currency}`) ?? [])
        .map((installment) => candidateOf(movement, installment, maxDays))
        .filter((candidate): candidate is Candidate => candidate !== null);
      groups.push({ currency, residual, candidates });
    }
    // citazioni del movimento contro ogni proposta trovata: le escluse non nascono (contate a parte, mai le scartate)
    const citations = movementCitations(movement);
    const judged: Array<{ currency: string; kind: 'single' | 'combination'; picked: Candidate[]; citedNotFound: boolean }> = [];
    let blocking = 0;
    const judge = (item: { currency: string; kind: 'single' | 'combination'; picked: Candidate[] }) => {
      const ids = item.picked.map((candidate) => candidate.installment.id);
      const key = paymentMatchProposalKey(movement.id, ids);
      const installmentsOf = item.picked.map((candidate) => candidate.installment);
      if (discarded.has(key)) {
        blocking += 1;
        return;
      }
      const verdict = paymentMatchCitationVerdict(movement, installmentsOf, citations, invoices);
      if (verdict.exclusion !== null) {
        exclusions.push({ key, movement, installments: [...installmentsOf].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), reason: verdict.exclusion });
        return;
      }
      blocking += 1;
      judged.push({ ...item, citedNotFound: verdict.citedNotFound });
    };
    for (const group of groups) {
      for (const candidate of group.candidates) {
        if (candidate.residual === group.residual) judge({ currency: group.currency, kind: 'single', picked: [candidate] });
      }
    }
    // combinazioni solo se nessuna proposta singola è nata (le scartate contano come nate, le escluse no)
    if (blocking === 0) {
      for (const group of groups) {
        const byCounterparty = new Map<string, Candidate[]>();
        for (const candidate of group.candidates) {
          if (candidate.residual >= group.residual) continue;
          const key = candidate.installment.counterpartyId ?? `invoice:${candidate.installment.invoiceId}`;
          const list = byCounterparty.get(key) ?? [];
          list.push(candidate);
          byCounterparty.set(key, list);
        }
        const budget = { left: PAYMENT_MATCH_MAX_COMBINATIONS_PER_MOVEMENT };
        for (const key of [...byCounterparty.keys()].sort()) {
          const list = (byCounterparty.get(key) ?? []).sort(byDateThenId).slice(0, PAYMENT_MATCH_MAX_COMBINATION_CANDIDATES);
          if (list.length < 2) continue;
          for (const picked of combinations(list, group.residual, PAYMENT_MATCH_MAX_COMBINATION_SIZE, budget)) {
            judge({ currency: group.currency, kind: 'combination', picked });
          }
          if (budget.left <= 0) {
            truncated = true;
            break;
          }
        }
      }
    }
    for (const item of judged) {
      const ids = item.picked.map((candidate) => candidate.installment.id);
      const key = paymentMatchProposalKey(movement.id, ids);
      const picked = [...item.picked].sort(byDateThenId);
      const scored = scorePaymentMatch(movement, picked.map((candidate) => candidate.installment));
      const total = picked.reduce((sum, candidate) => sum + candidate.residual, 0n);
      proposals.push({
        key,
        kind: item.kind,
        movement,
        lines: picked.map((candidate) => ({
          installment: candidate.installment,
          amount: centsToAmount(candidate.residual),
          daysApart: candidate.days,
          dateBasis: candidate.basis,
        })),
        currency: item.currency,
        amount: centsToAmount(total),
        daysApart: scored.daysApart,
        score: scored.score,
        scoreReasons: scored.reasons,
        citedNotFound: item.citedNotFound,
      });
    }
  }
  const ambiguous = new Set<string>();
  const byElement = new Map<string, Array<{ key: string; score: number }>>();
  const add = (element: string, proposal: { key: string; score: number }) => {
    const list = byElement.get(element) ?? [];
    list.push(proposal);
    byElement.set(element, list);
  };
  for (const proposal of proposals) {
    add(`m:${proposal.movement.id}`, proposal);
    for (const line of proposal.lines) add(`i:${line.installment.id}`, proposal);
  }
  for (const list of byElement.values()) {
    for (const a of list) {
      for (const b of list) {
        if (a.key !== b.key && Math.abs(a.score - b.score) <= PAYMENT_MATCH_AMBIGUITY_MARGIN) ambiguous.add(a.key);
      }
    }
  }
  const complete = (options.complete ?? true) && !truncated;
  const sorted = proposals
    .map((proposal) => {
      const isAmbiguous = ambiguous.has(proposal.key);
      const graded = paymentMatchConfidence({
        ambiguous: isAmbiguous,
        movementShared: (byElement.get(`m:${proposal.movement.id}`)?.length ?? 0) > 1,
        installmentShared: proposal.lines.some((line) => (byElement.get(`i:${line.installment.id}`)?.length ?? 0) > 1),
        daysApart: proposal.daysApart,
        dated: proposal.lines.every((line) => line.daysApart !== null),
        scoreReasons: proposal.scoreReasons,
        complete,
        citedInvoiceNotFound: proposal.citedNotFound,
      });
      const { citedNotFound: _citedNotFound, ...rest } = proposal;
      return { ...rest, ambiguous: isAmbiguous, confidence: graded.confidence, confidenceReasons: graded.reasons };
    })
    .sort((a, b) => {
      if (a.confidence !== b.confidence) return CONFIDENCE_ORDER[a.confidence] - CONFIDENCE_ORDER[b.confidence];
      if (a.score !== b.score) return b.score - a.score;
      if (a.movement.bookingDate !== b.movement.bookingDate) return a.movement.bookingDate < b.movement.bookingDate ? 1 : -1;
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });
  return { proposals: sorted, exclusions, truncated };
}

/** Fatture delle rate date (una volta sola), quando le fatture conosciute non sono indicate. */
function invoicesOfInstallments(installments: readonly MatchInstallment[]): MatchInvoice[] {
  const byId = new Map<string, MatchInvoice>();
  for (const installment of installments) {
    if (!byId.has(installment.invoiceId)) {
      byId.set(installment.invoiceId, {
        invoiceId: installment.invoiceId,
        invoiceNumber: installment.invoiceNumber,
        direction: installment.direction,
        documentType: installment.documentType,
        counterpartyId: installment.counterpartyId,
        issueDate: installment.issueDate ?? null,
      });
    }
  }
  return [...byId.values()];
}

// ---------------------------------------------------------------------------------------------------------------
// Situazioni
// ---------------------------------------------------------------------------------------------------------------

/** Situazione di una rata (copiata nei contratti). */
export const INSTALLMENT_MATCH_SITUATIONS = ['matched', 'partially_matched', 'paid_in_fic_without_movement', 'paid_at_bank_not_in_fic', 'open'] as const;
export type InstallmentMatchSituation = (typeof INSTALLMENT_MATCH_SITUATIONS)[number];

/**
 * Situazione di una rata rispetto ai movimenti; null per una rata rimossa, a importo zero, di un documento stornato
 * (anche la rata stornata stessa) o non più presente in Fatture in Cloud: fuori dalla riconciliazione, contate a parte
 * nel riepilogo (`installmentClosedReason`). Da pagare in Fatture in Cloud ma con qualcosa assegnato ⇒
 * `paid_at_bank_not_in_fic` (il candidato alla scrittura in Fatture in Cloud della puntata dopo); assegnata tutta ⇒
 * `matched`; in parte ⇒ `partially_matched`; pagata in Fatture in Cloud senza nulla assegnato ⇒
 * `paid_in_fic_without_movement`, cioè chiusa in Fatture in Cloud e non da riconciliare (non è «da guardare»);
 * altrimenti `open`.
 */
export function installmentSituation(installment: MatchInstallmentState & Pick<MatchInstallment, 'amount' | 'allocated'>): InstallmentMatchSituation | null {
  if (installment.removed || installment.status === 'reversed' || installment.documentReversed || installment.documentMissing) return null;
  const amount = amountToCents(installment.amount);
  if (amount <= 0n) return null;
  const allocated = amountToCents(installment.allocated);
  if (installment.status === 'not_paid' && allocated > 0n) return 'paid_at_bank_not_in_fic';
  if (allocated >= amount) return 'matched';
  if (allocated > 0n) return 'partially_matched';
  if (installment.status === 'paid') return 'paid_in_fic_without_movement';
  return 'open';
}

/** Perché una rata non da riconciliare si conta a parte nel riepilogo (copiati nei contratti). */
export const INSTALLMENT_CLOSED_REASONS = ['INSTALLMENT_PAID_IN_FIC', 'DOCUMENT_REVERSED', 'DOCUMENT_MISSING'] as const;
export type InstallmentClosedReason = (typeof INSTALLMENT_CLOSED_REASONS)[number];

/**
 * Perché una rata si conta a parte nel riepilogo, una volta sola: documento stornato (anche la rata stornata stessa),
 * altrimenti documento non più presente, altrimenti pagata in Fatture in Cloud senza nulla assegnato (la situazione
 * `paid_in_fic_without_movement`). Null per le altre, e per le rimosse e quelle a importo zero (fuori da tutto).
 */
export function installmentClosedReason(installment: MatchInstallmentState & Pick<MatchInstallment, 'amount' | 'allocated'>): InstallmentClosedReason | null {
  if (installment.removed || amountToCents(installment.amount) <= 0n) return null;
  if (installment.status === 'reversed' || installment.documentReversed) return 'DOCUMENT_REVERSED';
  if (installment.documentMissing) return 'DOCUMENT_MISSING';
  return installmentSituation(installment) === 'paid_in_fic_without_movement' ? 'INSTALLMENT_PAID_IN_FIC' : null;
}

/** Situazione di un movimento (copiata nei contratti). */
export const MOVEMENT_MATCH_SITUATIONS = ['matched', 'partially_matched', 'internal_transfer', 'fee', 'unmatched'] as const;
export type MovementMatchSituation = (typeof MOVEMENT_MATCH_SITUATIONS)[number];

/** Situazione di un movimento: commissione, giroconto, abbinato tutto o in parte (nella valuta delle assegnazioni), senza fattura. */
export function movementSituation(movement: Pick<MatchMovement, 'entryKind' | 'inInternalTransfer' | 'amount' | 'currency' | 'originalAmount' | 'originalCurrency' | 'allocated' | 'allocatedCurrency'>): MovementMatchSituation {
  if (movement.entryKind === 'fee') return 'fee';
  if (movement.inInternalTransfer) return 'internal_transfer';
  const allocated = amountToCents(movement.allocated);
  if (allocated <= 0n || movement.allocatedCurrency === null) return 'unmatched';
  const comparable = comparableCents(movement, movement.allocatedCurrency);
  if (comparable !== null && allocated >= comparable) return 'matched';
  return 'partially_matched';
}
