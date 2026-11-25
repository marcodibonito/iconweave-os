// Estratti conto CAMT.053 (ISO 20022, «Bank to Customer Statement»): dal documento già letto come albero alla forma che
// l'archivio conserva. Regola pura e deterministica, senza dipendenze: il file XML lo legge `@iconweave/integrations`
// (`documents/camt053.ts`, con una libreria matura, entità ed elaborazione DTD spente) e passa qui l'albero con i nomi
// degli elementi senza prefisso, gli attributi come `@_<nome>`, il testo come `#text` e tutti i valori come testo grezzo
// (le entità predefinite XML le decodifica `decodeXmlText`, qui sotto).
//
// Scelte (puntata 55):
// - versioni riconosciute dal namespace, esplicitamente: `camt.053.001.02` … `camt.053.001.08`; altro ⇒
//   `CAMT_UNSUPPORTED_VERSION`;
// - un movimento per `Ntry`: è la riga che la banca contabilizza e che torna con i saldi. Con un solo `TxDtls` dentro
//   (il caso comune) controparte, causale e riferimenti vengono da lì; con più `TxDtls` (un `Ntry` aggregato, per esempio
//   un lotto di bonifici) il movimento resta uno, con l'importo del lotto, `batchCount` = numero dei dettagli, la
//   controparte vuota (non ce n'è una sola) e la causale del `Ntry` (`AddtlNtryInf`); i dettagli non si spezzano in
//   righe separate (lo farà, se servirà, la riconciliazione);
// - solo i movimenti contabilizzati (`BOOK`); quelli in un altro stato (`PDNG`, `INFO`, `FUTR`) si scartano e si
//   contano (`pendingSkipped`) e non entrano nel controllo dei saldi;
// - importi in centesimi esatti (`bigint`), mai in virgola mobile; segno da `CdtDbtInd` (`CRDT` +, `DBIT` −), anche per
//   gli storni (`RvslInd`: `CdtDbtInd` è già il verso del movimento di storno);
// - saldo iniziale `OPBD` (altrimenti `PRCD`), finale `CLBD`: iniziale + somma dei movimenti = finale al centesimo,
//   altrimenti `CAMT_BALANCE_MISMATCH` con i tre valori;
// - solo euro: conto, saldi e movimenti in un'altra valuta ⇒ `CAMT_CURRENCY_UNSUPPORTED`.
import { createHash } from 'node:crypto';
import { canonicalJson } from './canonical.js';
import { checkIban, maskIban, normalizeIban } from './iban-rules.js';

/** Tetto del file caricato (byte), controllato prima di leggerlo. */
export const BANK_STATEMENT_MAX_BYTES = 10 * 1024 * 1024;
/** Tetto dei movimenti di un file (tutti gli `Ntry` di tutti gli estratti, in qualunque stato). */
export const BANK_STATEMENT_MAX_ENTRIES = 20_000;
/** Lunghezza massima della causale salvata (punti di codice): oltre si tronca con «…». */
export const BANK_REMITTANCE_MAX_LENGTH = 2000;
/** Lunghezza massima del nome della controparte salvato. */
export const BANK_COUNTERPARTY_MAX_LENGTH = 200;
/** Lunghezza massima dei riferimenti della banca (ISO: 35; si tiene margine). */
export const BANK_REFERENCE_MAX_LENGTH = 140;
/**
 * Lunghezza massima dei dettagli dell'operazione (puntata 57, prompt 4): la colonna lunga dei file CSV ed Excel con la
 * causale vera (ordinante, «SALDO FT 42»…). Mai troncata: oltre il tetto la riga non si legge.
 */
export const BANK_DETAILS_MAX_LENGTH = 2000;

