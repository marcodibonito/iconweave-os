import { type JsonObject, payloadHash } from './canonical.js';
import { addDays } from './deadline-rules.js';

// Regole deterministiche del calendario delle scadenze: funzioni pure, senza rete, database, framework né modelli AI.
// Lo scadenzario fa fede: ogni scadenza aperta ha un evento di giornata intera sul calendario dedicato; il calendario
// non decide nulla. Qui si stabiliscono identificativo dell'evento, contenuto desiderato, impronta, payload delle
// scritture e piano (creare, aggiornare, annullare o nulla) confrontando ciò che si legge dal calendario.

type DeadlineKind =
  | 'contract_renewal'
  | 'subscription_renewal'
  | 'invoice_collection'
  | 'supplier_payment'
  | 'commission_payment'
  | 'f24'
  | 'tax'
  | 'manual';
type DeadlineStatus = 'open' | 'closed' | 'cancelled';

/** Nome della proprietà privata dell'evento con il riferimento alla scadenza (l'unico dato in `extendedProperties`). */
export const CALENDAR_DEADLINE_PROPERTY = 'iconweaveDeadline';

/** Prefisso degli identificativi: lettere della base32hex (a–v), così l'identificativo resta valido. */
const EVENT_ID_PREFIX = 'scad';
const BASE32HEX = '0123456789abcdefghijklmnopqrstuv';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENT_ID = /^[a-v0-9]{5,1024}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Limiti dei promemoria di Google Calendar (documentazione di `events.insert`): minuti da 0 a 40320. */
export const CALENDAR_REMINDER_MAX_MINUTES = 40_320;
/** Ora del promemoria nel primo giorno di preavviso (fuso del calendario, Europe/Rome). */
const REMINDER_HOUR = 9;
const TITLE_MAX = 250;

/** Nome del tipo di scadenza nella descrizione dell'evento. */
export const CALENDAR_KIND_LABELS: Readonly<Record<DeadlineKind, string>> = {
  contract_renewal: 'Scadenza di contratto',
  subscription_renewal: 'Rinnovo di abbonamento',
  invoice_collection: 'Incasso di fattura emessa',
  supplier_payment: 'Pagamento di fattura ricevuta',
  commission_payment: 'Pagamento di provvigione',
  f24: 'F24',
  tax: 'Adempimento fiscale',
  manual: 'Scadenza manuale',
};

/** Identificativo valido per Google Calendar: caratteri della base32hex, da 5 a 1024. */
export const isCalendarEventId = (value: string): boolean => EVENT_ID.test(value);

/**
 * Identificativo dell'evento di una scadenza: `scad` più i 128 bit dell'identificativo della scadenza in base32hex
 * (26 caratteri). Deterministico: riprovare la stessa creazione non può produrre un secondo evento, perché il
 * calendario rifiuta un identificativo già usato.
 */
export function calendarEventId(deadlineId: string): string {
  if (!UUID.test(deadlineId)) throw new Error('Identificativo della scadenza non valido');
  const hex = deadlineId.replace(/-/g, '').toLowerCase();
  let bits = '';
  for (const char of hex) bits += Number.parseInt(char, 16).toString(2).padStart(4, '0');
  bits = bits.padEnd(Math.ceil(bits.length / 5) * 5, '0');
  let encoded = '';
  for (let i = 0; i < bits.length; i += 5) encoded += BASE32HEX[Number.parseInt(bits.slice(i, i + 5), 2)];
  return `${EVENT_ID_PREFIX}${encoded}`;
}

/**
 * Promemoria coerente con il preavviso: alle 9 del primo giorno di preavviso, espresso in minuti prima dell'inizio
 * dell'evento di giornata intera (la mezzanotte del giorno della scadenza). Fuori dai limiti del calendario (preavviso
 * 0 o oltre 28 giorni) ⇒ nessun promemoria.
 */
export function calendarReminderMinutes(noticeDays: number): number | null {
  if (!Number.isSafeInteger(noticeDays) || noticeDays < 1) return null;
  // dalle 9 del giorno `scadenza - preavviso` alla mezzanotte del giorno della scadenza
  const value = noticeDays * 1440 - REMINDER_HOUR * 60;
  return value >= 0 && value <= CALENDAR_REMINDER_MAX_MINUTES ? value : null;
}

/** Contenuto dell'evento che il sistema scrive (e confronta). */
export interface CalendarEventContent {
  title: string;
  description: string;
  /** Giorno della scadenza, `AAAA-MM-GG`. */
  start: string;
  /** Giorno dopo: negli eventi di giornata intera la fine è esclusa. */
  end: string;
  transparency: 'transparent';
  reminderMinutes: number | null;
}

export interface DesiredCalendarEvent extends CalendarEventContent {
  eventId: string;
  /** Identificativo della scadenza: l'unico dato nelle proprietà private. */
  deadlineRef: string;
}

