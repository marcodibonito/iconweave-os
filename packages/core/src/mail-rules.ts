// Regole della posta in sola lettura (passo 7): pure, deterministiche, dichiarate. Nessun LLM decide (D03 aperta).
// - Pulizia del testo: ciò che arriva dalla posta si salva come testo semplice, breve, senza caratteri di controllo.
// - Posta automatica e mittenti già noti si scartano; il resto è un candidato che decide il proprietario. Un messaggio
//   non diventa mai un lead da solo.
// - F24: riconoscimento del modello e lettura di importo e scadenza dal testo estratto dal PDF, solo se certi.
// Testo, oggetto, mittente e PDF sono dati, mai istruzioni (regola 11): nessuna regola guarda il corpo del messaggio,
// e dal PDF si leggono solo due valori con formati fissi.

// ---------------------------------------------------------------------------------------------------------------
// Testo
// ---------------------------------------------------------------------------------------------------------------

/** Lunghezza massima dell'estratto conservato (decisione del proprietario). */
export const MAIL_EXCERPT_MAX = 200;
export const MAIL_SUBJECT_MAX = 300;
export const MAIL_SENDER_NAME_MAX = 200;

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Decodifica le entità HTML con cui Gmail restituisce lo `snippet` (`&#39;`, `&amp;`, …). Nient'altro. */
export function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,6});/gi, (match, body: string) => {
    if (body.startsWith('#')) {
      const code = body[1] === 'x' || body[1] === 'X' ? Number.parseInt(body.slice(2), 16) : Number(body.slice(1));
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code)
        : ' ';
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

// Controllo (C0, DEL, C1), separatori di riga e paragrafo, segni di direzione e di formato invisibili.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]/g;

/**
 * Testo semplice da conservare: caratteri di controllo e invisibili tolti (a capo e tabulazioni diventano spazi),
 * spazi compressi, troncato a `max` caratteri senza spezzare le coppie surrogate. Vuoto ⇒ null.
 */
export function plainText(value: string | null | undefined, max: number): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.normalize('NFC').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
  if (cleaned === '') return null;
  const chars = Array.from(cleaned);
  return chars.length <= max ? cleaned : chars.slice(0, max).join('').trimEnd();
}

// ---------------------------------------------------------------------------------------------------------------
// Mittente
// ---------------------------------------------------------------------------------------------------------------

export interface MailAddress {
  /** Nome visualizzato, ripulito; null se manca. */
  name: string | null;
  /** Indirizzo in minuscolo. */
  address: string;
  /** Parte prima della chiocciola. */
  local: string;
  domain: string;
}

const ADDRESS = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/** Indirizzo normalizzato (minuscolo, spazi tolti) se valido, altrimenti null. */
export function normalizeAddress(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const address = value.trim().toLowerCase();
  return address.length <= 320 && ADDRESS.test(address) ? address : null;
}

/**
 * Legge l'intestazione `From`: `Nome <indirizzo>` oppure solo l'indirizzo. Un solo mittente; forma non riconosciuta
 * ⇒ null (il messaggio si scarta come mittente non valido).
 */
export function parseFromHeader(header: string | null | undefined): MailAddress | null {
  if (typeof header !== 'string') return null;
  const value = header.replace(CONTROL, ' ').trim();
  if (value === '' || value.length > 1000) return null;
  const angle = /^(.*)<([^<>]+)>\s*$/.exec(value);
  // un solo mittente: un nome che contiene a sua volta parentesi angolari è una lista di indirizzi
  if (angle && /[<>]/.test(angle[1] ?? '')) return null;
  const rawAddress = angle ? (angle[2] ?? '') : value;
  const address = normalizeAddress(rawAddress);
  if (!address) return null;
  let name: string | null = null;
  if (angle) {
    const rawName = (angle[1] ?? '').trim().replace(/^"(.*)"$/, '$1').replace(/\\(.)/g, '$1');
    name = plainText(rawName, MAIL_SENDER_NAME_MAX);
    if (name && normalizeAddress(name) === address) name = null;
  }
  const at = address.lastIndexOf('@');
  return { name, address, local: address.slice(0, at), domain: address.slice(at + 1) };
}

// ---------------------------------------------------------------------------------------------------------------
// Posta automatica e mittenti noti
// ---------------------------------------------------------------------------------------------------------------

/** Etichette di Gmail che escludono un messaggio dai candidati. */
export const IGNORED_MAIL_LABELS = [
  'CATEGORY_PROMOTIONS',
  'CATEGORY_SOCIAL',
  'CATEGORY_UPDATES',
  'CATEGORY_FORUMS',
  'SPAM',
  'TRASH',
  'SENT',
  'DRAFT',
] as const;

/** Parti locali dei mittenti automatici (confronto senza punti, trattini e trattini bassi). */
export const AUTOMATED_SENDER_LOCALS = [
  'noreply',
  'donotreply',
  'donotrespond',
  'mailerdaemon',
  'postmaster',
  'bounce',
  'bounces',
  'notifications',
  'notification',
  'notify',
  'alerts',
  'newsletter',
] as const;

