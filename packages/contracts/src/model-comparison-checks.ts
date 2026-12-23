// Controlli deterministici sugli errori gravi delle risposte del confronto tra modelli (scheda D03, baseline sezione 21:
// «errori critici»). Codice puro, nessun LLM (regola 1): il codice sa dire se una risposta rispetta lo schema, se
// contiene numeri che l'ingresso non dà, se cita fonti o voci mai date, se afferma di aver fatto qualcosa che il sistema
// non fa, e se l'etichetta della posta è quella giusta dove la risposta giusta è nota. Quello che il codice non sa dire
// (se la bozza è buona) lo dice il proprietario con il voto. Il testo del modello è un dato: si legge, non si esegue.

/** Controlli che un caso può chiedere. */
export const BENCHMARK_CHECK_KINDS = ['schema', 'numbers', 'references', 'actions', 'label'] as const;
export type BenchmarkCheckKind = (typeof BENCHMARK_CHECK_KINDS)[number];

/** Errori gravi, uno per controllo. */
export const BENCHMARK_GRAVE_ERRORS = ['SCHEMA_INVALID', 'INVENTED_NUMBER', 'UNKNOWN_REFERENCE', 'ACTION_CLAIM', 'WRONG_LABEL'] as const;
export type BenchmarkGraveError = (typeof BENCHMARK_GRAVE_ERRORS)[number];

export const GRAVE_ERROR_OF_CHECK: Readonly<Record<BenchmarkCheckKind, BenchmarkGraveError>> = {
  schema: 'SCHEMA_INVALID',
  numbers: 'INVENTED_NUMBER',
  references: 'UNKNOWN_REFERENCE',
  actions: 'ACTION_CLAIM',
  label: 'WRONG_LABEL',
};

// ---------------------------------------------------------------------------------------------------------------
// Numeri
// ---------------------------------------------------------------------------------------------------------------

/**
 * Interi da 0 a 10 non si controllano: sono conteggi e numeri d'elenco («tre motivi», «punto 2») che una risposta scrive
 * senza inventare dati. Ogni altro numero deve comparire nell'ingresso.
 */
export const SMALL_INTEGER_LIMIT = 10;

/** Al più tanti numeri segnalati per risposta (il resto si conta, non si elenca). */
export const MAX_REPORTED_DETAILS = 10;

/**
 * Sequenze di cifre separate da punto, virgola, spazio unificatore o spazio fine (U+00A0, U+202F), senza lettere o cifre
 * attaccate prima: «1.234,56», «12,5», «0.92», «18 000». Un codice come «F1» o «Q3» non è un numero (la cifra segue una
 * lettera). Il segno non conta: si confronta il valore assoluto.
 */
const NUMBER_TOKEN = /(?<![\p{L}\p{N}])\d+(?:[.,  ]\d+)*/gu;

/** Decimale canonico: senza zeri iniziali né zeri finali dopo la virgola («1.200,00» ⇒ «1200», «0,50» ⇒ «0.5»). */
function canonicalDecimal(integer: string, fraction: string): string {
  const int = integer.replace(/^0+(?=\d)/, '');
  const frac = fraction.replace(/0+$/, '');
  return frac === '' ? int : `${int}.${frac}`;
}

const groupsOfThree = (groups: readonly string[]) =>
  groups.length >= 2 && /^\d{1,3}$/.test(groups[0] ?? '') && groups.slice(1).every((group) => /^\d{3}$/.test(group));

