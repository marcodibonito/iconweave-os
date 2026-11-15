// Esito dell'invio di un modulo e traduzione degli errori (dello schema o dell'API) in errori di campo.
// Logica pura, senza Next.js: provata in form-state.test.ts.
import { DATABASE_UNAVAILABLE_CODE, DATABASE_UNAVAILABLE_FORM_MESSAGE, UNREACHABLE_MESSAGE } from './unreachable';

/** Stato di un modulo dopo un invio. `fieldErrors` usa i nomi dei campi del modulo (per esempio "client.vatNumber"). */
export interface FormState {
  status: 'idle' | 'error' | 'success';
  /** Errore generale, mostrato in cima al modulo. */
  formError?: string;
  /** Dettagli dell'errore generale (per esempio i problemi elencati dall'API). */
  formErrorDetails?: string[];
  fieldErrors: Record<string, string>;
  /** Messaggio di conferma dopo un invio riuscito. */
  message?: string;
  /**
   * Codice e conteggi di un rifiuto dell'API che li porta (`ErrorResponse.counts`, per esempio il tipo del fornitore
   * che non si cambia): servono a mostrare accanto al campo i rimandi alle pagine giuste. Solo numeri.
   */
  errorCode?: string;
  errorCounts?: Record<string, number>;
  /** Regola del Governor che ha negato l'operazione (`ErrorResponse.ruleCode`), per i rimandi giusti. */
  ruleCode?: string;
  /**
   * Esito riga per riga di un'operazione su più elementi (per esempio i solleciti preparati per cliente), mostrato
   * sotto il messaggio. Testi dell'interfaccia; i rimandi sono indirizzi interni costruiti dagli identificativi.
   */
  results?: ReadonlyArray<FormResultRow>;
}

export interface FormResultRow {
  key: string;
  tone: 'success' | 'error' | 'info';
  title: string;
  text: string;
  href?: string;
  hrefLabel?: string;
}

export const IDLE: FormState = { status: 'idle', fieldErrors: {} };

export const success = (message?: string): FormState =>
  message === undefined ? { status: 'success', fieldErrors: {} } : { status: 'success', fieldErrors: {}, message };

export const formError = (message: string, details?: string[]): FormState =>
  details && details.length > 0
    ? { status: 'error', formError: message, formErrorDetails: details, fieldErrors: {} }
    : { status: 'error', formError: message, fieldErrors: {} };

/** Errore imprevisto dell'API (500 senza codice): mai la pagina d'errore di Next.js. */
export const UNEXPECTED_MESSAGE = "L'API ha risposto con un errore imprevisto: riprova. Se si ripete, controlla i log dell'API.";

export const unreachableState = (): FormState => formError(UNREACHABLE_MESSAGE);

/** Un problema di validazione come lo descrive Zod (basta la forma: l'interfaccia non dipende da Zod). */
export interface SchemaIssue {
  readonly path: ReadonlyArray<PropertyKey>;
  readonly message: string;
}

/**
 * Il modulo mostra il campo? Oltre ai nomi esatti, una voce che finisce con ".*" indica una famiglia di campi con lo
 * stesso prefisso (per esempio "amount.*" per gli importi riga per riga, "amount.<id>"), quando i nomi dipendono dai
 * dati della pagina.
 */
export function hasField(fields: readonly string[], name: string): boolean {
  return fields.some((field) => field === name || (field.endsWith('.*') && name.startsWith(field.slice(0, -1)) && name.length > field.length - 1));
}

/**
 * Problemi dello schema dei contratti ⇒ errori di campo. Il percorso diventa il nome del campo ("client.vatNumber");
 * un problema senza percorso, o su un campo che il modulo non mostra, va in cima al modulo.
 * Per ogni campo resta il primo messaggio.
 */
export function fromSchemaIssues(issues: ReadonlyArray<SchemaIssue>, fields: readonly string[]): FormState {
  const fieldErrors: Record<string, string> = {};
  const general: string[] = [];
  for (const issue of issues) {
    const name = issue.path.map(String).join('.');
    if (name && hasField(fields, name)) {
      if (!(name in fieldErrors)) fieldErrors[name] = issue.message;
    } else if (!general.includes(issue.message)) {
      general.push(issue.message);
    }
  }
  const state: FormState = { status: 'error', fieldErrors };
  if (general.length === 1) state.formError = general[0];
  if (general.length > 1) {
    state.formError = 'Controlla i dati del modulo.';
    state.formErrorDetails = general;
  }
  return state;
}