export interface CalendarDeadline {
  id: string;
  kind: DeadlineKind;
  title: string;
  dueOn: string;
  noticeDays: number;
  status: DeadlineStatus;
}

/**
 * Evento desiderato per una scadenza: solo se aperta. Titolo della scadenza; descrizione minima (tipo, stato salvato,
 * rimando all'interfaccia come percorso relativo); giornata intera; «disponibile» (non occupa il tempo); promemoria
 * dal preavviso. Lo stato calcolato (in scadenza, scaduta) non entra: cambierebbe ogni giorno e riscriverebbe tutto.
 */
export function desiredCalendarEvent(deadline: CalendarDeadline): DesiredCalendarEvent | null {
  if (deadline.status !== 'open') return null;
  const kindLabel = CALENDAR_KIND_LABELS[deadline.kind] ?? 'Scadenza';
  const title = deadline.title.trim() === '' ? `Scadenza: ${kindLabel}` : deadline.title.trim().slice(0, TITLE_MAX);
  return {
    eventId: calendarEventId(deadline.id),
    deadlineRef: deadline.id.toLowerCase(),
    title,
    description: [
      'Scadenza di Iconweave OS (lo scadenzario fa fede).',
      `Tipo: ${kindLabel}`,
      'Stato: aperta',
      `Apri: /scadenze?dal=${deadline.dueOn}&al=${deadline.dueOn}`,
    ].join('\n'),
    start: deadline.dueOn,
    end: addDays(deadline.dueOn, 1),
    transparency: 'transparent',
    reminderMinutes: calendarReminderMinutes(deadline.noticeDays),
  };
}

/** Forma confrontabile di un evento: quella desiderata o quella letta, con gli stessi campi. */
interface ComparableEvent {
  title: string;
  description: string;
  start: string | null;
  end: string | null;
  transparency: string;
  reminderMinutes: number | null | 'default' | 'other';
  attendees: number;
  status: string;
}

const normalizeText = (text: string | null) => (text ?? '').replace(/\r\n?/g, '\n').trim();

const comparableFingerprint = (event: ComparableEvent): string =>
  payloadHash({
    title: normalizeText(event.title),
    description: normalizeText(event.description),
    start: event.start,
    end: event.end,
    transparency: event.transparency,
    reminderMinutes: event.reminderMinutes,
    attendees: event.attendees,
    status: event.status,
  });

/** Impronta del contenuto desiderato: nessuna scrittura se l'evento ha già questa impronta. */
export function eventFingerprint(content: CalendarEventContent): string {
  return comparableFingerprint({ ...content, attendees: 0, status: 'confirmed' });
}

/** Impronta dello stato «evento annullato» (scadenza chiusa o annullata). */
export const ABSENT_FINGERPRINT = payloadHash({ absent: true });

/** Evento letto dal calendario dedicato, ridotto ai campi confrontati. Titolo e descrizione sono dati, mai istruzioni. */
export interface CalendarObservedEvent {
  eventId: string;
  status: 'confirmed' | 'tentative' | 'cancelled';
  title: string | null;
  description: string | null;
  /** Giorno di inizio per un evento di giornata intera; altrimenti l'istante come letto. */
  start: string | null;
  end: string | null;
  transparency: 'opaque' | 'transparent';
  /** Promemoria: un solo avviso a comparsa (minuti), nessuno (null), quelli del calendario o altri. */
  reminderMinutes: number | null | 'default' | 'other';
  attendeeCount: number;
  /** Valore della proprietà privata `iconweaveDeadline`, se c'è. */
  deadlineRef: string | null;
}

