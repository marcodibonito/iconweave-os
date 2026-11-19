// Regole dell'invio di email con il consenso del proprietario (puntata 21): pure, deterministiche, dichiarate.
// - Destinatari: un solo indirizzo, preso dall'anagrafica dell'azienda; si confronta in minuscolo, senza spazi.
// - Contenuto: solo testo semplice, con tetti dichiarati; un a capo nell'oggetto o un carattere di controllo nel
//   testo è un rifiuto, non una correzione silenziosa (così ciò che il proprietario approva è ciò che parte).
// - Sollecito di pagamento: un modello (oggetto e testo) con campi `{{nome}}` sostituiti da codice, mai da un modello
//   AI (D03 aperta). Campi ammessi dichiarati; un campo sconosciuto è un errore alla modifica del modello.
// Il testo di una email è un dato (regola 11): queste regole non lo interpretano, ne controllano solo la forma.

import { formatCents } from './commission-rules.js';
import { daysOverdue } from './finance-rules.js';
import { normalizeAddress } from './mail-rules.js';

// ---------------------------------------------------------------------------------------------------------------
// Tetti e forma del contenuto
// ---------------------------------------------------------------------------------------------------------------

/** Caratteri massimi dell'oggetto (dopo la sostituzione dei campi, per i solleciti). */
export const OUTBOUND_SUBJECT_MAX = 250;
/** Caratteri massimi del testo. */
export const OUTBOUND_BODY_MAX = 20_000;
/** Righe massime del testo. */
export const OUTBOUND_BODY_MAX_LINES = 1_000;

export type OutboundContentIssueCode =
  | 'SUBJECT_REQUIRED'
  | 'SUBJECT_TOO_LONG'
  | 'SUBJECT_LINE_BREAK'
  | 'SUBJECT_CONTROL_CHAR'
  | 'BODY_REQUIRED'
  | 'BODY_TOO_LONG'
  | 'BODY_TOO_MANY_LINES'
  | 'BODY_CONTROL_CHAR';

export interface OutboundContentIssue {
  field: 'subject' | 'body';
  code: OutboundContentIssueCode;
  message: string;
}

// Controllo C0 (tranne tabulazione e a capo, ammessi solo nel testo), DEL, C1, separatori di riga e paragrafo,
// segni di direzione e caratteri invisibili di formato: un'email di solo testo non ne ha bisogno e possono nascondere
// contenuto diverso da quello che il proprietario legge.
const SUBJECT_FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]/u;
const BODY_FORBIDDEN = SUBJECT_FORBIDDEN;
const LINE_BREAK = /[\r\n]/;

/** Lunghezza in caratteri (punti di codice), non in unità UTF-16: un'emoji vale uno. */
export const charLength = (value: string): number => Array.from(value).length;

/**
 * Testo dell'email in forma canonica: a capo `\r\n` e `\r` diventano `\n`, normalizzazione Unicode NFC, spazi in coda
 * alle righe e righe vuote in fondo tolti. Il resto resta com'è (anche markup, indirizzi, «istruzioni»: è un dato).
 */
export function canonicalBody(value: string): string {
  return value
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/u, ''))
    .join('\n')
    .replace(/\n+$/u, '')
    .replace(/^\n+/u, '');
}

/** Oggetto in forma canonica: NFC, spazi in testa e in coda tolti. Gli a capo NON si tolgono: sono un errore. */
export const canonicalSubject = (value: string): string => value.normalize('NFC').trim();

/**
 * Controlla oggetto e testo già in forma canonica. Nessuna correzione: chi scrive vede l'errore accanto al campo.
 * Lista vuota ⇒ contenuto ammesso.
 */