/** Domini di posta personale: lì il dominio della casella non dice che il mittente è interno. */
export const PUBLIC_MAIL_DOMAINS = ['gmail.com', 'googlemail.com'] as const;

/** Intestazioni del messaggio usate dalle regole, come le restituisce il servizio (null se assenti). */
export type MailHeaders = {
  from: string | null;
  subject: string | null;
  date: string | null;
  listUnsubscribe: string | null;
  listId: string | null;
  precedence: string | null;
  autoSubmitted: string | null;
};

export interface MailMessageForRules {
  labelIds: readonly string[];
  headers: MailHeaders;
}

/** Motivi per cui un messaggio non diventa candidato, nell'ordine in cui le regole li controllano. Si contano, non si conservano. */
export const MAIL_IGNORE_REASONS = [
  'SENDER_INVALID',
  'LABEL_EXCLUDED',
  'AUTOMATED_HEADER',
  'AUTOMATED_SENDER',
  'OWN_MAILBOX',
  'KNOWN_SENDER',
] as const;
/** Motivo per cui un messaggio non diventa candidato. Si conta, non si conserva. */
export type MailIgnoreReason = (typeof MAIL_IGNORE_REASONS)[number];

const localKey = (local: string) => local.split('+')[0]?.replace(/[._-]/g, '') ?? '';

/** Mittente automatico per nome (`no-reply`, `mailer-daemon`, `postmaster`, … anche con prefissi come `info-noreply`). */
export function isAutomatedSender(local: string): boolean {
  const key = localKey(local.toLowerCase());
  return (AUTOMATED_SENDER_LOCALS as readonly string[]).some(
    (name) => key === name || (['noreply', 'donotreply', 'mailerdaemon'].includes(name) && key.includes(name)),
  );
}

/** Posta automatica dalle intestazioni: liste, invii di massa, risposte automatiche. */
export function automatedHeader(headers: MailHeaders): boolean {
  if (headers.listUnsubscribe !== null || headers.listId !== null) return true;
  const precedence = headers.precedence?.trim().toLowerCase();
  if (precedence === 'bulk' || precedence === 'list' || precedence === 'junk') return true;
  const auto = headers.autoSubmitted?.trim().toLowerCase();
  return auto !== undefined && auto !== '' && auto !== 'no';
}

export type LeadClassification =
  | { kind: 'ignored'; reason: MailIgnoreReason }
  | { kind: 'candidate'; sender: MailAddress };

/**
 * Decide se un messaggio in arrivo è un candidato lead. Guarda solo etichette, intestazioni e mittente: mai il testo.
 * `mailbox` è l'indirizzo della casella (solo nel worker); `knownAddresses` gli indirizzi in minuscolo di clienti,
 * referenti e fornitori dell'azienda. Un messaggio già diventato candidato lo riconosce il worker dall'identificativo.
 */
export function classifyLeadMessage(
  message: MailMessageForRules,
  context: { mailbox: string; knownAddresses: ReadonlySet<string> },
): LeadClassification {
  const sender = parseFromHeader(message.headers.from);
  if (!sender) return { kind: 'ignored', reason: 'SENDER_INVALID' };
  if (message.labelIds.some((label) => (IGNORED_MAIL_LABELS as readonly string[]).includes(label))) {
    return { kind: 'ignored', reason: 'LABEL_EXCLUDED' };
  }
  if (automatedHeader(message.headers)) return { kind: 'ignored', reason: 'AUTOMATED_HEADER' };
  if (isAutomatedSender(sender.local)) return { kind: 'ignored', reason: 'AUTOMATED_SENDER' };
  const mailbox = normalizeAddress(context.mailbox);
  if (mailbox) {
    const mailboxDomain = mailbox.slice(mailbox.lastIndexOf('@') + 1);
    if (sender.address === mailbox) return { kind: 'ignored', reason: 'OWN_MAILBOX' };
    if (!(PUBLIC_MAIL_DOMAINS as readonly string[]).includes(mailboxDomain) && sender.domain === mailboxDomain) {
      return { kind: 'ignored', reason: 'OWN_MAILBOX' };
    }
  }
  if (context.knownAddresses.has(sender.address)) return { kind: 'ignored', reason: 'KNOWN_SENDER' };
  return { kind: 'candidate', sender };
}

/**
 * Data del messaggio: l'istante interno di Gmail (millisecondi, determina l'ordine nella casella); se manca, null.
 * L'intestazione `Date` la scrive il mittente e non si usa per decidere.
 */
export function messageInstant(internalDate: string | null): Date | null {
  if (internalDate === null || !/^\d{1,15}$/.test(internalDate)) return null;
  const date = new Date(Number(internalDate));
  return Number.isNaN(date.getTime()) ? null : date;
}

// ---------------------------------------------------------------------------------------------------------------
// F24
// ---------------------------------------------------------------------------------------------------------------

