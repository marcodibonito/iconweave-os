// Vista del mese della pagina Calendario: mese dall'indirizzo (?mese=AAAA-MM), primo e ultimo giorno, scadenze per
// giorno. Le date delle scadenze sono date di calendario (AAAA-MM-GG) e non passano mai da un fuso: niente
// slittamenti di un giorno. Il mese di oggi viene dalla data dell'API (Europe/Rome). Provato in calendar-view.test.ts.
import type { SearchParams } from './list-params';

export interface YearMonth {
  year: number;
  month: number;
}

/** Nome del parametro del mese nell'indirizzo della pagina. */
export const MONTH_PARAM = 'mese';

const pad = (value: number): string => String(value).padStart(2, '0');

/** Mese `AAAA-MM` dall'indirizzo, tra il 2000 e il 2100; altrimenti null. */
export function parseMonth(value: string | string[] | undefined): YearMonth | null {
  const text = Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
  const match = /^(\d{4})-(\d{2})$/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12) return null;
  return { year, month };
}

/** Mese di una data di calendario `AAAA-MM-GG`, letto dal testo. */
export function monthOfDate(iso: string): YearMonth {
  return { year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)) };
}

/** Mese chiesto dall'indirizzo, oppure quello di oggi (data dell'API). */
export function readMonth(searchParams: SearchParams, today: string): YearMonth {
  return parseMonth(searchParams[MONTH_PARAM]) ?? monthOfDate(today);
}

export const monthKey = ({ year, month }: YearMonth): string => `${year}-${pad(month)}`;

export const monthHref = (value: YearMonth): string => `/calendario?${MONTH_PARAM}=${monthKey(value)}`;

/** Primo e ultimo giorno del mese, come date di calendario. */
export function monthBounds({ year, month }: YearMonth): { from: string; to: string } {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${year}-${pad(month)}-01`, to: `${year}-${pad(month)}-${pad(last)}` };
}

/** Giorno della settimana di una data di calendario: 1 = lunedì … 7 = domenica. */
export function weekdayOf(iso: string): number {
  const day = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

/** Giorno con il nome della settimana, per esempio "Domenica 25 ottobre" (letto dal testo, senza fuso). */
export function dayHeading(iso: string): string {
  const text = new Intl.DateTimeFormat('it-IT', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(
    new Date(`${iso}T00:00:00Z`),
  );
  return text.charAt(0).toLocaleUpperCase('it-IT') + text.slice(1);
}

/** Nomi brevi dei giorni, a partire dal lunedì. */
export const WEEKDAY_SHORT: readonly string[] = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];

/** Elementi per giorno, con i giorni in ordine e, dentro un giorno, l'ordine ricevuto. */
export function groupByDay<T extends { dueOn: string }>(items: readonly T[]): Map<string, T[]> {
  const days = new Map<string, T[]>();
  for (const item of [...items].sort((a, b) => a.dueOn.localeCompare(b.dueOn))) {
    const list = days.get(item.dueOn);
    if (list) list.push(item);
    else days.set(item.dueOn, [item]);
  }
  return days;
}