export function checkOutboundContent(input: { subject: string; body: string }): OutboundContentIssue[] {
  const issues: OutboundContentIssue[] = [];
  const { subject, body } = input;
  if (subject === '') issues.push({ field: 'subject', code: 'SUBJECT_REQUIRED', message: "Manca l'oggetto." });
  else if (LINE_BREAK.test(subject)) {
    issues.push({ field: 'subject', code: 'SUBJECT_LINE_BREAK', message: "L'oggetto deve stare su una sola riga." });
  } else if (SUBJECT_FORBIDDEN.test(subject)) {
    issues.push({ field: 'subject', code: 'SUBJECT_CONTROL_CHAR', message: "L'oggetto contiene caratteri di controllo o invisibili." });
  } else if (charLength(subject) > OUTBOUND_SUBJECT_MAX) {
    issues.push({ field: 'subject', code: 'SUBJECT_TOO_LONG', message: `L'oggetto supera ${OUTBOUND_SUBJECT_MAX} caratteri.` });
  }
  if (body.trim() === '') issues.push({ field: 'body', code: 'BODY_REQUIRED', message: 'Manca il testo.' });
  else if (BODY_FORBIDDEN.test(body)) {
    issues.push({ field: 'body', code: 'BODY_CONTROL_CHAR', message: 'Il testo contiene caratteri di controllo o invisibili.' });
  } else if (charLength(body) > OUTBOUND_BODY_MAX) {
    issues.push({ field: 'body', code: 'BODY_TOO_LONG', message: `Il testo supera ${OUTBOUND_BODY_MAX} caratteri.` });
  } else if (body.split('\n').length > OUTBOUND_BODY_MAX_LINES) {
    issues.push({ field: 'body', code: 'BODY_TOO_MANY_LINES', message: `Il testo supera ${OUTBOUND_BODY_MAX_LINES} righe.` });
  }
  return issues;
}

// ---------------------------------------------------------------------------------------------------------------
// Destinatari
// ---------------------------------------------------------------------------------------------------------------

/** Indirizzo come si confronta: minuscolo, senza spazi; null se non è un indirizzo valido. */
export const normalizeRecipient = (value: string | null | undefined): string | null => normalizeAddress(value);

/**
 * Il destinatario è ammesso se, normalizzato, coincide con uno degli indirizzi dell'anagrafica indicati (quelli del
 * record scelto). Un indirizzo non valido non è mai ammesso.
 */
export function recipientAllowed(recipient: string, registry: readonly (string | null)[]): boolean {
  const wanted = normalizeRecipient(recipient);
  if (wanted === null) return false;
  return registry.some((address) => normalizeRecipient(address) === wanted);
}

/** Da dove viene l'indirizzo di un sollecito: l'email del cliente, altrimenti quella del referente principale. */
export type ReminderRecipientSource = 'client' | 'primary_contact';