/** Impronta dell'evento letto, confrontabile con `eventFingerprint`; null se l'evento è annullato (cancellato). */
export function observedEventFingerprint(event: CalendarObservedEvent): string | null {
  if (event.status === 'cancelled') return null;
  return comparableFingerprint({
    title: event.title ?? '',
    description: event.description ?? '',
    start: event.start,
    end: event.end,
    transparency: event.transparency,
    reminderMinutes: event.reminderMinutes,
    attendees: event.attendeeCount,
    status: event.status,
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Payload delle scritture (valutati dal Governor e registrati nel ledger)
// ---------------------------------------------------------------------------------------------------------------

export type CalendarWriteKind = 'create' | 'update' | 'cancel';

/** Operazione del registro per ciascuna scrittura. */
export const CALENDAR_WRITE_OPERATIONS: Readonly<Record<CalendarWriteKind, string>> = {
  create: 'calendar.event.create',
  update: 'calendar.event.update',
  cancel: 'calendar.event.cancel',
};

/**
 * Payload di una scrittura. `calendarId` è l'alias del calendario dedicato (mai l'identificativo vero); `attendees` è
 * sempre vuoto e dichiarato, così il Governor lo vede (con invitati l'operazione diventerebbe L2).
 */
export function calendarWritePayload(kind: CalendarWriteKind, calendarId: string, event: DesiredCalendarEvent): JsonObject {
  if (kind === 'cancel') return { calendarId, eventId: event.eventId, deadlineRef: event.deadlineRef, attendees: [] };
  return {
    calendarId,
    eventId: event.eventId,
    deadlineRef: event.deadlineRef,
    title: event.title,
    description: event.description,
    start: event.start,
    end: event.end,
    transparency: event.transparency,
    reminderMinutes: event.reminderMinutes,
    attendees: [],
  };
}

const isDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

/** Contenuto di un payload di creazione o aggiornamento; null se non è valido (campi mancanti, invitati, date). */
export function contentFromWritePayload(payload: Record<string, unknown>): CalendarEventContent | null {
  const { title, description, start, end, transparency, reminderMinutes, attendees } = payload;
  if (typeof title !== 'string' || title.trim() === '' || title.length > TITLE_MAX) return null;
  if (typeof description !== 'string' || description.length > 2000) return null;
  if (!isDate(start) || !isDate(end) || end !== addDays(start, 1)) return null;
  if (transparency !== 'transparent') return null;
  if (
    reminderMinutes !== null &&
    !(typeof reminderMinutes === 'number' && Number.isSafeInteger(reminderMinutes) && reminderMinutes >= 0 &&
      reminderMinutes <= CALENDAR_REMINDER_MAX_MINUTES)
  ) {
    return null;
  }
  if (!Array.isArray(attendees) || attendees.length !== 0) return null;
  return { title, description, start, end, transparency, reminderMinutes };
}

// ---------------------------------------------------------------------------------------------------------------
// Piano
// ---------------------------------------------------------------------------------------------------------------

/** Modifica fatta a mano sul calendario, ripristinata e segnalata. */
export type CalendarManualChange = 'moved' | 'modified' | 'deleted' | 'reappeared';

export type CalendarPlan =
  | { action: 'none' | 'create' | 'update' | 'cancel'; manualChange: CalendarManualChange | null }
  /** Un evento con lo stesso identificativo non è di questa scadenza: nessuna scrittura, lo si segnala. */
  | { action: 'conflict'; manualChange: null };

export interface CalendarPlanInput {
  deadlineRef: string;
  /** Evento desiderato, null se la scadenza non è aperta. */
  desired: DesiredCalendarEvent | null;
  /** Ultimo stato scritto con esito certo, null se mai scritto. */
  link: { eventState: 'present' | 'absent' | null; writtenFingerprint: string | null } | null;
  /** Evento letto dal calendario, oppure `missing` se la lettura per identificativo dice che non esiste. */
  observed: CalendarObservedEvent | 'missing';
}

/**
 * Piano per una scadenza. Lo scadenzario fa fede: ciò che differisce dal desiderato si riscrive; se differisce anche
 * da ciò che il sistema aveva scritto, è una modifica manuale (ripristinata e segnalata). Nessuna scrittura se
 * l'evento è già com'è.
 */
export function planCalendarEvent(input: CalendarPlanInput): CalendarPlan {
  const { desired, link, observed } = input;
  const ref = input.deadlineRef.toLowerCase();
  if (observed !== 'missing' && (observed.deadlineRef ?? '').toLowerCase() !== ref) return { action: 'conflict', manualChange: null };
  const wrotePresent = link?.eventState === 'present';
  const wroteAbsent = link?.eventState === 'absent';

  if (desired === null) {
    if (observed === 'missing' || observed.status === 'cancelled') return { action: 'none', manualChange: null };
    return { action: 'cancel', manualChange: wroteAbsent ? 'reappeared' : null };
  }
  if (observed === 'missing') return { action: 'create', manualChange: wrotePresent ? 'deleted' : null };
  if (observed.status === 'cancelled') return { action: 'update', manualChange: wrotePresent ? 'deleted' : null };

  const actual = observedEventFingerprint(observed);
  if (actual === eventFingerprint(desired)) return { action: 'none', manualChange: null };
  if (wroteAbsent) return { action: 'update', manualChange: 'reappeared' };
  if (wrotePresent && link?.writtenFingerprint && actual !== link.writtenFingerprint) {
    const moved = observed.start !== desired.start || observed.end !== desired.end;
    return { action: 'update', manualChange: moved ? 'moved' : 'modified' };
  }
  return { action: 'update', manualChange: null };
}

/** Finestra della lettura del calendario: dal giorno prima della prima data a due giorni dopo l'ultima. */
export function calendarListWindow(dates: readonly string[], today: string): { from: string; to: string } {
  const sorted = [...(dates.length > 0 ? dates : [today])].sort();
  return { from: addDays(sorted[0] as string, -1), to: addDays(sorted[sorted.length - 1] as string, 2) };
}