/** Namespace riconosciuti ⇒ versione. Nessun'altra versione è accettata. */
export const CAMT053_NAMESPACES: Readonly<Record<string, Camt053Version>> = Object.freeze({
  'urn:iso:std:iso:20022:tech:xsd:camt.053.001.02': '001.02',
  'urn:iso:std:iso:20022:tech:xsd:camt.053.001.03': '001.03',
  'urn:iso:std:iso:20022:tech:xsd:camt.053.001.04': '001.04',
  'urn:iso:std:iso:20022:tech:xsd:camt.053.001.05': '001.05',
  'urn:iso:std:iso:20022:tech:xsd:camt.053.001.06': '001.06',
  'urn:iso:std:iso:20022:tech:xsd:camt.053.001.07': '001.07',
  'urn:iso:std:iso:20022:tech:xsd:camt.053.001.08': '001.08',
});

export const CAMT053_VERSIONS = ['001.02', '001.03', '001.04', '001.05', '001.06', '001.07', '001.08'] as const;
export type Camt053Version = (typeof CAMT053_VERSIONS)[number];

/** Motivi del rifiuto di un file (in `reason` della risposta 422 `BANK_STATEMENT_INVALID`). */
export const CAMT_ERROR_CODES = [
  'CAMT_EMPTY',
  'CAMT_TOO_LARGE',
  'CAMT_ENCODING',
  'CAMT_DTD_FORBIDDEN',
  'CAMT_MALFORMED',
  'CAMT_UNSUPPORTED_VERSION',
  'CAMT_NO_STATEMENT',
  'CAMT_TOO_MANY_ENTRIES',
  'CAMT_FIELD_MISSING',
  'CAMT_FIELD_INVALID',
  'CAMT_IBAN_INVALID',
  'CAMT_CURRENCY_UNSUPPORTED',
  'CAMT_BALANCE_MISSING',
  'CAMT_BALANCE_MISMATCH',
] as const;
export type CamtErrorCode = (typeof CAMT_ERROR_CODES)[number];

/** Dettagli del rifiuto: solo testo breve e numeri (posizione, campo, valori dei saldi), mai il contenuto dei movimenti. */
export type CamtErrorDetails = Readonly<Record<string, string | number>>;

