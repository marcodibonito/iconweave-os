import { numberReadings, withoutIdentifiers } from '../src/index.js';

// La regola dei numeri com'era fino alla puntata 107 (identificativi tolti, puntata 75; date e orari letti come numeri),
// copiata da `model-comparison-checks.ts` solo per provare che la regola della puntata 108 non ammette mai un numero in più.

const NUMBER_TOKEN = /(?<![\p{L}\p{N}])\d+(?:[.,\u00a0\u202f]\d+)*/gu;
const numbersIn = (text: string) => [...text.matchAll(NUMBER_TOKEN)].map((match) => ({ index: match.index ?? 0, token: match[0], readings: numberReadings(match[0]) }));

/** Numeri del testo con la loro posizione, come li leggeva la regola di prima. */
export function legacyExtractNumbers(text: string): Array<{ index: number; token: string; readings: string[] }> {
  return numbersIn(withoutIdentifiers(text));
}

function legacyAllowedReadingsOf(text: string): string[] {
  const stripped = legacyExtractNumbers(text).flatMap((found) => found.readings);
  if (stripped.length === 0) return [];
  const before = new Set(numbersIn(text).flatMap((found) => found.readings));
  return stripped.filter((reading) => before.has(reading));
}

export function legacyNumbersOfValue(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (typeof value === 'number' && Number.isFinite(value)) {
    for (const reading of numberReadings(String(Math.abs(value)))) into.add(reading);
  } else if (typeof value === 'string') {
    for (const reading of legacyAllowedReadingsOf(value)) into.add(reading);
  } else if (Array.isArray(value)) {
    for (const item of value) legacyNumbersOfValue(item, into);
  } else if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) legacyNumbersOfValue(item, into);
  }
  return into;
}

const isSmallInteger = (reading: string) => /^\d+$/.test(reading) && reading.length <= 2 && Number(reading) <= 10;

/** Numeri che la regola di prima segnalava, con la posizione (interi da 0 a 10 esclusi, come `inventedNumbers`). */
export function legacyInventedPositions(text: string, allowed: ReadonlySet<string>): Array<{ index: number; token: string }> {
  return legacyExtractNumbers(text).filter((found) => !found.readings.some((reading) => allowed.has(reading) || isSmallInteger(reading)));
}

/** Numeri che la regola di prima segnalava, come `inventedNumbers`. */
export function legacyInventedNumbers(texts: readonly string[], allowed: ReadonlySet<string>): string[] {
  return [...new Set(texts.flatMap((text) => legacyInventedPositions(text, allowed).map((found) => found.token)))];
}
