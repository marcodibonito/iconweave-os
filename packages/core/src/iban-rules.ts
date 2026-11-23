// IBAN dei conti bancari e delle controparti dei movimenti: normalizzazione, controllo e mascheramento per l'interfaccia.
// Regola pura, senza dipendenze. Il controllo è quello dello standard ISO 13616: lunghezza del paese, caratteri ammessi
// e cifre di controllo con il modulo 97 (ISO 7064 MOD 97-10). Le lunghezze sono una tabella esplicita dei paesi SEPA
// comuni: un paese che non c'è è rifiutato (`IBAN_COUNTRY_UNSUPPORTED`), mai indovinato.

/**
 * Lunghezza dell'IBAN per paese (registro IBAN di SWIFT, paesi dell'area SEPA). Per l'Italia e San Marino si controlla
 * anche la struttura del BBAN: CIN (una lettera), ABI (5 cifre), CAB (5 cifre), conto (12 caratteri alfanumerici).
 */
export const IBAN_LENGTHS: Readonly<Record<string, number>> = Object.freeze({
  AD: 24,
  AT: 20,
  BE: 16,
  BG: 22,
  CH: 21,
  CY: 28,
  CZ: 24,
  DE: 22,
  DK: 18,
  EE: 20,
  ES: 24,
  FI: 18,
  FR: 27,
  GB: 22,
  GI: 23,
  GR: 27,
  HR: 21,
  HU: 28,
  IE: 22,
  IS: 26,
  IT: 27,
  LI: 21,
  LT: 20,
  LU: 20,
  LV: 21,
  MC: 27,
  MT: 31,
  NL: 18,
  NO: 15,
  PL: 28,
  PT: 25,
  RO: 24,
  SE: 24,
  SI: 19,
  SK: 24,
  SM: 27,
  VA: 22,
});

/** Struttura del BBAN dove la si controlla oltre alla lunghezza. */
const BBAN_PATTERNS: Readonly<Record<string, RegExp>> = Object.freeze({
  IT: /^[A-Z]\d{10}[0-9A-Z]{12}$/,
  SM: /^[A-Z]\d{10}[0-9A-Z]{12}$/,
});

/** Forma di un IBAN già normalizzato (anche nel CHECK del database): paese, due cifre, 11–30 alfanumerici. */
export const IBAN_PATTERN = /^[A-Z]{2}\d{2}[0-9A-Z]{11,30}$/;

export const IBAN_ERROR_CODES = ['IBAN_FORMAT', 'IBAN_COUNTRY_UNSUPPORTED', 'IBAN_LENGTH', 'IBAN_STRUCTURE', 'IBAN_CHECKSUM'] as const;
export type IbanErrorCode = (typeof IBAN_ERROR_CODES)[number];

export type IbanCheck = { ok: true; iban: string } | { ok: false; code: IbanErrorCode; message: string };

/** Maiuscole e senza spazi (anche quelli non separabili e le tabulazioni): `it60 x054…` ⇒ `IT60X054…`. */
export function normalizeIban(value: string): string {
  return value.replace(/\s+/gu, '').toUpperCase();
}

/** Resto del modulo 97 del numero ottenuto spostando le prime quattro lettere in fondo e le lettere in numeri (A=10). */
function mod97(iban: string): number {
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const char of rearranged) {
    const code = char.charCodeAt(0);
    const digits = code >= 65 && code <= 90 ? String(code - 55) : char;
    for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder;
}

/** Controllo completo; restituisce l'IBAN normalizzato oppure il motivo del rifiuto in parole. */
export function checkIban(value: string): IbanCheck {
  const iban = normalizeIban(value);
  if (!/^[A-Z]{2}\d{2}[0-9A-Z]+$/.test(iban)) {
    return { ok: false, code: 'IBAN_FORMAT', message: 'IBAN non valido: due lettere del paese, due cifre di controllo, poi lettere e cifre.' };
  }
  const country = iban.slice(0, 2);
  const length = Object.hasOwn(IBAN_LENGTHS, country) ? IBAN_LENGTHS[country] : undefined;
  if (length === undefined) {
    return { ok: false, code: 'IBAN_COUNTRY_UNSUPPORTED', message: `IBAN di un paese non gestito (${country}): sono ammessi i paesi dell'area SEPA.` };
  }
  if (iban.length !== length) {
    return { ok: false, code: 'IBAN_LENGTH', message: `IBAN non valido: per il paese ${country} ha ${length} caratteri, questo ne ha ${iban.length}.` };
  }
  const bban = Object.hasOwn(BBAN_PATTERNS, country) ? BBAN_PATTERNS[country] : undefined;
  if (bban && !bban.test(iban.slice(4))) {
    return { ok: false, code: 'IBAN_STRUCTURE', message: 'IBAN non valido: dopo le cifre di controllo vengono il CIN (una lettera), ABI e CAB (10 cifre) e il conto (12 caratteri).' };
  }
  if (mod97(iban) !== 1) {
    return { ok: false, code: 'IBAN_CHECKSUM', message: 'IBAN non valido: le cifre di controllo non tornano. Controlla di averlo copiato per intero.' };
  }
  return { ok: true, iban };
}

export const isValidIban = (value: string): boolean => checkIban(value).ok;

/**
 * IBAN mascherato per l'interfaccia e per i messaggi d'errore: paese e cifre di controllo, due gruppi coperti, ultime
 * quattro (`IT60 •••• •••• 1234`). Il numero dei gruppi coperti è fisso: non dice la lunghezza. Un testo troppo corto
 * per essere un IBAN si copre per intero.
 */
export function maskIban(value: string): string {
  const iban = normalizeIban(value);
  if (iban.length < 8) return '•••• ••••';
  return `${iban.slice(0, 4)} •••• •••• ${iban.slice(-4)}`;
}

/** IBAN in gruppi di quattro, per leggerlo per intero (`IT60 X054 2811 …`). */
export function formatIban(value: string): string {
  return normalizeIban(value).replace(/(.{4})(?=.)/g, '$1 ');
}
