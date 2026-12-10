import { z } from 'zod';

// Messaggi predefiniti di Zod in italiano anche per chi usa solo questo pacchetto (API e interfaccia).
z.config(z.locales.it());

// ---------------------------------------------------------------------------------------------------------------
// Testo
// ---------------------------------------------------------------------------------------------------------------

/** Toglie gli spazi in testa e in coda; la stringa vuota diventa null (valore assente). */
const blankToNull = (value: string | null): string | null => {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

/** Testo obbligatorio: spazi tolti, non vuoto, lunghezza massima. */
export const requiredText = (max = 200) =>
  z.string().trim().min(1, 'Campo obbligatorio').max(max, `Al massimo ${max} caratteri`);

/** Testo libero con lunghezza massima (dentro `optionalField` gli spazi sono già tolti). */
export const freeText = (max = 200) => z.string().max(max, `Al massimo ${max} caratteri`);

/**
 * Campo facoltativo e azzerabile: assente (undefined) resta assente, `null` o stringa vuota diventano null,
 * un valore presente passa dal controllo di formato indicato.
 */
export const optionalField = <T>(inner: z.ZodType<T, string>) =>
  z.string().nullable().transform(blankToNull).pipe(inner.nullable()).optional();

/**
 * Campo facoltativo ma non azzerabile (per esempio il paese): la stringa vuota equivale ad assente (undefined).
 */
export const optionalNotNull = <T>(inner: z.ZodType<T, string>) =>
  z
    .string()
    .transform((value) => (value.trim() === '' ? undefined : value))
    .pipe(inner.optional())
    .optional();

// ---------------------------------------------------------------------------------------------------------------
// Formati
// ---------------------------------------------------------------------------------------------------------------

const withoutSpaces = (value: string) => value.replace(/\s+/g, '').toUpperCase();

/** Cifra di controllo della partita IVA italiana (11 cifre). */
export function isValidItalianVat(digits: string): boolean {
  if (!/^\d{11}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const digit = Number(digits[i]);
    if (i % 2 === 0) {
      sum += digit;
    } else {
      const doubled = digit * 2;
      sum += doubled > 9 ? doubled - 9 : doubled;
    }
  }
  return (10 - (sum % 10)) % 10 === Number(digits[10]);
}

const FOREIGN_VAT = /^[A-Z]{2}[A-Z0-9+*]{2,12}$/;

/**
 * Partita IVA. Italiana: 11 cifre con cifra di controllo; il prefisso `IT` è facoltativo e si toglie.
 * Estera: prefisso del paese diverso da `IT` più 2–12 caratteri, salvata con il prefisso, senza controllo della cifra.
 */
export const vatNumberSchema = z
  .string()
  .transform(withoutSpaces)
  .superRefine((value, ctx) => {
    if (/^[A-Z]{2}/.test(value) && !value.startsWith('IT')) {
      if (!FOREIGN_VAT.test(value)) {
        ctx.addIssue({ code: 'custom', message: 'Partita IVA estera non valida: prefisso del paese e 2–12 caratteri' });
      }
      return;
    }
    const digits = value.startsWith('IT') ? value.slice(2) : value;
    if (!/^\d{11}$/.test(digits)) {
      ctx.addIssue({ code: 'custom', message: 'La partita IVA italiana ha 11 cifre (prefisso IT facoltativo)' });
    } else if (!isValidItalianVat(digits)) {
      ctx.addIssue({ code: 'custom', message: 'Partita IVA non valida: la cifra di controllo è errata' });
    }
  })
  .transform((value) => (value.startsWith('IT') ? value.slice(2) : value));

/**
 * Partita IVA normalizzata per confrontarla (abbinamento delle anagrafiche importate): spazi e separatori tolti,
 * maiuscolo, prefisso `IT` tolto davanti a 11 cifre. Per una partita IVA valida dà lo stesso valore che
 * `vatNumberSchema` salva nelle anagrafiche. Vuota o assente ⇒ null. Non controlla la cifra di controllo.
 */
export function normalizeVatNumber(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const compact = value.replace(/[\s.\-_/]/g, '').toUpperCase();
  if (compact === '') return null;
  return /^IT\d{11}$/.test(compact) ? compact.slice(2) : compact;
}

/** Codice fiscale: 16 caratteri alfanumerici (persona) oppure 11 cifre (società). */
export const taxCodeSchema = z
  .string()
  .transform(withoutSpaces)
  .pipe(z.string().regex(/^([A-Z0-9]{16}|\d{11})$/, 'Codice fiscale non valido: 16 caratteri alfanumerici o 11 cifre'));

/** Codice destinatario SDI: 7 caratteri alfanumerici. */
export const sdiCodeSchema = z
  .string()
  .transform(withoutSpaces)
  .pipe(z.string().regex(/^[A-Z0-9]{7}$/, 'Il codice destinatario SDI ha 7 caratteri alfanumerici'));

/** CAP: 5 cifre. */
export const postalCodeSchema = z.string().trim().regex(/^\d{5}$/, 'Il CAP ha 5 cifre');

/** Sigla della provincia: 2 lettere. */
export const provinceSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, 'La provincia è una sigla di 2 lettere');