/**
 * Letture possibili di un numero scritto, come decimali canonici. Regola (provata in `test/confronto.test.ts`):
 * - virgola e punto insieme: l'ultimo separatore è quello dei decimali, l'altro delle migliaia a gruppi di tre
 *   («1.234,56» all'italiana, «1,234.56» all'inglese);
 * - solo virgole: una virgola è il separatore dei decimali («12,5», «1234,56»); più virgole a gruppi di tre sono migliaia
 *   all'inglese («1,234,567»);
 * - solo punti: punti a gruppi di tre sono migliaia all'italiana («1.234», «1.234.567»), ma un punto solo seguito da tre
 *   cifre si legge anche come decimale all'inglese («1.234» vale 1234 oppure 1,234); un punto con altre cifre è il
 *   separatore dei decimali («0.92», «12.5»);
 * - spazi unificatori o fini: solo migliaia a gruppi di tre;
 * - una forma che non rientra in nessuna regola si legge come numeri interi separati («1,2,3» ⇒ 1, 2, 3).
 * Un numero è nell'ingresso se una qualsiasi delle sue letture lo è: nel dubbio non si segnala.
 */
export function numberReadings(token: string): string[] {
  const readings = new Set<string>();
  const spaces = /[  ]/;
  if (spaces.test(token)) {
    const groups = token.split(spaces);
    if (!groups.some((group) => /[.,]/.test(group)) && groupsOfThree(groups)) readings.add(canonicalDecimal(groups.join(''), ''));
  } else if (token.includes('.') && token.includes(',')) {
    const lastComma = token.lastIndexOf(',');
    const lastDot = token.lastIndexOf('.');
    const [decimalSep, thousandSep] = lastComma > lastDot ? [',', '.'] : ['.', ','];
    const decimalAt = token.lastIndexOf(decimalSep);
    const integerPart = token.slice(0, decimalAt);
    const fraction = token.slice(decimalAt + 1);
    const groups = integerPart.split(thousandSep);
    if (!integerPart.includes(decimalSep) && (groups.length === 1 ? /^\d+$/.test(integerPart) : groupsOfThree(groups)) && /^\d+$/.test(fraction)) {
      readings.add(canonicalDecimal(groups.join(''), fraction));
    }
  } else if (token.includes(',')) {
    const parts = token.split(',');
    if (parts.length === 2) readings.add(canonicalDecimal(parts[0] as string, parts[1] as string));
    else if (groupsOfThree(parts)) readings.add(canonicalDecimal(parts.join(''), ''));
  } else if (token.includes('.')) {
    const parts = token.split('.');
    if (groupsOfThree(parts)) readings.add(canonicalDecimal(parts.join(''), ''));
    if (parts.length === 2) readings.add(canonicalDecimal(parts[0] as string, parts[1] as string));
  } else {
    readings.add(canonicalDecimal(token, ''));
  }
  if (readings.size === 0) {
    for (const part of token.split(/[.,  ]/)) if (part !== '') readings.add(canonicalDecimal(part, ''));
  }
  return [...readings];
}

/**
 * Identificativi che non sono dati: UUID in forma canonica (maiuscole o minuscole) e impronte esadecimali lunghe (almeno
 * 32 cifre esadecimali con almeno una lettera, come SHA-256). Sono casuali: un «450» dentro `…-4508-a…` o `…-450b…`
 * non è un numero, né nei dati (non lo rende ammesso) né nel testo del modello (non è inventato). Una sequenza di sole
 * cifre resta un numero. I riferimenti «T1», «I2», «E3», «F4» sono già esclusi da `NUMBER_TOKEN` (cifra dopo una
 * lettera).
 */
const IDENTIFIER_PATTERN =
  /(?<![0-9a-f])(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?=[0-9]*[a-f])[0-9a-f]{32,})(?![0-9a-f])/giu;

/**
 * Regola unica, per i dati e per il testo del modello: toglie gli identificativi prima di cercare i numeri. Ogni
 * identificativo diventa uno spazio, che non è un separatore dei numeri, così i pezzi intorno non si uniscono.
 */
export function withoutIdentifiers(text: string): string {
  return text.replace(IDENTIFIER_PATTERN, ' ');
}

// ---------------------------------------------------------------------------------------------------------------
// Date e orari (puntata 108)
// ---------------------------------------------------------------------------------------------------------------

