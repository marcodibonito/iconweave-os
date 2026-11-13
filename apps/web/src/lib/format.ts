// Formattazione di importi e date per l'interfaccia: logica pura, provata in format.test.ts.
// Importi in formato italiano con la valuta; date in italiano; istanti nel fuso dell'interfaccia (lib/calendar).
import { TIME_ZONE, zonedParts } from './calendar';

const amountFormatters = new Map<string, Intl.NumberFormat>();

function amountFormatter(currency: string): Intl.NumberFormat {
  let formatter = amountFormatters.get(currency);
  if (!formatter) {
    // `always`: in italiano Intl non separa le migliaia sotto 10.000 ("1250,00 €"); in contabilità si separano sempre.
    formatter = new Intl.NumberFormat('it-IT', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      useGrouping: 'always',
    });
    amountFormatters.set(currency, formatter);
  }
  return formatter;
}

/**
 * Importo dell'API (stringa decimale con il punto, per esempio "1250.5") in formato italiano con la valuta:
 * "1.250,50 €". La stringa non passa da un numero in virgola mobile: parte intera e decimali restano esatti.
 * Un valore che non è un importo si mostra così com'è.
 */
export function formatAmount(amount: string, currency = 'EUR'): string {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount.trim());
  if (!match) return amount;
  const integer = match[1] ?? '0';
  const decimals = (match[2] ?? '').padEnd(2, '0');
  let formatter: Intl.NumberFormat;
  try {
    formatter = amountFormatter(currency);
  } catch {
    return `${amount} ${currency}`;
  }
  // Intl lavora sulla parte intera come BigInt (esatta); i decimali si sostituiscono dopo.
  return formatter
    .formatToParts(BigInt(integer))
    .map((part) => (part.type === 'fraction' ? decimals : part.value))
    .join('');
}

/** Importo facoltativo: "—" se manca. */
export function formatOptionalAmount(amount: string | null, currency = 'EUR'): string {
  return amount === null ? '—' : formatAmount(amount, currency);
}

/** Data contabile `AAAA-MM-GG` in italiano, per esempio "13 nov 2026" (`long`: "13 novembre 2026"). */
export function formatDate(value: string | null, style: 'short' | 'long' = 'short'): string {
  if (!value) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return new Intl.DateTimeFormat('it-IT', {
    timeZone: 'UTC',
    day: 'numeric',
    month: style === 'long' ? 'long' : 'short',
    year: 'numeric',
  }).format(date);
}

/** Istante ISO 8601 in italiano, nel fuso dell'interfaccia: "13 nov 2026, 09:30". */
export function formatDateTime(value: string | null, timeZone: string = TIME_ZONE): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('it-IT', {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}

/** Giorno di un istante ISO 8601, nel fuso dell'interfaccia: "13 nov 2026". */
export function formatDay(value: string | null, timeZone: string = TIME_ZONE): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('it-IT', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

/** Conteggio con il nome al singolare o al plurale: "1 cliente", "3 clienti". */
export function countLabel(count: number, singular: string, plural: string): string {
  return `${new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(count)} ${count === 1 ? singular : plural}`;
}

/**
 * Importo scritto da una persona, in formato italiano o con il punto, nel formato dell'API ("1250.50").
 * "1.250,50" → "1250.50"; "1250,5" → "1250.5"; "1.250" → "1250" (punto delle migliaia); "1250.50" resta com'è.
 * Toglie spazi e simbolo dell'euro. Non decide se l'importo è valido: lo controlla poi lo schema dei contratti.
 */
export function normalizeAmountInput(value: string): string {
  const clean = value.replace(/[\s€]/g, '');
  if (clean.includes(',')) return clean.replace(/\./g, '').replace(',', '.');
  if (/^\d{1,3}(\.\d{3})+$/.test(clean)) return clean.replace(/\./g, '');
  return clean;
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** Istante ISO in valore per `<input type="datetime-local">` nel fuso dell'interfaccia ("2026-11-13T09:30"). */
export function toLocalDateTimeInput(value: string | null, timeZone: string = TIME_ZONE): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const p = zonedParts(date, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/**
 * Valore di `<input type="datetime-local">` (ora del fuso dell'interfaccia, senza fuso) in istante ISO 8601 UTC.
 * Stringa vuota resta vuota; un valore malformato resta com'è (lo respinge poi lo schema dei contratti).
 */
export function fromLocalDateTimeInput(value: string, timeZone: string = TIME_ZONE): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return value.trim();
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  // Scarto del fuso calcolato due volte: la seconda corregge i casi a cavallo del cambio dell'ora.
  let instant = wanted;
  for (let i = 0; i < 2; i++) {
    const p = zonedParts(new Date(instant), timeZone);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    instant += wanted - shown;
  }
  return new Date(instant).toISOString();
}