/** Corpo d'errore dell'API (`ErrorResponse` dei contratti), letto senza fidarsi della forma. */
interface ApiErrorBody {
  message: string;
  code?: string;
  field?: string;
  issues?: string[];
  counts?: Record<string, number>;
}

/** Conteggi dell'API: solo chiavi con un numero intero non negativo; il resto si scarta. */
function readCounts(value: unknown): Record<string, number> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const counts: Record<string, number> = {};
  for (const [key, count] of Object.entries(value as Record<string, unknown>)) {
    if (typeof count === 'number' && Number.isInteger(count) && count >= 0) counts[key] = count;
  }
  return Object.keys(counts).length > 0 ? counts : undefined;
}

function readErrorBody(body: unknown): ApiErrorBody | null {
  if (typeof body !== 'object' || body === null) return null;
  const record = body as Record<string, unknown>;
  if (typeof record.message !== 'string') return null;
  const result: ApiErrorBody = { message: record.message };
  if (typeof record.code === 'string') result.code = record.code;
  if (typeof record.field === 'string') result.field = record.field;
  if (Array.isArray(record.issues)) result.issues = record.issues.filter((issue): issue is string => typeof issue === 'string');
  const counts = readCounts(record.counts);
  if (counts) result.counts = counts;
  return result;
}

export interface ApiErrorOptions {
  /** Campi del modulo: un errore su un campo che non c'è va in cima al modulo. */
  fields: readonly string[];
  /** Nome del campo del modulo che corrisponde al campo indicato dall'API (per esempio "vatNumber" → "client.vatNumber"). */
  mapField?: (field: string) => string;
  /** Codici d'errore dell'API senza `field` che riguardano un campo del modulo (per esempio le evidenze mancanti). */
  codeFields?: Readonly<Record<string, string>>;
}

/**
 * Risposta d'errore dell'API ⇒ stato del modulo.
 * - con `field` noto al modulo: errore accanto al campo;
 * - con un codice che `codeFields` lega a un campo del modulo: errore accanto a quel campo;
 * - 400 di validazione: messaggio in cima con l'elenco dei problemi (l'API non indica il campo);
 * - corpo che non viene dall'API: "Servizio non raggiungibile" (il proxy o la rete hanno fallito);
 * - 503 `DATABASE_UNAVAILABLE`: "Servizio non raggiungibile" in parole, in cima al modulo, senza codice;
 * - 5xx senza codice: errore imprevisto, con un messaggio in italiano;
 * - altrimenti il messaggio dell'API in cima al modulo.
 */
export function fromApiError(status: number, body: unknown, options: ApiErrorOptions): FormState {
  const error = readErrorBody(body);
  if (!error) return unreachableState();
  if (status === 503 && error.code === DATABASE_UNAVAILABLE_CODE) return formError(DATABASE_UNAVAILABLE_FORM_MESSAGE);
  // Errore imprevisto dell'API (il messaggio predefinito di NestJS è in inglese e senza codice).
  if (status >= 500 && !error.code) return formError(UNEXPECTED_MESSAGE);
  if (error.field) {
    const name = options.mapField ? options.mapField(error.field) : error.field;
    if (hasField(options.fields, name)) {
      const state: FormState = { status: 'error', fieldErrors: { [name]: error.message } };
      if (error.counts) {
        state.errorCounts = error.counts;
        if (error.code) state.errorCode = error.code;
      }
      return state;
    }
  }
  const codeField = error.code ? options.codeFields?.[error.code] : undefined;
  if (codeField && hasField(options.fields, codeField)) return { status: 'error', fieldErrors: { [codeField]: error.message } };
  if (error.code === 'REQUEST_INVALID' && error.issues && error.issues.length > 0) {
    return formError(error.message, error.issues);
  }
  return formError(error.message);
}