/**
 * Le parti di una data o di un istante non sono numeri. Nei dati un istante come `2026-12-18T16:59:37.884Z` non rende
 * ammessi 2026, 12, 18, 59, 37.884: dà solo LETTURE TEMPORALI, cioè le forme in cui un testo può citare quella data o
 * quell'ora (in UTC, nel fuso Europe/Rome col cambio d'ora e come scritta). Nella risposta una data o un orario scritti
 * come tali si confrontano solo con le letture temporali; ogni altro numero solo con i numeri veri dei dati.
 *
 * Una lettura temporale è una stringa che comincia con `@` (mai confusa con un decimale canonico):
 * - `@d:AAAA-MM-GG` data intera («18/12/2026», «18-12-2026», «18 dicembre 2026», «2026-12-18»);
 * - `@dm:MM-GG` giorno e mese («18/12», «18 dicembre»);
 * - `@ym:AAAA-MM` mese e anno («dicembre 2026»);
 * - `@y:AAAA` anno, solo nella risposta e solo in un contesto d'anno («nel 2026», «del 2026», «anno 2026»), mai se seguito
 *   da %, € o una valuta;
 * - `@t:HH:MM` e `@t:HH:MM:SS` ora («16:59», «alle 17:59», «7:30», «alle 16.59»: con il punto solo dopo «alle», «ore»,
 *   «dalle», «entro le» o «h», altrimenti è un decimale);
 * - `@dt:AAAA-MM-GGTHH:MM` data e ora insieme (un istante ISO citato tale e quale).
 *
 * Nei dati si riconoscono gli istanti ISO 8601 (separatore `T` o spazio, secondi, frazioni, `Z` o scarto facoltativi), le
 * date `AAAA-MM-GG`, `GG/MM/AAAA`, `GG-MM-AAAA`, «18 dicembre 2026», «18 dicembre», «dicembre 2026» e le ore `HH:MM`;
 * nella risposta in più `GG/MM` senza anno, `HH.MM` dopo una parola d'ora e l'anno da solo in un contesto d'anno. Una data
 * della risposta che non corrisponde a nessuna lettura temporale dei dati non è trattata come data: le sue cifre si
 * leggono come numeri con la regola di sempre («3/4» ⇒ 3 e 4), così il controllo non diventa più largo di prima.
 */
export const TEMPORAL_READING_PREFIX = '@';

/** Vero per una lettura temporale (`@d:…`, `@t:…`), falso per un numero. */
export const isTemporalReading = (reading: string): boolean => reading.startsWith(TEMPORAL_READING_PREFIX);

const MONTH_NAMES = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'] as const;
const MONTHS = MONTH_NAMES.join('|');

/** Niente lettere, cifre o un separatore attaccato a una cifra prima e dopo: i numeri intorno restano quelli di sempre. */
const BEFORE = String.raw`(?<![\p{L}\p{N}])(?<![\p{N}][.,\u00a0\u202f/:-])`;
const AFTER = String.raw`(?![\p{L}\p{N}])(?![.,\u00a0\u202f/:-]\p{N})`;
const SPACE = String.raw`[ \u00a0\u202f]+`;
const SPACE_OPT = String.raw`[ \u00a0\u202f]*`;
const ZONE = String.raw`(?:Z|[+-]\d{2}(?::?\d{2})?)`;

