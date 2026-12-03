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

const numbersIn = (text: string) => [...text.matchAll(NUMBER_TOKEN)].map((match) => ({ token: match[0], readings: numberReadings(match[0]) }));

/** Numeri scritti in un testo, nell'ordine, con le loro letture; gli identificativi (`withoutIdentifiers`) non contano. */
export function extractNumbers(text: string): Array<{ token: string; readings: string[] }> {
  return numbersIn(withoutIdentifiers(text));
}

/**
 * Letture ammesse da una stringa dei dati: quelle del testo senza identificativi che c'erano già nel testo intero. Così
 * togliere un identificativo non fa mai nascere un numero nuovo dai pezzi intorno (in «1.550e8400-…» resta fuori «1»,
 * che prima non c'era): i numeri ammessi sono sempre un sottoinsieme di quelli della regola di prima.
 */
function allowedReadingsOf(text: string): string[] {
  const stripped = extractNumbers(text).flatMap((found) => found.readings);
  if (stripped.length === 0) return [];
  const before = new Set(numbersIn(text).flatMap((found) => found.readings));
  return stripped.filter((reading) => before.has(reading));
}

/**
 * Tutte le letture dei numeri di un valore JSON (stringhe e numeri, a ogni profondità), senza gli identificativi (UUID e
 * impronte, `allowedReadingsOf`). Le chiavi non contano.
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
 * Restituisce i numeri come scritti dal modello, senza ripetizioni.
 */
export function inventedNumbers(texts: readonly string[], allowed: ReadonlySet<string>): string[] {
  const invented = new Set<string>();
  for (const text of texts) {
    for (const found of extractNumbers(text)) {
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
