// Ora, data e griglia del mese per l'interfaccia: logica pura, provata in calendar.test.ts.
// Il fuso è fisso sull'Italia (sede dell'azienda): quando il prodotto servirà più aziende, il fuso
// arriverà dalle impostazioni dell'organizzazione.

/** Fuso orario usato per ora, data e saluto. */
export const TIME_ZONE = 'Europe/Rome';

/** Parti di una data in un fuso: mese 1–12, giorno della settimana 1 = lunedì … 7 = domenica. */
export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
}

const WEEKDAYS: readonly string[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Anno, mese, giorno, ora e minuto di `date` nel fuso indicato. */
export function zonedParts(date: Date, timeZone: string = TIME_ZONE): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes): string => parts.find((part) => part.type === type)?.value ?? '';
  return {
    year: Number(read('year')),
    month: Number(read('month')),
    day: Number(read('day')),
    hour: Number(read('hour')),
    minute: Number(read('minute')),
    weekday: WEEKDAYS.indexOf(read('weekday')) + 1,
  };
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** Ora nel formato 24 ore, per esempio "07:45". */
export function timeLabel(parts: Pick<ZonedParts, 'hour' | 'minute'>): string {
  return `${pad(parts.hour)}:${pad(parts.minute)}`;
}

const capitalize = (text: string): string => text.charAt(0).toLocaleUpperCase('it-IT') + text.slice(1);

/** Data estesa in italiano, per esempio "Venerdì 13 novembre 2026". */
export function dateLabel(date: Date, timeZone: string = TIME_ZONE): string {
  const text = new Intl.DateTimeFormat('it-IT', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
  return capitalize(text);
}

/** Nome del mese con l'anno, per esempio "Novembre 2026" (mese 1–12). */
export function monthLabel(year: number, month: number): string {
  const text = new Intl.DateTimeFormat('it-IT', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(
    new Date(Date.UTC(year, month - 1, 1)),
  );
  return capitalize(text);
}

/** Iniziali dei giorni, a partire dal lunedì come si usa in Italia. */
export const WEEKDAY_INITIALS: readonly string[] = ['L', 'M', 'M', 'G', 'V', 'S', 'D'];

export interface CalendarDay {
  /** Data ISO (AAAA-MM-GG), unica nella griglia. */
  iso: string;
  day: number;
  /** false per i giorni del mese precedente o successivo che completano le settimane. */
  inMonth: boolean;
}

/** Le settimane (da lunedì a domenica) che contengono il mese indicato (1–12). */
export function monthGrid(year: number, month: number): CalendarDay[][] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const leading = (first.getUTCDay() + 6) % 7;
  const total = Math.ceil((leading + daysInMonth) / 7) * 7;
  const weeks: CalendarDay[][] = [];
  for (let index = 0; index < total; index += 1) {
    const date = new Date(Date.UTC(year, month - 1, 1 - leading + index));
    const day: CalendarDay = {
      iso: date.toISOString().slice(0, 10),
      day: date.getUTCDate(),
      inMonth: date.getUTCMonth() === month - 1,
    };
    if (index % 7 === 0) weeks.push([day]);
    else weeks[weeks.length - 1]?.push(day);
  }
  return weeks;
}

/** Nomi brevi dei giorni, dal lunedì (striscia della settimana nella Home). */
export const WEEKDAY_SHORT: readonly string[] = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];

export interface WeekDay {
  iso: string;
  year: number;
  month: number;
  day: number;
}

/** I sette giorni (da lunedì a domenica) della settimana che contiene la data indicata, spostata di `offset` settimane. */
export function weekDays(date: Pick<ZonedParts, 'year' | 'month' | 'day'>, offset = 0): WeekDay[] {
  const start = new Date(Date.UTC(date.year, date.month - 1, date.day));
  const monday = date.day - ((start.getUTCDay() + 6) % 7) + offset * 7;
  return Array.from({ length: 7 }, (_, index) => {
    const current = new Date(Date.UTC(date.year, date.month - 1, monday + index));
    return {
      iso: current.toISOString().slice(0, 10),
      year: current.getUTCFullYear(),
      month: current.getUTCMonth() + 1,
      day: current.getUTCDate(),
    };
  });
}

/** Mese spostato di `delta` (anche negativo), con il cambio d'anno. */
export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (((index % 12) + 12) % 12) + 1 };
}

/** Data ISO (AAAA-MM-GG) delle parti indicate. */
export function isoDate(parts: Pick<ZonedParts, 'year' | 'month' | 'day'>): string {
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

/** Giorno segnato nel calendario: punto sotto il numero; con `href` il giorno è un collegamento. */
export interface DayMark {
  iso: string;
  /** Colore del punto: scaduta (rosso), in scadenza (arancione), aperta (verde). */
  tone: 'overdue' | 'due' | 'open';
  href?: string;
  /** Descrizione accessibile, per esempio "2 scadenze aperte". */
  label?: string;
}