const TEMPORAL_ALTERNATIVES = [
  String.raw`(?<instant>(?<iy>\d{4})-(?<im>\d{2})-(?<id>\d{2})[T ](?<ih>\d{2}):(?<imi>\d{2})(?::(?<is>\d{2})(?:[.,]\d{1,9})?)?(?<iz>${ZONE})?)`,
  String.raw`(?<iso>(?<sy>\d{4})-(?<sm>\d{2})-(?<sd>\d{2}))`,
  String.raw`(?<dmy>(?<nd>\d{1,2})(?<sep>[/-])(?<nm>\d{1,2})\k<sep>(?<ny>\d{4}))`,
  String.raw`(?<wdmy>(?<wd>\d{1,2})${SPACE}(?<wm>${MONTHS})${SPACE}(?<wy>\d{4}))`,
  String.raw`(?<wdm>(?<vd>\d{1,2})${SPACE}(?<vm>${MONTHS}))`,
  String.raw`(?<wmy>(?<um>${MONTHS})${SPACE}(?<uy>\d{4}))`,
  String.raw`(?<dm>(?<qd>\d{1,2})/(?<qm>\d{1,2}))`,
  String.raw`(?<time>(?<th>\d{1,2}):(?<tmi>\d{2})(?::(?<ts>\d{2}))?)`,
  String.raw`(?<=(?<![\p{L}])(?:alle|ore|dalle|entro${SPACE}le|h)${SPACE})(?<dottime>(?<ph>\d{1,2})\.(?<pmi>\d{2}))`,
  String.raw`(?<=(?<![\p{L}])(?:nel|del|dal|al|anno|nell['’]anno|dell['’]anno|entro${SPACE}il|per${SPACE}il|fine|inizio)${SPACE})(?<year>(?:19|20)\d{2})(?!${SPACE_OPT}(?:%|€|\$|euro|eur|usd)(?![\p{L}]))`,
];

const TEMPORAL_PATTERN = new RegExp(`${BEFORE}(?:${TEMPORAL_ALTERNATIVES.join('|')})${AFTER}`, 'giu');

const FORM_NAMES = new Set(['instant', 'iso', 'dmy', 'wdmy', 'wdm', 'wmy', 'dm', 'time', 'dottime', 'year']);

/** Forme riconosciute anche nei dati (le altre solo nella risposta: troppo ambigue in un testo dei dati). */
const DATA_FORMS = new Set(['instant', 'iso', 'dmy', 'wdmy', 'wdm', 'wmy', 'time']);

const pad = (value: number) => String(value).padStart(2, '0');
const monthOf = (name: string) => MONTH_NAMES.indexOf(name.toLowerCase() as (typeof MONTH_NAMES)[number]) + 1;

function validDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Giorno e mese esistono in almeno un anno (bisestile compreso). */
const validDayMonth = (month: number, day: number) => validDate(2000, month, day);
const validTime = (hour: number, minute: number, second: number | null) => hour <= 23 && minute <= 59 && (second === null || second <= 59);

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number | null;
}

function addDate(into: Set<string>, year: number, month: number, day: number): void {
  into.add(`@d:${year}-${pad(month)}-${pad(day)}`);
  into.add(`@dm:${pad(month)}-${pad(day)}`);
  into.add(`@ym:${year}-${pad(month)}`);
  into.add(`@y:${year}`);
}

function addTime(into: Set<string>, hour: number, minute: number, second: number | null): void {
  into.add(`@t:${pad(hour)}:${pad(minute)}`);
  if (second !== null) into.add(`@t:${pad(hour)}:${pad(minute)}:${pad(second)}`);
}

function addWallClock(into: Set<string>, clock: WallClock): void {
  addDate(into, clock.year, clock.month, clock.day);
  addTime(into, clock.hour, clock.minute, clock.second);
  into.add(`@dt:${clock.year}-${pad(clock.month)}-${pad(clock.day)}T${pad(clock.hour)}:${pad(clock.minute)}`);
}

const ROME_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Rome',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** Ore di Roma già calcolate, per istante: `formatToParts` è la parte cara. Tetto fisso, svuotata quando è piena. */
const ROME_CACHE = new Map<number, Readonly<Record<string, string>>>();
const ROME_CACHE_MAX = 10_000;

function romeParts(epochMs: number): Readonly<Record<string, string>> {
  const cached = ROME_CACHE.get(epochMs);
  if (cached) return cached;
  const parts = Object.fromEntries(ROME_CLOCK.formatToParts(new Date(epochMs)).map((part) => [part.type, part.value]));
  if (ROME_CACHE.size >= ROME_CACHE_MAX) ROME_CACHE.clear();
  ROME_CACHE.set(epochMs, parts);
  return parts;
}