/** Paese: codice ISO 3166-1 a 2 lettere. */
export const countrySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, 'Il paese è un codice ISO di 2 lettere (per esempio IT)');

/** Valuta: codice ISO 4217 a 3 lettere. */
export const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'La valuta è un codice ISO di 3 lettere (per esempio EUR)');

/** Email. */
export const emailSchema = z.string().trim().pipe(z.email('Indirizzo email non valido').max(254));

/** Telefono: testo libero (dentro `optionalField` gli spazi sono già tolti). */
export const phoneSchema = z.string().max(40, 'Al massimo 40 caratteri');

/**
 * Importo come stringa decimale con il punto, non negativo, al massimo 12 cifre intere e 2 decimali
 * (`numeric(14,2)`). Mai un numero in virgola mobile.
 */
export const amountSchema = z
  .string()
  .trim()
  .regex(
    /^\d{1,12}(\.\d{1,2})?$/,
    'Importo non valido: stringa decimale con il punto, al massimo 2 decimali (per esempio "1250.00")',
  );

/** Data contabile `AAAA-MM-GG`. */
export const dateSchema = z.iso.date('Data non valida: usa il formato AAAA-MM-GG');

/** Istante ISO 8601 con fuso orario. */
export const dateTimeSchema = z.iso.datetime({
  offset: true,
  error: 'Data e ora non valide: usa il formato ISO 8601 (per esempio 2026-11-13T09:30:00Z)',
});

/** Riferimento a un documento (percorso o indirizzo): testo libero. */
export const documentRefSchema = z.string().max(500, 'Al massimo 500 caratteri');

/** Identificativo. */
export const idSchema = z.uuid('Identificativo non valido');

// ---------------------------------------------------------------------------------------------------------------
// Elenchi
// ---------------------------------------------------------------------------------------------------------------

/**
 * Tetto dichiarato delle righe per pagina, uguale per tutti gli elenchi dell'API: è anche ciò che l'interfaccia chiede
 * per «tutti». Oltre ⇒ 400 con `field: 'limit'`. Non è «senza limite»: con più righe si usano le pagine (`offset`).
 */
export const MAX_LIMIT = 1000;
export const DEFAULT_LIMIT = 50;

const queryInteger = (label: string, min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/, `${label}: numero intero non negativo`)
    .transform(Number)
    .pipe(
      z
        .number()
        .int()
        .min(min, `${label}: almeno ${min}`)
        .max(max, `${label}: al massimo ${max}`),
    );

/** Parametri comuni degli elenchi: ricerca testuale, paginazione. */
export const listQueryShape = {
  q: optionalNotNull(z.string().trim().max(200, 'Ricerca: al massimo 200 caratteri')),
  limit: queryInteger('limit', 1, MAX_LIMIT).default(DEFAULT_LIMIT),
  offset: queryInteger('offset', 0, 1_000_000).default(0),
};

/** Risposta di un elenco: la pagina richiesta e il totale dei risultati. */
export interface ListResponse<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

/**
 * Codice della risposta 503 quando l'API non raggiunge il database: uguale per ogni indirizzo, accesso compreso.
 * Non è un errore di chi chiama né un difetto del codice: si riprova.
 */
export const DATABASE_UNAVAILABLE_CODE = 'DATABASE_UNAVAILABLE';
export const DATABASE_UNAVAILABLE_API_MESSAGE = 'Servizio non disponibile: database non raggiungibile.';

/** Corpo di una risposta d'errore dell'API. */
export interface ErrorResponse {
  statusCode: number;
  code: string;
  message: string;
  /** Campo coinvolto (per esempio nei doppioni). */
  field?: string;
  /** Problemi di validazione della richiesta. */
  issues?: string[];
  /** Conteggi che spiegano il rifiuto (per esempio `SupplierKindBlockers`), solo numeri. */
  counts?: Record<string, number>;
  /** Regola del Governor che ha negato l'operazione (per esempio `CAPABILITY_MISSING`), se c'è. */
  ruleCode?: string;
  /** Gate senza un verbale Go valido (`DELEGATION_GATE_MISSING`). */
  missingGates?: string[];
}