export class Camt053Error extends Error {
  constructor(
    readonly code: CamtErrorCode,
    message: string,
    readonly details: CamtErrorDetails = {},
  ) {
    super(message);
    this.name = 'Camt053Error';
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Forma letta
// ---------------------------------------------------------------------------------------------------------------

export interface BankEntry {
  /** Posizione del movimento contabilizzato nell'estratto (da 0), nell'ordine del file. */
  position: number;
  bookingDate: string;
  valueDate: string | null;
  /** Importo col segno, due decimali (`"-12.50"`). Mai zero. */
  amount: string;
  amountCents: bigint;
  currency: 'EUR';
  reversal: boolean;
  /** Numero dei dettagli (`TxDtls`) del movimento: più di uno ⇒ movimento aggregato. */
  batchCount: number;
  counterpartyName: string | null;
  /** IBAN della controparte, normalizzato; null se manca o non è un IBAN valido. */
  counterpartyIban: string | null;
  remittance: string | null;
  creditorReference: string | null;
  accountServicerRef: string | null;
  endToEndId: string | null;
  transactionId: string | null;
  /** Codice della banca: `Dominio/Famiglia/Sottofamiglia` (per esempio `PMNT/RCDT/ESCT`) o `PRTRY:<codice>`. */
  bankTransactionCode: string | null;
}

export interface BankStatement {
  /** Posizione dell'estratto nel file (da 0). */
  index: number;
  statementId: string | null;
  iban: string;
  currency: 'EUR';
  periodFrom: string;
  periodTo: string;
  openingBalance: string;
  closingBalance: string;
  entries: BankEntry[];
  /** Movimenti non contabilizzati (stato diverso da `BOOK`), scartati. */
  pendingSkipped: number;
}

export interface Camt053Document {
  version: Camt053Version;
  messageId: string | null;
  statements: BankStatement[];
}

// ---------------------------------------------------------------------------------------------------------------
// Albero letto dal file
// ---------------------------------------------------------------------------------------------------------------

/** Nodo dell'albero XML: testo, elemento (attributi `@_…`, testo `#text`, figli per nome) o ripetizione. */
export type XmlNode = string | XmlElement | XmlNode[];
export interface XmlElement {
  [key: string]: XmlNode;
}

const isElement = (node: XmlNode | undefined): node is XmlElement =>
  typeof node === 'object' && node !== null && !Array.isArray(node);

/** Figlio (il primo, se ripetuto). Solo chiavi proprie: un nome come `__proto__` non arriva al prototipo. */
function child(node: XmlNode | undefined, name: string): XmlNode | undefined {
  const element = Array.isArray(node) ? node[0] : node;
  if (!isElement(element) || !Object.hasOwn(element, name)) return undefined;
  const value = element[name];
  return Array.isArray(value) ? value[0] : value;
}

/** Tutti i figli con quel nome. */
function children(node: XmlNode | undefined, name: string): XmlNode[] {
  const element = Array.isArray(node) ? node[0] : node;
  if (!isElement(element) || !Object.hasOwn(element, name)) return [];
  const value = element[name];
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

const path = (node: XmlNode | undefined, ...names: string[]): XmlNode | undefined =>
  names.reduce<XmlNode | undefined>((current, name) => child(current, name), node);

/** Testo di un elemento (spazi in testa e in coda tolti); null se manca, è vuoto o non è testo semplice. */
function textOf(node: XmlNode | undefined): string | null {
  const value = isElement(node) ? (Object.hasOwn(node, '#text') ? node['#text'] : undefined) : node;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

const textAt = (node: XmlNode | undefined, ...names: string[]): string | null => textOf(path(node, ...names));

function attributeOf(node: XmlNode | undefined, name: string): string | null {
  if (!isElement(node) || !Object.hasOwn(node, `@_${name}`)) return null;
  return textOf(node[`@_${name}`]);
}

// ---------------------------------------------------------------------------------------------------------------
// Testo, date e importi
// ---------------------------------------------------------------------------------------------------------------

const PREDEFINED_ENTITIES: Readonly<Record<string, string>> = Object.freeze({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" });

/**
 * Decodifica le sole entità predefinite di XML (`&amp;` `&lt;` `&gt;` `&quot;` `&apos;`) e i riferimenti numerici
 * (`&#233;`, `&#xE9;`). Ogni altra entità (che servirebbe una DTD, vietata) o un riferimento a un carattere non ammesso
 * da XML ⇒ `CAMT_MALFORMED`.
 */
export function decodeXmlText(raw: string): string {
  return raw.replace(/&([^;\s&]{0,32});/g, (_match, name: string) => {
    if (Object.hasOwn(PREDEFINED_ENTITIES, name)) return PREDEFINED_ENTITIES[name] as string;
    const numeric = /^#(x[0-9a-fA-F]{1,6}|\d{1,7})$/.exec(name);
    if (numeric) {
      const body = numeric[1] as string;
      const code = body.startsWith('x') ? Number.parseInt(body.slice(1), 16) : Number.parseInt(body, 10);
      const allowed =
        code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);
      if (allowed) return String.fromCodePoint(code);
    }
    throw new Camt053Error('CAMT_MALFORMED', `Il file contiene un'entità non ammessa (&${name.slice(0, 20)};): sono ammesse solo quelle predefinite di XML.`);
  });
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function validDate(text: string): boolean {
  const match = DATE.exec(text);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Data da un elemento con `Dt` o `DtTm`: il giorno come lo scrive la banca (per `DtTm` la parte della data). */
function dateIn(node: XmlNode | undefined, field: string, where: CamtErrorDetails): string | null {
  const text = textAt(node, 'Dt') ?? textAt(node, 'DtTm') ?? (typeof node === 'string' ? textOf(node) : null);
  if (text === null) return null;
  const day = text.slice(0, 10);
  if (!validDate(day) || (text.length > 10 && text[10] !== 'T')) {
    throw new Camt053Error('CAMT_FIELD_INVALID', `Data non valida in ${field}.`, { ...where, field });
  }
  return day;
}

/** Importo ISO 20022 senza segno (fino a 18 cifre, al più 5 decimali) ⇒ centesimi. Oltre il centesimo deve essere zero. */
export function camtAmountToCents(text: string): bigint | null {
  const match = /^(\d{1,18})(?:\.(\d{1,5}))?$/.exec(text.trim());
  if (!match) return null;
  const integer = (match[1] as string).replace(/^0+(?=\d)/, '');
  const fraction = (match[2] ?? '').padEnd(5, '0');
  if (fraction.slice(2) !== '000') return null;
  if (integer.length > 12) return null;
  return BigInt(integer) * 100n + BigInt(fraction.slice(0, 2));
}

/** Centesimi col segno ⇒ stringa decimale con due cifre (`-1250` ⇒ `"-12.50"`). */
export function centsToAmount(cents: bigint): string {
  const negative = cents < 0n;
  const magnitude = negative ? -cents : cents;
  const units = magnitude / 100n;
  const rest = (magnitude % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${units.toString()}.${rest}`;
}

/** Stringa decimale col segno, al più due decimali ⇒ centesimi (per i totali). */
export function amountToCents(text: string): bigint {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) throw new Error(`Importo non valido: ${text}`);
  const cents = BigInt(match[2] as string) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'));
  return match[1] === '-' ? -cents : cents;
}

/** Spazi ripetuti e a capo ridotti a uno; caratteri di controllo tolti; vuoto ⇒ null. Mai troncato. */
export function normalizeBankText(value: string | null): string | null {
  if (value === null) return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/gu, ' ').trim();
  return cleaned === '' ? null : cleaned;
}

/**
 * Come `normalizeBankText`, poi troncato a `max` punti di codice con «…». Solo per il CAMT.053, dove la banca può
 * concatenare più righe di causale: i file CSV ed Excel non troncano mai (oltre il tetto la riga non si legge).
 */
export function cleanBankText(value: string | null, max: number): string | null {
  const cleaned = normalizeBankText(value);
  if (cleaned === null) return null;
  const points = Array.from(cleaned);
  return points.length <= max ? cleaned : `${points.slice(0, max - 1).join('')}…`;
}

// ---------------------------------------------------------------------------------------------------------------
// Lettura
// ---------------------------------------------------------------------------------------------------------------

const BALANCE_OPENING = ['OPBD', 'PRCD'] as const;

interface Amount {
  cents: bigint;
  currency: string;
}

function amountIn(node: XmlNode | undefined, field: string, where: CamtErrorDetails): Amount {
  const amt = child(node, 'Amt');
  const text = textOf(amt);
  if (text === null) throw new Camt053Error('CAMT_FIELD_MISSING', `Manca l'importo (${field}).`, { ...where, field });
  const cents = camtAmountToCents(text);
  if (cents === null) {
    throw new Camt053Error('CAMT_FIELD_INVALID', `Importo non valido in ${field}: al più 12 cifre intere e 2 decimali.`, { ...where, field });
  }
  const currency = attributeOf(amt, 'Ccy');
  if (currency === null) throw new Camt053Error('CAMT_FIELD_MISSING', `Manca la valuta dell'importo (${field}).`, { ...where, field: `${field}@Ccy` });
  const indicator = textAt(node, 'CdtDbtInd');
  if (indicator !== 'CRDT' && indicator !== 'DBIT') {
    throw new Camt053Error(indicator === null ? 'CAMT_FIELD_MISSING' : 'CAMT_FIELD_INVALID', `Verso del movimento (CdtDbtInd) mancante o non valido in ${field}.`, {
      ...where,
      field: `${field}/CdtDbtInd`,
    });
  }
  return { cents: indicator === 'DBIT' ? -cents : cents, currency: currency.toUpperCase() };
}

function requireEuro(currency: string, field: string, where: CamtErrorDetails): void {
  if (currency !== 'EUR') {
    throw new Camt053Error('CAMT_CURRENCY_UNSUPPORTED', `Valuta ${currency.slice(0, 3)} non gestita (${field}): per ora solo conti e movimenti in euro.`, {
      ...where,
      field,
      currency: currency.slice(0, 3),
    });
  }
}

const balanceCode = (balance: XmlNode): string | null =>
  textAt(balance, 'Tp', 'CdOrPrtry', 'Cd') ?? textAt(balance, 'Tp', 'CdOrPrtry', 'Prtry');

/** Nome di una parte: `Nm` (fino alla 001.07) oppure `Pty/Nm` (dalla 001.08). */
const partyName = (party: XmlNode | undefined): string | null => textAt(party, 'Nm') ?? textAt(party, 'Pty', 'Nm');

function validIbanOrNull(text: string | null): string | null {
  if (text === null) return null;
  const checked = checkIban(text);
  return checked.ok ? checked.iban : null;
}

function bankCode(entry: XmlNode): string | null {
  const domain = textAt(entry, 'BkTxCd', 'Domn', 'Cd');
  const family = textAt(entry, 'BkTxCd', 'Domn', 'Fmly', 'Cd');
  const subFamily = textAt(entry, 'BkTxCd', 'Domn', 'Fmly', 'SubFmlyCd');
  if (domain) return [domain, family, subFamily].filter((part): part is string => part !== null).join('/').slice(0, 70);
  const proprietary = textAt(entry, 'BkTxCd', 'Prtry', 'Cd');
  return proprietary ? `PRTRY:${proprietary}`.slice(0, 70) : null;
}

const reference = (value: string | null): string | null => {
  const cleaned = cleanBankText(value, BANK_REFERENCE_MAX_LENGTH);
  return cleaned === null || cleaned.toUpperCase() === 'NOTPROVIDED' ? null : cleaned;
};

function readEntry(entry: XmlNode, position: number, where: CamtErrorDetails): BankEntry {
  const amount = amountIn(entry, 'Ntry/Amt', where);
  requireEuro(amount.currency, 'Ntry/Amt@Ccy', where);
  if (amount.cents === 0n) throw new Camt053Error('CAMT_FIELD_INVALID', 'Movimento con importo zero: non si registra.', { ...where, field: 'Ntry/Amt' });
  const bookingDate = dateIn(child(entry, 'BookgDt'), 'Ntry/BookgDt', where);
  if (bookingDate === null) throw new Camt053Error('CAMT_FIELD_MISSING', 'Manca la data contabile del movimento (BookgDt).', { ...where, field: 'Ntry/BookgDt' });
  const valueDate = dateIn(child(entry, 'ValDt'), 'Ntry/ValDt', where);
  const details = children(entry, 'NtryDtls').flatMap((group) => children(group, 'TxDtls'));
  const single = details.length === 1 ? details[0] : undefined;
  const incoming = amount.cents > 0n;
  const parties = path(single, 'RltdPties');
  const counterparty = incoming ? child(parties, 'Dbtr') : child(parties, 'Cdtr');
  const counterpartyAccount = incoming ? child(parties, 'DbtrAcct') : child(parties, 'CdtrAcct');
  const unstructured = children(path(single, 'RmtInf'), 'Ustrd')
    .map((part) => textOf(part))
    .filter((part): part is string => part !== null);
  const remittance =
    unstructured.length > 0 ? unstructured.join(' ') : (textAt(single, 'AddtlTxInf') ?? textAt(entry, 'AddtlNtryInf'));
  const creditorReference = children(path(single, 'RmtInf'), 'Strd')
    .map((strd) => textAt(strd, 'CdtrRefInf', 'Ref'))
    .find((ref): ref is string => ref !== null) ?? null;
  return {
    position,
    bookingDate,
    valueDate,
    amount: centsToAmount(amount.cents),
    amountCents: amount.cents,
    currency: 'EUR',
    reversal: textAt(entry, 'RvslInd') === 'true',
    batchCount: details.length,
    counterpartyName: cleanBankText(partyName(counterparty), BANK_COUNTERPARTY_MAX_LENGTH),
    counterpartyIban: validIbanOrNull(textAt(counterpartyAccount, 'Id', 'IBAN')),
    remittance: cleanBankText(remittance, BANK_REMITTANCE_MAX_LENGTH),
    creditorReference: reference(creditorReference),
    accountServicerRef: reference(textAt(entry, 'AcctSvcrRef') ?? textAt(single, 'Refs', 'AcctSvcrRef')),
    endToEndId: reference(textAt(single, 'Refs', 'EndToEndId')),
    transactionId: reference(textAt(single, 'Refs', 'TxId')),
    bankTransactionCode: bankCode(entry),
  };
}

function readStatement(statement: XmlNode, index: number): BankStatement {
  const where = { statement: index + 1 };
  const rawIban = textAt(statement, 'Acct', 'Id', 'IBAN');
  if (rawIban === null) throw new Camt053Error('CAMT_FIELD_MISSING', "Manca l'IBAN del conto (Acct/Id/IBAN).", { ...where, field: 'Acct/Id/IBAN' });
  const iban = checkIban(rawIban);
  if (!iban.ok) throw new Camt053Error('CAMT_IBAN_INVALID', `L'IBAN del conto nel file non è valido (${maskIban(rawIban)}).`, { ...where, field: 'Acct/Id/IBAN', iban: maskIban(rawIban) });
  const accountCurrency = textAt(statement, 'Acct', 'Ccy');
  if (accountCurrency !== null) requireEuro(accountCurrency.toUpperCase(), 'Acct/Ccy', where);

  const balances = children(statement, 'Bal');
  const find = (codes: readonly string[]) => {
    for (const code of codes) {
      const found = balances.find((balance) => balanceCode(balance) === code);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const opening = find(BALANCE_OPENING);
  const closing = find(['CLBD']);
  if (opening === undefined || closing === undefined) {
    throw new Camt053Error('CAMT_BALANCE_MISSING', 'Mancano il saldo iniziale (OPBD o PRCD) o il saldo finale contabile (CLBD).', where);
  }
  const openingAmount = amountIn(opening, 'Bal/Amt', where);
  const closingAmount = amountIn(closing, 'Bal/Amt', where);
  requireEuro(openingAmount.currency, 'Bal/Amt@Ccy', where);
  requireEuro(closingAmount.currency, 'Bal/Amt@Ccy', where);

  const periodFrom = dateIn(path(statement, 'FrToDt', 'FrDtTm'), 'FrToDt/FrDtTm', where) ?? dateIn(child(opening, 'Dt'), 'Bal/Dt', where);
  const periodTo = dateIn(path(statement, 'FrToDt', 'ToDtTm'), 'FrToDt/ToDtTm', where) ?? dateIn(child(closing, 'Dt'), 'Bal/Dt', where);
  if (periodFrom === null || periodTo === null) {
    throw new Camt053Error('CAMT_FIELD_MISSING', "Manca il periodo dell'estratto (FrToDt o le date dei saldi).", { ...where, field: 'FrToDt' });
  }
  if (periodFrom > periodTo) throw new Camt053Error('CAMT_FIELD_INVALID', "Il periodo dell'estratto finisce prima di cominciare.", { ...where, field: 'FrToDt' });

  const entries: BankEntry[] = [];
  let pendingSkipped = 0;
  for (const [entryIndex, entry] of children(statement, 'Ntry').entries()) {
    const status = textAt(entry, 'Sts', 'Cd') ?? textAt(entry, 'Sts');
    if (status !== 'BOOK') {
      pendingSkipped += 1;
      continue;
    }
    entries.push(readEntry(entry, entries.length, { ...where, entry: entryIndex + 1 }));
  }
  const movements = entries.reduce((sum, entry) => sum + entry.amountCents, 0n);
  if (openingAmount.cents + movements !== closingAmount.cents) {
    throw new Camt053Error(
      'CAMT_BALANCE_MISMATCH',
      'I saldi non tornano: saldo iniziale più movimenti contabilizzati non dà il saldo finale.',
      {
        ...where,
        openingBalance: centsToAmount(openingAmount.cents),
        movementsTotal: centsToAmount(movements),
        closingBalance: centsToAmount(closingAmount.cents),
        expectedClosing: centsToAmount(openingAmount.cents + movements),
      },
    );
  }
  return {
    index,
    statementId: reference(textAt(statement, 'Id')),
    iban: iban.iban,
    currency: 'EUR',
    periodFrom,
    periodTo,
    openingBalance: centsToAmount(openingAmount.cents),
    closingBalance: centsToAmount(closingAmount.cents),
    entries,
    pendingSkipped,
  };
}

/** Versione dal namespace dell'elemento radice; null se non è un CAMT.053 riconosciuto. */
export function camt053VersionOf(namespace: string | null): Camt053Version | null {
  if (namespace === null) return null;
  const key = namespace.trim();
  return Object.hasOwn(CAMT053_NAMESPACES, key) ? (CAMT053_NAMESPACES[key] as Camt053Version) : null;
}

/**
 * Dal `Document` (già letto, senza prefissi) alla forma conservata. Lancia `Camt053Error` con il motivo; il chiamante
 * (`readCamt053` in integrations) lo restituisce come esito.
 */
export function mapCamt053Document(document: XmlNode, namespace: string | null): Camt053Document {
  const version = camt053VersionOf(namespace);
  if (version === null) {
    throw new Camt053Error('CAMT_UNSUPPORTED_VERSION', 'Il file non è un estratto conto CAMT.053 nelle versioni da 001.02 a 001.08.', {
      namespace: (namespace ?? '').slice(0, 120),
    });
  }
  const root = child(document, 'BkToCstmrStmt');
  const statements = children(root, 'Stmt');
  if (statements.length === 0) throw new Camt053Error('CAMT_NO_STATEMENT', 'Il file non contiene nessun estratto conto (Stmt).');
  const entries = statements.reduce((sum, statement) => sum + children(statement, 'Ntry').length, 0);
  if (entries > BANK_STATEMENT_MAX_ENTRIES) {
    throw new Camt053Error('CAMT_TOO_MANY_ENTRIES', `Il file ha ${entries} movimenti: al più ${BANK_STATEMENT_MAX_ENTRIES} per caricamento.`, {
      entries,
      max: BANK_STATEMENT_MAX_ENTRIES,
    });
  }
  return {
    version,
    messageId: reference(textAt(root, 'GrpHdr', 'MsgId')),
    statements: statements.map((statement, index) => readStatement(statement, index)),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Deduplica
// ---------------------------------------------------------------------------------------------------------------

/** Forma della chiave di deduplica (anche nel CHECK del database). */
export const BANK_DEDUP_KEY_PATTERN = /^(svcr:[^\s].{0,139}|hash:[0-9a-f]{64}|txid:[^\s:]{1,120}(:fee)?)$/;

/** Contenuto del movimento che entra nell'impronta quando la banca non dà `AcctSvcrRef`. */
export function bankEntryFingerprint(iban: string, entry: BankEntry, ordinal: number): string {
  // anche per i movimenti letti da CSV ed Excel (`bank-file-profile-rules.ts`): nessun `AcctSvcrRef`, sempre l'impronta
  const content = canonicalJson({
    account: normalizeIban(iban),
    bookingDate: entry.bookingDate,
    valueDate: entry.valueDate,
    amount: entry.amount,
    currency: entry.currency,
    counterpartyName: entry.counterpartyName,
    counterpartyIban: entry.counterpartyIban,
    remittance: entry.remittance,
    endToEndId: entry.endToEndId,
    ordinal,
  });
  return `hash:${createHash('sha256').update(content, 'utf8').digest('hex')}`;
}

/**
 * Chiavi di deduplica dei movimenti di un file, nell'ordine degli estratti e dei movimenti (unica per azienda e conto
 * nel database):
 * - con `AcctSvcrRef` (il riferimento che la banca assegna al movimento) ⇒ `svcr:<riferimento>`: lo stesso movimento in
 *   due file (estratti che si sovrappongono) ha la stessa chiave anche se la banca cambia la causale; se nello stesso
 *   file due movimenti dello stesso conto hanno lo stesso riferimento (banca che lo ripete), per quelli vale l'impronta;
 * - altrimenti ⇒ `hash:<SHA-256>` del JSON canonico di conto, data contabile, data valuta, importo, valuta, controparte,
 *   IBAN della controparte, causale, `EndToEndId` e un ordinale: movimenti identici dello stesso conto nello stesso file
 *   prendono 0, 1, 2… nell'ordine del file, così restano distinti.
 *   Limite dichiarato: due movimenti identici in tutto (stesso giorno, importo, controparte e causale) si riconoscono
 *   come «già presenti» solo per quanti ce n'erano nel file precedente: se un file successivo ne porta di più, i
 *   successivi entrano come nuovi (corretto); se la banca cambia il testo della causale tra due esportazioni, lo stesso
 *   movimento senza riferimento entra due volte.
 */
export function bankDedupKeys(statements: ReadonlyArray<Pick<BankStatement, 'iban' | 'entries'>>): string[][] {
  const svcrCount = new Map<string, number>();
  for (const statement of statements) {
    for (const entry of statement.entries) {
      if (entry.accountServicerRef === null) continue;
      const key = `${statement.iban}\u0000${entry.accountServicerRef}`;
      svcrCount.set(key, (svcrCount.get(key) ?? 0) + 1);
    }
  }
  const ordinals = new Map<string, number>();
  return statements.map((statement) =>
    statement.entries.map((entry) => {
      if (entry.accountServicerRef !== null && svcrCount.get(`${statement.iban}\u0000${entry.accountServicerRef}`) === 1) {
        return `svcr:${entry.accountServicerRef}`;
      }
      const base = bankEntryFingerprint(statement.iban, entry, 0);
      const ordinal = ordinals.get(base) ?? 0;
      ordinals.set(base, ordinal + 1);
      return ordinal === 0 ? base : bankEntryFingerprint(statement.iban, entry, ordinal);
    }),
  );
}

/** Movimento letto da un file CSV o Excel, con il codice del fornitore se c'è (rapporto delle attività PayPal). */
export interface BankFileDedupEntry extends BankEntry {
  entryKind: 'transaction' | 'fee';
  providerTransactionId: string | null;
}

/**
 * Chiavi di deduplica dei movimenti di un file CSV o Excel. Con il codice della transazione del fornitore (unico per
 * conto, controllato alla lettura) ⇒ `txid:<codice>` e, per la sua commissione, `txid:<codice>:fee`: lo stesso movimento
 * in due esportazioni ha la stessa chiave anche se cambiano testi o ordine. Senza ⇒ l'impronta di `bankDedupKeys`, con
 * `accountKey` al posto dell'IBAN (l'IBAN del conto bancario; per un conto senza IBAN una chiave stabile del conto, per
 * esempio `PAYPAL:<id del conto>`).
 */
export function bankFileDedupKeys(accountKey: string, entries: readonly BankFileDedupEntry[]): string[] {
  const hashed = bankDedupKeys([{ iban: accountKey, entries: entries.filter((entry) => entry.providerTransactionId === null) }])[0] ?? [];
  let next = 0;
  return entries.map((entry) => {
    if (entry.providerTransactionId !== null) return `txid:${entry.providerTransactionId}${entry.entryKind === 'fee' ? ':fee' : ''}`;
    const key = hashed[next];
    next += 1;
    return key as string;
  });
}