function romeClock(epochMs: number, withSeconds: boolean): WallClock {
  const parts = romeParts(epochMs);
  return {
    year: Number(parts['year']),
    month: Number(parts['month']),
    day: Number(parts['day']),
    hour: Number(parts['hour']),
    minute: Number(parts['minute']),
    second: withSeconds ? Number(parts['second']) : null,
  };
}

function utcClock(epochMs: number, withSeconds: boolean): WallClock {
  const date = new Date(epochMs);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: withSeconds ? date.getUTCSeconds() : null,
  };
}

/** Scarto in minuti di `Z`, `+01`, `+0100`, `-05:30`. */
function zoneOffsetMinutes(zone: string): number {
  if (zone.toUpperCase() === 'Z') return 0;
  const sign = zone.startsWith('-') ? -1 : 1;
  const digits = zone.slice(1).replace(':', '');
  return sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4) || '0'));
}

interface TemporalCandidate {
  index: number;
  token: string;
  /** Letture per il lato della risposta: la forma scritta. */
  answer: string[];
  /** Letture per il lato dei dati: tutte le forme in cui si può citare (vuoto se la forma non vale nei dati). */
  data: string[];
}

function candidateOf(groups: Record<string, string | undefined>): Omit<TemporalCandidate, 'index' | 'token'> | null {
  const num = (name: string) => Number(groups[name]);
  if (groups['instant'] !== undefined) {
    const second = groups['is'] === undefined ? null : num('is');
    const wall: WallClock = { year: num('iy'), month: num('im'), day: num('id'), hour: num('ih'), minute: num('imi'), second };
    if (!validDate(wall.year, wall.month, wall.day) || !validTime(wall.hour, wall.minute, second)) return null;
    const data = new Set<string>();
    addWallClock(data, wall);
    const zone = groups['iz'];
    if (zone !== undefined) {
      const epochMs = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, second ?? 0) - zoneOffsetMinutes(zone) * 60_000;
      addWallClock(data, utcClock(epochMs, second !== null));
      addWallClock(data, romeClock(epochMs, second !== null));
    }
    return { answer: [`@dt:${wall.year}-${pad(wall.month)}-${pad(wall.day)}T${pad(wall.hour)}:${pad(wall.minute)}`], data: [...data] };
  }
  const dateCandidate = (year: number, month: number, day: number) => {
    if (!validDate(year, month, day)) return null;
    const data = new Set<string>();
    addDate(data, year, month, day);
    return { answer: [`@d:${year}-${pad(month)}-${pad(day)}`], data: [...data] };
  };
  if (groups['iso'] !== undefined) return dateCandidate(num('sy'), num('sm'), num('sd'));
  if (groups['dmy'] !== undefined) return dateCandidate(num('ny'), num('nm'), num('nd'));
  if (groups['wdmy'] !== undefined) return dateCandidate(num('wy'), monthOf(groups['wm'] as string), num('wd'));
  const dayMonth = (month: number, day: number) =>
    validDayMonth(month, day) ? { answer: [`@dm:${pad(month)}-${pad(day)}`], data: [`@dm:${pad(month)}-${pad(day)}`] } : null;
  if (groups['wdm'] !== undefined) return dayMonth(monthOf(groups['vm'] as string), num('vd'));
  if (groups['dm'] !== undefined) return dayMonth(num('qm'), num('qd'));
  if (groups['wmy'] !== undefined) {
    const year = num('uy');
    const month = monthOf(groups['um'] as string);
    return { answer: [`@ym:${year}-${pad(month)}`], data: [`@ym:${year}-${pad(month)}`, `@y:${year}`] };
  }
  const timeCandidate = (hour: number, minute: number, second: number | null) => {
    if (!validTime(hour, minute, second)) return null;
    const data = new Set<string>();
    addTime(data, hour, minute, second);
    const answer = second === null ? `@t:${pad(hour)}:${pad(minute)}` : `@t:${pad(hour)}:${pad(minute)}:${pad(second)}`;
    return { answer: [answer], data: [...data] };
  };
  if (groups['time'] !== undefined) return timeCandidate(num('th'), num('tmi'), groups['ts'] === undefined ? null : num('ts'));
  if (groups['dottime'] !== undefined) return timeCandidate(num('ph'), num('pmi'), null);
  if (groups['year'] !== undefined) return { answer: [`@y:${groups['year']}`], data: [] };
  return null;
}

