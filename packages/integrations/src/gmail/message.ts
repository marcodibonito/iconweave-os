import { createHash } from 'node:crypto';

// Composizione del messaggio RFC 5322 di un'email in uscita: solo testo semplice UTF-8, un mittente, un destinatario.
// Funzioni pure, senza rete. Intestazioni scritte solo da qui: nessun valore arrivato da fuori diventa un'intestazione
// senza controllo (niente a capo, niente caratteri di controllo, indirizzi in forma semplice). Oggetto non ASCII o
// lungo in parole codificate RFC 2047 (base64, UTF-8, mai una sequenza spezzata); testo in base64 a righe di 76
// caratteri, quindi nessuna riga oltre i limiti della RFC 5322 e nessun problema con i punti a inizio riga.

const CRLF = '\r\n';
const ADDRESS = /^[^\s@,;:<>()[\]"\\]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
// C0 (tranne nessuno: l'oggetto è una riga), DEL, C1, separatori di riga e paragrafo Unicode.
const SUBJECT_FORBIDDEN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
// Nel testo: a capo e tabulazione ammessi, gli altri caratteri di controllo no.
const BODY_FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;
const PRINTABLE_ASCII = /^[\u0020-\u007e]*$/;

/** Byte di testo per parola codificata: 36 byte ⇒ 48 caratteri base64 ⇒ parola di 60 caratteri (tetto 75). */
const ENCODED_WORD_BYTES = 36;
const MAX_HEADER_LINE = 78;

export class MessageCompositionError extends Error {
  constructor(
    readonly field: 'from' | 'to' | 'subject' | 'body' | 'messageId',
    message: string,
  ) {
    super(message);
    this.name = 'MessageCompositionError';
  }
}

export interface OutboundMessage {
  from: string;
  to: string;
  subject: string;
  /** Testo semplice; gli a capo diventano CRLF. */
  body: string;
  date: Date;
  /** Message-ID completo di parentesi angolari, da `outboundMessageId`. */
  messageId: string;
  /** Contrassegno dell'azione (`X-Iconweave-Action`), da `outboundMarker`. */
  marker: string;
}

/** Nome dell'intestazione con il contrassegno dell'azione: serve a ritrovare il messaggio inviato. */
export const OUTBOUND_MARKER_HEADER = 'X-Iconweave-Action';

const digest = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

export function isPlainAddress(value: string): boolean {
  return value.length <= 320 && ADDRESS.test(value);
}

/**
 * Message-ID deterministico dalla chiave di idempotenza: stessa azione ⇒ stesso identificativo, così l'invio si
 * ritrova in «Posta inviata» con `rfc822msgid:`. Dominio della casella mittente.
 */
export function outboundMessageId(idempotencyKey: string, mailbox: string): string {
  if (!/^[0-9a-f]{64}$/.test(idempotencyKey)) throw new MessageCompositionError('messageId', 'Chiave di idempotenza non valida.');
  if (!isPlainAddress(mailbox)) throw new MessageCompositionError('from', 'Casella mittente non valida.');
  const domain = mailbox.slice(mailbox.lastIndexOf('@') + 1).toLowerCase();
  return `<iw-${digest(`iconweave-mail|${idempotencyKey}`).slice(0, 32)}@${domain}>`;
}

/** Seconda chiave deterministica (40 cifre esadecimali), in un'intestazione nostra: resta anche se Gmail sostituisse il Message-ID. */
export function outboundMarker(idempotencyKey: string): string {
  if (!/^[0-9a-f]{64}$/.test(idempotencyKey)) throw new MessageCompositionError('messageId', 'Chiave di idempotenza non valida.');
  return digest(`iconweave-mail-marker|${idempotencyKey}`).slice(0, 40);
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** Data RFC 5322 in UTC (`Sun, 15 Nov 2026 10:00:00 +0000`). */
export function rfc5322Date(date: Date): string {
  if (Number.isNaN(date.getTime())) throw new MessageCompositionError('body', 'Data non valida.');
  return (
    `${DAYS[date.getUTCDay()]}, ${pad(date.getUTCDate())} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} +0000`
  );
}

/**
 * Valore dell'intestazione Subject (dopo `Subject: `). ASCII stampabile e corto ⇒ così com'è; altrimenti parole
 * codificate `=?UTF-8?B?…?=` di al più 36 byte ciascuna, separate da CRLF e spazio (ripiegatura), mai a metà di un
 * carattere.
 */
export function encodeSubject(subject: string): string {
  if (SUBJECT_FORBIDDEN.test(subject)) throw new MessageCompositionError('subject', "L'oggetto contiene a capo o caratteri di controllo.");
  if (subject.trim() === '') throw new MessageCompositionError('subject', 'Oggetto vuoto.');
  if (PRINTABLE_ASCII.test(subject) && `Subject: ${subject}`.length <= MAX_HEADER_LINE && !/=\?/.test(subject)) return subject;
  const words: string[] = [];
  let chunk = '';
  for (const char of subject) {
    if (Buffer.byteLength(chunk + char, 'utf8') > ENCODED_WORD_BYTES) {
      words.push(chunk);
      chunk = '';
    }
    chunk += char;
  }
  if (chunk !== '') words.push(chunk);
  return words.map((word) => `=?UTF-8?B?${Buffer.from(word, 'utf8').toString('base64')}?=`).join(`${CRLF} `);
}

/** Testo in base64 a righe di 76 caratteri, a capo CRLF. */
function encodeBody(body: string): string {
  if (BODY_FORBIDDEN.test(body)) throw new MessageCompositionError('body', 'Il testo contiene caratteri di controllo.');
  const normalized = body.replace(/\r\n?/g, '\n').replace(/\n/g, CRLF);
  const encoded = Buffer.from(normalized, 'utf8').toString('base64');
  return (encoded.match(/.{1,76}/g) ?? ['']).join(CRLF);
}

/** Messaggio completo (intestazioni, riga vuota, testo), righe terminate da CRLF. */
export function composeMessage(message: OutboundMessage): string {
  if (!isPlainAddress(message.from)) throw new MessageCompositionError('from', 'Mittente non valido.');
  if (!isPlainAddress(message.to)) throw new MessageCompositionError('to', 'Destinatario non valido: un solo indirizzo, senza nome.');
  if (!/^<iw-[0-9a-f]{32}@[A-Za-z0-9.-]+>$/.test(message.messageId)) throw new MessageCompositionError('messageId', 'Message-ID non valido.');
  if (!/^[0-9a-f]{40}$/.test(message.marker)) throw new MessageCompositionError('messageId', 'Contrassegno non valido.');
  const headers = [
    `From: ${message.from}`,
    `To: ${message.to}`,
    `Subject: ${encodeSubject(message.subject)}`,
    `Date: ${rfc5322Date(message.date)}`,
    `Message-ID: ${message.messageId}`,
    `${OUTBOUND_MARKER_HEADER}: ${message.marker}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
  ];
  return `${headers.join(CRLF)}${CRLF}${CRLF}${encodeBody(message.body)}${CRLF}`;
}

/** Il messaggio nella forma che chiede `users.messages.send` (`raw`, base64url). */
export function toRaw(message: string): string {
  return Buffer.from(message, 'utf8').toString('base64url');
}