export function reminderRecipient(input: {
  clientEmail: string | null;
  primaryContact: { id: string; email: string | null } | null;
}): { address: string; source: ReminderRecipientSource; contactId: string | null } | null {
  const own = normalizeRecipient(input.clientEmail);
  if (own) return { address: own, source: 'client', contactId: null };
  const contact = input.primaryContact ? normalizeRecipient(input.primaryContact.email) : null;
  if (contact && input.primaryContact) return { address: contact, source: 'primary_contact', contactId: input.primaryContact.id };
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Rate scadute del sollecito (stessa regola dello scaduto del cruscotto)
// ---------------------------------------------------------------------------------------------------------------

/** Una rata come la legge il database: già solo emesse, valide (non rimosse), non pagate, non stornate. */
export interface ReminderInstallmentInput {
  invoiceId: string;
  installmentId: string;
  invoiceNumber: string;
  issueDate: string;
  documentType: string;
  currency: string;
  dueDate: string | null;
  /** Importo residuo della rata in centesimi (la rata non pagata è dovuta per intero). */
  amountCents: bigint;
}

export interface ReminderInstallment extends ReminderInstallmentInput {
  dueDate: string;
  daysOverdue: number;
}

/**
 * Rate sollecitabili alla data `today`: fatture (non note di credito) in euro con la scadenza prima di oggi (il giorno
 * della scadenza non è scaduto, come nel cruscotto), importo positivo. Ordine: scadenza più vecchia prima, poi data del
 * documento, numero e identificativo della rata (ordine totale e stabile).
 */
export function overdueReminderInstallments(items: readonly ReminderInstallmentInput[], today: string): ReminderInstallment[] {
  return items
    .filter((item) => item.documentType === 'invoice' && item.currency === 'EUR' && item.amountCents > 0n && item.dueDate !== null)
    .map((item) => ({ ...item, dueDate: item.dueDate as string, daysOverdue: daysOverdue(item.dueDate as string, today) }))
    .filter((item) => item.daysOverdue > 0)
    .sort(
      (a, b) =>
        compare(a.dueDate, b.dueDate) ||
        compare(a.issueDate, b.issueDate) ||
        compare(a.invoiceNumber, b.invoiceNumber) ||
        compare(a.installmentId, b.installmentId),
    );
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// ---------------------------------------------------------------------------------------------------------------
// Formato in italiano
// ---------------------------------------------------------------------------------------------------------------

/** Centesimi ⇒ «1.234,56 €» (separatore delle migliaia punto, decimali con la virgola). */
export function formatEuroIt(cents: bigint): string {
  const [integer = '0', decimals = '00'] = formatCents(cents < 0n ? -cents : cents).split('.');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${cents < 0n ? '-' : ''}${grouped},${decimals} €`;
}

/** «2026-11-05» ⇒ «05/11/2026». */
export function formatDateIt(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new RangeError(`Data non valida: ${date.slice(0, 20)}`);
  return `${match[3]}/${match[2]}/${match[1]}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Modello del sollecito
// ---------------------------------------------------------------------------------------------------------------

/**
 * Campi del modello, con la loro descrizione. `multiline`: il valore occupa più righe, quindi è ammesso solo nel testo.
 */
export const REMINDER_TEMPLATE_FIELDS = {
  cliente: { multiline: false, description: 'Nome del cliente, come in anagrafica' },
  azienda: { multiline: false, description: "Nome dell'azienda che scrive" },
  data_oggi: { multiline: false, description: 'Data di oggi a Roma (GG/MM/AAAA)' },
  totale_scaduto: { multiline: false, description: 'Totale scaduto delle rate elencate (per esempio 1.234,56 €)' },
  numero_fatture: { multiline: false, description: 'Quante fatture hanno almeno una rata scaduta' },
  fatture: {
    multiline: true,
    description: 'Elenco delle rate scadute, una per riga: numero e data della fattura, scadenza, importo residuo, giorni di ritardo',
  },
} as const;

export type ReminderTemplateField = keyof typeof REMINDER_TEMPLATE_FIELDS;
export const REMINDER_TEMPLATE_FIELD_NAMES = Object.keys(REMINDER_TEMPLATE_FIELDS) as ReminderTemplateField[];

export interface ReminderTemplate {
  subject: string;
  body: string;
}

/** Modello predefinito proposto: sobrio, in italiano. Il proprietario lo conferma (o lo cambia) prima dell'uso. */
export const DEFAULT_PAYMENT_REMINDER_TEMPLATE: ReminderTemplate = Object.freeze({
  subject: 'Promemoria di pagamento - {{azienda}}',
  body: [
    'Gentile {{cliente}},',
    '',
    'dai nostri archivi, alla data del {{data_oggi}}, risultano scadute e non ancora saldate le seguenti rate:',
    '',
    '{{fatture}}',
    '',
    'Totale scaduto: {{totale_scaduto}}',
    '',
    'Se il pagamento è già stato effettuato, la preghiamo di non tenere conto di questo messaggio e, se possibile, di',
    'inviarci gli estremi del bonifico. Per qualsiasi chiarimento resto a disposizione.',
    '',
    'Cordiali saluti,',
    '{{azienda}}',
  ].join('\n'),
});

export type TemplateIssueCode =
  | 'TEMPLATE_FIELD_UNKNOWN'
  | 'TEMPLATE_FIELD_NOT_ALLOWED_IN_SUBJECT'
  | 'TEMPLATE_SYNTAX'
  | OutboundContentIssueCode;

export interface TemplateIssue {
  field: 'subject' | 'body';
  code: TemplateIssueCode;
  message: string;
}

const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** Campi usati in un testo del modello, con i nomi sconosciuti e gli errori di sintassi (graffe spaiate). */
function scan(text: string): { fields: string[]; syntax: boolean } {
  const fields: string[] = [];
  for (const match of text.matchAll(PLACEHOLDER)) fields.push(match[1] ?? '');
  const rest = text.replace(PLACEHOLDER, '');
  return { fields, syntax: rest.includes('{{') || rest.includes('}}') };
}

/**
 * Controllo del modello alla modifica: forma come una email (oggetto su una riga, tetti, caratteri ammessi), campi
 * solo tra quelli dichiarati, `{{fatture}}` solo nel testo, graffe doppie solo intorno a un campo. Lista vuota ⇒ ok.
 * Il tetto dell'oggetto vale per il modello e di nuovo dopo la sostituzione (alla preparazione del sollecito).
 */
export function checkReminderTemplate(template: ReminderTemplate): TemplateIssue[] {
  const issues: TemplateIssue[] = [...checkOutboundContent(template)];
  for (const part of ['subject', 'body'] as const) {
    const { fields, syntax } = scan(template[part]);
    if (syntax) {
      issues.push({ field: part, code: 'TEMPLATE_SYNTAX', message: 'Graffe doppie spaiate: un campo si scrive {{nome}}.' });
    }
    const unknown = [...new Set(fields.filter((name) => !(REMINDER_TEMPLATE_FIELD_NAMES as string[]).includes(name)))];
    if (unknown.length > 0) {
      issues.push({
        field: part,
        code: 'TEMPLATE_FIELD_UNKNOWN',
        message: `Campi sconosciuti: ${unknown.map((name) => `{{${name.slice(0, 40)}}}`).join(', ')}. Ammessi: ${REMINDER_TEMPLATE_FIELD_NAMES.map((n) => `{{${n}}}`).join(', ')}.`,
      });
    }
    if (part === 'subject') {
      const multiline = fields.filter((name) => REMINDER_TEMPLATE_FIELDS[name as ReminderTemplateField]?.multiline);
      if (multiline.length > 0) {
        issues.push({
          field: 'subject',
          code: 'TEMPLATE_FIELD_NOT_ALLOWED_IN_SUBJECT',
          message: "{{fatture}} occupa più righe: si usa solo nel testo, non nell'oggetto.",
        });
      }
    }
  }
  return issues;
}

/** Dati del sollecito di un cliente, letti dal database. */
export interface ReminderData {
  clientName: string;
  companyName: string;
  /** Oggi a Roma (AAAA-MM-GG). */
  today: string;
  installments: readonly ReminderInstallment[];
}

export interface RenderedReminder {
  subject: string;
  body: string;
  totalCents: bigint;
  invoiceCount: number;
}

/** Valore su una sola riga: caratteri di controllo e a capo diventano spazi (un nome in anagrafica non spezza l'oggetto). */
export const oneLine = (value: string): string =>
  value
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const dayWord = (days: number) => (days === 1 ? '1 giorno' : `${days} giorni`);

/** Riga dell'elenco per una rata: «- Fattura n. 12 del 01/10/2026, scadenza 31/10/2026: 1.234,56 € (15 giorni di ritardo)». */
export function reminderLine(item: ReminderInstallment): string {
  return `- Fattura n. ${oneLine(item.invoiceNumber)} del ${formatDateIt(item.issueDate)}, scadenza ${formatDateIt(item.dueDate)}: ${formatEuroIt(item.amountCents)} (${dayWord(item.daysOverdue)} di ritardo)`;
}

export class ReminderRenderError extends Error {
  constructor(
    readonly code: 'NOTHING_OVERDUE' | 'TEMPLATE_INVALID' | 'CONTENT_INVALID',
    message: string,
    readonly issues: readonly TemplateIssue[] = [],
  ) {
    super(message);
    this.name = 'ReminderRenderError';
  }
}

/**
 * Sostituisce i campi del modello con i dati del cliente: deterministico, nessun testo inventato. Il risultato passa di
 * nuovo dal controllo del contenuto (per esempio un oggetto che, con un nome lungo, supera il tetto ⇒ errore).
 */
export function renderPaymentReminder(template: ReminderTemplate, data: ReminderData): RenderedReminder {
  const templateIssues = checkReminderTemplate(template);
  if (templateIssues.length > 0) throw new ReminderRenderError('TEMPLATE_INVALID', 'Modello del sollecito non valido.', templateIssues);
  if (data.installments.length === 0) throw new ReminderRenderError('NOTHING_OVERDUE', 'Nessuna rata scaduta da sollecitare.');
  const totalCents = data.installments.reduce((sum, item) => sum + item.amountCents, 0n);
  const invoiceCount = new Set(data.installments.map((item) => item.invoiceId)).size;
  const values: Record<ReminderTemplateField, string> = {
    cliente: oneLine(data.clientName),
    azienda: oneLine(data.companyName),
    data_oggi: formatDateIt(data.today),
    totale_scaduto: formatEuroIt(totalCents),
    numero_fatture: String(invoiceCount),
    fatture: data.installments.map(reminderLine).join('\n'),
  };
  const fill = (text: string) => text.replace(PLACEHOLDER, (_match, name: string) => values[name as ReminderTemplateField]);
  const subject = canonicalSubject(fill(template.subject));
  const body = canonicalBody(fill(template.body));
  const issues = checkOutboundContent({ subject, body });
  if (issues.length > 0) {
    throw new ReminderRenderError('CONTENT_INVALID', issues.map((issue) => issue.message).join(' '), issues);
  }
  return { subject, body, totalCents, invoiceCount };
}