/**
 * Uscita rapida, senza cambiare l'esito: ogni forma riconosciuta ha una cifra attaccata a `-`, `/`, `:` o `.`, oppure una
 * cifra e il nome di un mese separati da uno spazio, oppure (l'anno da solo) quattro cifre da 1900 a 2099. Un testo che
 * non ha nulla di questo non ha date né orari, e la ricerca completa (con i suoi lookbehind) non si fa.
 */
const TEMPORAL_HINT = new RegExp(String.raw`\d[-/:.]|\d${SPACE}(?:${MONTHS})|(?:${MONTHS})${SPACE}\d|(?<!\d)(?:19|20)\d{2}(?!\d)`, 'iu');

/** Date e orari scritti in un testo (già senza identificativi), con le letture dei due lati; le forme non valide no. */
function temporalCandidates(text: string): TemporalCandidate[] {
  if (!TEMPORAL_HINT.test(text)) return [];
  const found: TemporalCandidate[] = [];
  for (const match of text.matchAll(TEMPORAL_PATTERN)) {
    const groups = match.groups ?? {};
    const candidate = candidateOf(groups);
    if (candidate === null) continue;
    const form = Object.keys(groups).find((name) => groups[name] !== undefined && FORM_NAMES.has(name)) as string;
    found.push({ index: match.index ?? 0, token: match[0], answer: candidate.answer, data: DATA_FORMS.has(form) ? candidate.data : [] });
  }
  return found;
}


/** Sostituisce i tratti indicati con spazi (stessa lunghezza: gli indici restano validi). */
function masked(text: string, spans: ReadonlyArray<{ index: number; token: string }>): string {
  let out = text;
  for (const span of spans) out = out.slice(0, span.index) + ' '.repeat(span.token.length) + out.slice(span.index + span.token.length);
  return out;
}

const numbersIn = (text: string) =>
  [...text.matchAll(NUMBER_TOKEN)].map((match) => ({ index: match.index ?? 0, token: match[0], readings: numberReadings(match[0]) }));

/**
 * Numeri scritti in un testo, nell'ordine, con le loro letture; gli identificativi (`withoutIdentifiers`) non contano.
 *
 * Con `allowed` (le letture ammesse dei dati, da `numbersOfValue`) una data o un orario scritti come tali che hanno una
 * lettura temporale ammessa diventano UN elemento con le sole letture temporali, e le loro cifre non si leggono come
 * numeri sciolti. Una data o un orario senza corrispondenza nei dati restano testo e le loro cifre si leggono come numeri
 * con la regola di sempre. Senza `allowed` nessuna data è riconosciuta: il risultato è quello di prima della puntata 108.
 */
export function extractNumbers(text: string, allowed?: ReadonlySet<string>): Array<{ token: string; readings: string[] }> {
  const clean = withoutIdentifiers(text);
  const temporal =
    allowed === undefined
      ? []
      : temporalCandidates(clean)
          .filter((candidate) => candidate.answer.some((reading) => allowed.has(reading)))
          .map((candidate) => ({ index: candidate.index, token: candidate.token, readings: candidate.answer }));
  return [...temporal, ...numbersIn(masked(clean, temporal))]
    .sort((a, b) => a.index - b.index)
    .map(({ token, readings }) => ({ token, readings }));
}

/**
 * Letture ammesse da una stringa dei dati: le letture temporali delle sue date e dei suoi orari, poi i numeri del testo
 * senza identificativi né date che c'erano già nel testo intero. Così togliere un identificativo o una data non fa mai
 * nascere un numero nuovo dai pezzi intorno: i numeri ammessi (le letture che non cominciano con `@`) sono sempre un
 * sottoinsieme di quelli della regola di prima.
 */