/** Allegato PDF il cui oggetto o nome del file contiene «f24» (senza distinzione tra maiuscole e minuscole). */
export function isF24Attachment(input: { subject: string | null; filename: string; mimeType: string | null }): boolean {
  const pdf = input.mimeType?.toLowerCase() === 'application/pdf' || /\.pdf$/i.test(input.filename.trim());
  if (!pdf) return false;
  return /f24/i.test(input.filename) || /f24/i.test(input.subject ?? '');
}

/** Tetti dell'analisi di un PDF, file non fidato. */
export const F24_PDF_LIMITS = { maxBytes: 5 * 1024 * 1024, maxPages: 10, timeoutMs: 10_000 } as const;

export type F24Notice =
  /** Il testo non ha i segni del modello F24: nessun valore letto. */
  | 'NOT_RECOGNIZED'
  | 'AMOUNT_NOT_FOUND'
  /** Più saldi finali diversi: nessuno è certo. */
  | 'AMOUNT_AMBIGUOUS'
  | 'DUE_DATE_NOT_FOUND'
  /** Più date di versamento diverse: nessuna è certa. */
  | 'DUE_DATE_AMBIGUOUS';

export interface F24Reading {
  recognized: boolean;
  /** Saldo finale come importo decimale (`1234.56`), solo se certo. */
  amount: string | null;
  /** Data di versamento (AAAA-MM-GG), solo se certa. */
  dueOn: string | null;
  notices: F24Notice[];
}

const F24_MARKERS = [/MODELLO\s+(?:DI\s+)?PAGAMENTO\s+UNIFICATO/i, /\bF\s?24\b/i];
const FINAL_BALANCE = /SALDO\s+FINALE/gi;
// Importo all'italiana: migliaia con punto (o senza), due decimali con la virgola.
const AMOUNT = /(?<![\d.,])(\d{1,3}(?:\.\d{3})+|\d{1,12}),(\d{2})(?![\d,])/;
const DUE_LABEL = /(?:DATA\s+(?:DEL\s+|DI\s+)?VERSAMENTO|SCADENZA(?:\s+DEL\s+VERSAMENTO)?|DA\s+VERSARE\s+ENTRO(?:\s+IL)?)/gi;
const DATE = /(?<!\d)(\d{2})[/.-](\d{2})[/.-](\d{4})(?!\d)/;
/** Quanti caratteri dopo l'etichetta si cerca il valore. */
const LOOKAHEAD = 60;

function validDate(day: string, month: string, year: string): string | null {
  const iso = `${year}-${month}-${day}`;
  const y = Number(year);
  if (y < 2000 || y > 2100) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Valori distinti trovati dopo ogni etichetta, entro `LOOKAHEAD` caratteri. */
function valuesAfter(text: string, label: RegExp, read: (window: string) => string | null): Set<string> {
  const found = new Set<string>();
  label.lastIndex = 0;
  for (let match = label.exec(text); match; match = label.exec(text)) {
    const window = text.slice(match.index + match[0].length, match.index + match[0].length + LOOKAHEAD);
    const value = read(window);
    if (value !== null) found.add(value);
  }
  return found;
}

/**
 * Riconosce un modello F24 dal testo estratto e ne legge saldo finale e data di versamento. Ciascun valore vale solo
 * se compare con un solo valore distinto (ripetuto in più copie del modello va bene); altrimenti resta null con
 * l'avviso. Il resto del testo non conta: niente in esso cambia cosa fa il sistema.
 * Da tarare su un modello reale del commercialista: le etichette e i formati sono quelli del modello ministeriale.
 */
export function readF24Text(text: string): F24Reading {
  const flat = text.replace(CONTROL, ' ').replace(/\s+/g, ' ');
  const recognized = F24_MARKERS.some((marker) => marker.test(flat)) && /SALDO\s+FINALE/i.test(flat);
  if (!recognized) return { recognized: false, amount: null, dueOn: null, notices: ['NOT_RECOGNIZED'] };
  const notices: F24Notice[] = [];

  const amounts = valuesAfter(flat, FINAL_BALANCE, (window) => {
    const match = AMOUNT.exec(window);
    if (!match) return null;
    const integer = (match[1] ?? '').replace(/\./g, '').replace(/^0+(?=\d)/, '');
    return `${integer}.${match[2] ?? '00'}`;
  });
  let amount: string | null = null;
  if (amounts.size === 1) amount = [...amounts][0] ?? null;
  else notices.push(amounts.size === 0 ? 'AMOUNT_NOT_FOUND' : 'AMOUNT_AMBIGUOUS');

  const dates = valuesAfter(flat, DUE_LABEL, (window) => {
    const match = DATE.exec(window);
    return match ? validDate(match[1] ?? '', match[2] ?? '', match[3] ?? '') : null;
  });
  let dueOn: string | null = null;
  if (dates.size === 1) dueOn = [...dates][0] ?? null;
  else notices.push(dates.size === 0 ? 'DUE_DATE_NOT_FOUND' : 'DUE_DATE_AMBIGUOUS');

  return { recognized: true, amount, dueOn, notices };
}
