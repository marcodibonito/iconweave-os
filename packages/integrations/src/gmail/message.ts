import { createHash } from 'node:crypto';

// Composizione del messaggio RFC 5322 di un'email in uscita: solo testo semplice UTF-8, un mittente, un destinatario.
// Funzioni pure, senza rete. Intestazioni scritte solo da qui: nessun valore arrivato da fuori diventa un'intestazione
// senza controllo (niente a capo, niente caratteri di controllo, indirizzi in forma semplice). Oggetto non ASCII o
// lungo in parole codificate RFC 2047 (base64, UTF-8, mai una sequenza spezzata); testo in base64 a righe di 76
// caratteri, quindi nessuna riga oltre i limiti della RFC 5322 e nessun problema con i punti a inizio riga.
// Allegati (dal 20/11/2026, solo il PDF di un'offerta): con un allegato il messaggio diventa `multipart/mixed` (parte di
// testo come sempre, poi la parte `application/pdf` in base64 a righe di 76 caratteri con `Content-Disposition:
// attachment`), con un confine deterministico derivato dal contrassegno; senza allegati il messaggio è byte per byte
// quello di prima.
// Nessun Message-ID (dal 16/11/2026): Gmail sostituisce comunque quello fornito con uno proprio, senza conservarlo
// (osservato sulla casella vera). Il messaggio si ritrova con il contrassegno `X-Iconweave-Action`, che Gmail conserva.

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
    readonly field: 'from' | 'to' | 'subject' | 'body' | 'marker' | 'attachment',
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
  /** Contrassegno dell'azione (`X-Iconweave-Action`), da `outboundMarker`. */
  marker: string;
  /** Allegati (oggi al più il PDF dell'offerta). Assente o vuoto ⇒ messaggio di solo testo, come prima. */
  attachments?: readonly OutboundMessageAttachment[];
}

export interface OutboundMessageAttachment {
  /** Nome sicuro: minuscole ASCII, cifre e trattini, `.pdf`. */
  filename: string;
  contentType: 'application/pdf';
  content: Uint8Array;
}

/** Tetto del messaggio composto (Gmail ne accetta 25 MB; il nostro allegato ne pesa al più 2). */
export const OUTBOUND_MESSAGE_MAX_BYTES = 10 * 1024 * 1024;
const ATTACHMENT_FILENAME = /^[a-z0-9]+(?:-[a-z0-9]+)*\.pdf$/;

/** Nome dell'intestazione con il contrassegno dell'azione: serve a ritrovare il messaggio inviato. */
export const OUTBOUND_MARKER_HEADER = 'X-Iconweave-Action';

const digest = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

export function isPlainAddress(value: string): boolean {
  return value.length <= 320 && ADDRESS.test(value);
}

/** Contrassegno deterministico dell'azione (40 cifre esadecimali), nell'intestazione nostra: Gmail lo conserva. */
export function outboundMarker(idempotencyKey: string): string {
  if (!/^[0-9a-f]{64}$/.test(idempotencyKey)) throw new MessageCompositionError('marker', 'Chiave di idempotenza non valida.');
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

/** Byte in base64 a righe di 76 caratteri, a capo CRLF. */
function base64Lines(bytes: Uint8Array): string {
  const encoded = Buffer.from(bytes).toString('base64');
  return (encoded.match(/.{1,76}/g) ?? ['']).join(CRLF);
}

/** Testo in base64 a righe di 76 caratteri, a capo CRLF. */
function encodeBody(body: string): string {
  if (BODY_FORBIDDEN.test(body)) throw new MessageCompositionError('body', 'Il testo contiene caratteri di controllo.');
  const normalized = body.replace(/\r\n?/g, '\n').replace(/\n/g, CRLF);
  return base64Lines(Buffer.from(normalized, 'utf8'));
}

/** Confine delle parti: deterministico, dal contrassegno (i caratteri del base64 non lo contengono mai). */
export const multipartBoundary = (marker: string): string => `iconweave-${marker}`;

/** Messaggio completo (intestazioni, riga vuota, testo), righe terminate da CRLF. */
export function composeMessage(message: OutboundMessage): string {
  if (!isPlainAddress(message.from)) throw new MessageCompositionError('from', 'Mittente non valido.');
  if (!isPlainAddress(message.to)) throw new MessageCompositionError('to', 'Destinatario non valido: un solo indirizzo, senza nome.');
  if (!/^[0-9a-f]{40}$/.test(message.marker)) throw new MessageCompositionError('marker', 'Contrassegno non valido.');
  const common = [
    `From: ${message.from}`,
    `To: ${message.to}`,
    `Subject: ${encodeSubject(message.subject)}`,
    `Date: ${rfc5322Date(message.date)}`,
    `${OUTBOUND_MARKER_HEADER}: ${message.marker}`,
    'MIME-Version: 1.0',
  ];
  const textHeaders = ['Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64'];
  const attachments = message.attachments ?? [];
  if (attachments.length === 0) {
    return `${[...common, ...textHeaders].join(CRLF)}${CRLF}${CRLF}${encodeBody(message.body)}${CRLF}`;
  }
  if (attachments.length > 1) throw new MessageCompositionError('attachment', 'Al più un allegato.');
  const boundary = multipartBoundary(message.marker);
  const parts = [`--${boundary}${CRLF}${textHeaders.join(CRLF)}${CRLF}${CRLF}${encodeBody(message.body)}${CRLF}`];
  for (const attachment of attachments) {
    if (attachment.contentType !== 'application/pdf') throw new MessageCompositionError('attachment', 'Si allega solo un PDF.');
    if (attachment.filename.length > 80 || !ATTACHMENT_FILENAME.test(attachment.filename)) {
      throw new MessageCompositionError('attachment', 'Nome del file dell’allegato non ammesso.');
    }
    if (attachment.content.length === 0) throw new MessageCompositionError('attachment', 'Allegato vuoto.');
    parts.push(
      `--${boundary}${CRLF}` +
        [
          `Content-Type: application/pdf; name="${attachment.filename}"`,
          `Content-Disposition: attachment; filename="${attachment.filename}"`,
          'Content-Transfer-Encoding: base64',
        ].join(CRLF) +
        `${CRLF}${CRLF}${base64Lines(attachment.content)}${CRLF}`,
    );
  }
  // Intestazione ripiegata: con il confine sarebbe oltre i 78 caratteri raccomandati.
  const head = [...common, `Content-Type: multipart/mixed;${CRLF} boundary="${boundary}"`].join(CRLF);
  const composed = `${head}${CRLF}${CRLF}${parts.join('')}--${boundary}--${CRLF}`;
  if (Buffer.byteLength(composed, 'utf8') > OUTBOUND_MESSAGE_MAX_BYTES) {
    throw new MessageCompositionError('attachment', 'Messaggio oltre la dimensione ammessa.');
  }
  return composed;
}

/** Il messaggio nella forma che chiede `users.messages.send` (`raw`, base64url). */
export function toRaw(message: string): string {
  return Buffer.from(message, 'utf8').toString('base64url');
}