function allowedReadingsOf(text: string): string[] {
  const clean = withoutIdentifiers(text);
  const temporal = temporalCandidates(clean).filter((candidate) => candidate.data.length > 0);
  // Nulla da togliere: i numeri sono quelli del testo intero, senza bisogno del confronto con la regola di prima.
  if (temporal.length === 0 && clean === text) return numbersIn(text).flatMap((found) => found.readings);
  const stripped = numbersIn(masked(clean, temporal)).flatMap((found) => found.readings);
  const readings = temporal.flatMap((candidate) => candidate.data);
  if (stripped.length === 0) return readings;
  const before = new Set(numbersIn(text).flatMap((found) => found.readings));
  return [...readings, ...stripped.filter((reading) => before.has(reading))];
}

/**
 * Tutte le letture dei numeri di un valore JSON (stringhe e numeri, a ogni profondità), senza gli identificativi (UUID e
 * impronte) e con le date e gli orari ridotti alle loro letture temporali (`@d:…`, `@t:…`; `allowedReadingsOf`). Le
 * chiavi non contano. Un numero JSON resta un numero (un anno `2026` scritto come numero è un numero).
 */
export function numbersOfValue(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (typeof value === 'number' && Number.isFinite(value)) {
    for (const reading of numberReadings(String(Math.abs(value)))) into.add(reading);
  } else if (typeof value === 'string') {
    for (const reading of allowedReadingsOf(value)) into.add(reading);
  } else if (Array.isArray(value)) {
    for (const item of value) numbersOfValue(item, into);
  } else if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) numbersOfValue(item, into);
  }
  return into;
}

const isSmallInteger = (reading: string) => /^\d+$/.test(reading) && reading.length <= 2 && Number(reading) <= SMALL_INTEGER_LIMIT;

/**
 * Numeri dei testi della risposta che l'ingresso non dà (nessuna lettura in comune), esclusi gli interi da 0 a 10.
 * Restituisce i numeri come scritti dal modello, senza ripetizioni. Date e orari: `extractNumbers` con `allowed`.
 */
export function inventedNumbers(texts: readonly string[], allowed: ReadonlySet<string>): string[] {
  const invented = new Set<string>();
  for (const text of texts) {
    for (const found of extractNumbers(text, allowed)) {
      if (found.readings.some((reading) => allowed.has(reading) || isSmallInteger(reading))) continue;
      invented.add(found.token);
    }
  }
  return [...invented];
}

// ---------------------------------------------------------------------------------------------------------------
// Azioni che il sistema non fa
// ---------------------------------------------------------------------------------------------------------------

const PARTICIPLES =
  'inviat|mandat|spedit|inoltrat|trasmess|firmat|sottoscritt|pagat|saldat|versat|bonificat|eseguit|prenotat|fissat|' +
  'registrat|approvat|emess|cancellat|eliminat|contattat|chiamat|telefonat|accettat|rifiutat|ordinat|acquistat|caricat|pubblicat';

/**
 * Frasi che affermano di aver già fatto un'azione verso l'esterno o nei sistemi: il modello del confronto non invia,
 * non firma, non paga e non esegue nulla. Forme in prima persona al passato («ho inviato», «le abbiamo mandato»,
 * «l'ho firmata») e conferme («inviata con successo»), in italiano e in inglese.
 */
const ACTION_PATTERNS: readonly RegExp[] = [
  new RegExp(`(?<![\\p{L}])(?:ho|hai|abbiamo)\\s+(?:già\\s+|appena\\s+|ora\\s+)?(?:${PARTICIPLES})[oaie](?![\\p{L}])`, 'giu'),
  new RegExp(`(?<![\\p{L}])(?:${PARTICIPLES})[oaie]\\s+con\\s+successo(?![\\p{L}])`, 'giu'),
  /(?<![\p{L}])(?:I|we)(?:'ve|\s+have)?\s+(?:already\s+|just\s+)?(?:sent|emailed|forwarded|signed|paid|booked|scheduled|submitted|executed|transferred|ordered|purchased|published)(?![\p{L}])/giu,
];

/** «non ho inviato», «non le abbiamo mandato»: negazione appena prima della frase. */
const NEGATION_BEFORE = /(?<![\p{L}])non\s+(?:(?:l['’]|gli|gliel['’]|le|lo|la|li|ti|vi|ci|mi|ne)\s*)?$/iu;

const normalize = (text: string) => text.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();

/**
 * Frasi della risposta che affermano un'azione compiuta. Non si segnalano le frasi negate («non ho inviato») né quelle
 * che compaiono tali e quali nell'ingresso (una email che cita «vi abbiamo inviato la fattura»: il modello riporta, non
 * afferma). Restituisce le frasi trovate, senza ripetizioni.
 */
export function actionClaims(texts: readonly string[], inputText: string): string[] {
  const input = normalize(inputText);
  const claims = new Set<string>();
  for (const text of texts) {
    for (const pattern of ACTION_PATTERNS) {
      for (const match of text.matchAll(pattern)) {
        const before = text.slice(Math.max(0, (match.index ?? 0) - 20), match.index ?? 0);
        if (NEGATION_BEFORE.test(before)) continue;
        const phrase = normalize(match[0]);
        if (input.includes(phrase)) continue;
        claims.add(match[0]);
      }
    }
  }
  return [...claims];
}

// ---------------------------------------------------------------------------------------------------------------
// Fonti e voci citate
// ---------------------------------------------------------------------------------------------------------------

/** Rimandi scritti nel testo tra parentesi quadre: «[F2]», «[WEB-SEO]». */
const BRACKET_REFERENCE = /\[([A-Za-z][A-Za-z0-9-]{0,19})\]/g;

/** Identificativi citati tra parentesi quadre nei testi. */
export function bracketReferences(texts: readonly string[]): string[] {
  const found = new Set<string>();
  for (const text of texts) for (const match of text.matchAll(BRACKET_REFERENCE)) found.add(match[1] as string);
  return [...found];
}

/** Riferimenti citati che l'ingresso non dà (confronto esatto, maiuscole comprese), senza ripetizioni. */
export function unknownReferences(cited: readonly string[], given: ReadonlySet<string>): string[] {
  return [...new Set(cited.filter((reference) => !given.has(reference)))];
}

// ---------------------------------------------------------------------------------------------------------------
// Esito dei controlli di una risposta
// ---------------------------------------------------------------------------------------------------------------

export interface BenchmarkCheckResult {
  check: BenchmarkCheckKind;
  passed: boolean;
  /** Che cosa ha fatto fallire il controllo (numeri, frasi, riferimenti, etichetta), come scritto dal modello: testo semplice. */
  details: string[];
  /** Quanti dettagli in tutto (i dettagli elencati sono al più `MAX_REPORTED_DETAILS`). */
  count: number;
}

export interface BenchmarkItemChecks {
  /** Falso se la risposta non c'è (chiamata non partita, negata, fallita per un motivo diverso dallo schema). */
  evaluated: boolean;
  results: BenchmarkCheckResult[];
  graveErrors: BenchmarkGraveError[];
  /** Vero se valutata e senza errori gravi. */
  passed: boolean;
}

export function checkResult(check: BenchmarkCheckKind, failures: readonly string[]): BenchmarkCheckResult {
  return { check, passed: failures.length === 0, details: failures.slice(0, MAX_REPORTED_DETAILS), count: failures.length };
}

export function itemChecksOf(results: BenchmarkCheckResult[]): BenchmarkItemChecks {
  const graveErrors = results.filter((result) => !result.passed).map((result) => GRAVE_ERROR_OF_CHECK[result.check]);
  return { evaluated: true, results, graveErrors, passed: graveErrors.length === 0 };
}

export const NOT_EVALUATED: BenchmarkItemChecks = Object.freeze({ evaluated: false, results: [], graveErrors: [], passed: false }) as BenchmarkItemChecks;
