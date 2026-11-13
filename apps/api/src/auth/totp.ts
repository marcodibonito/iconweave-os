import { createHmac, timingSafeEqual } from 'node:crypto';

// TOTP secondo la RFC 6238 (HMAC-SHA-1, passo di 30 secondi), costruito sull'HOTP della RFC 4226.
// Funzioni pure: l'ora arriva sempre come parametro.

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_WINDOW = 1;

/** Codifica base32 (RFC 4648) senza riempimento, come si usa negli indirizzi otpauth://. */
export function base32Encode(data: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of data) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

/** Decodifica base32: ignora spazi, trattini, riempimento e maiuscole/minuscole. */
export function base32Decode(input: string): Buffer {
  const clean = input.replace(/[\s=-]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) throw new Error('Segreto base32 non valido');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** HOTP (RFC 4226): codice per un contatore. */
export function hotp(key: Uint8Array, counter: number, digits = TOTP_DIGITS): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', key).update(message).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, '0');
}

/** Passo TOTP per un istante in millisecondi. */
export function totpStep(nowMs: number, periodSeconds = TOTP_PERIOD_SECONDS): number {
  return Math.floor(nowMs / 1000 / periodSeconds);
}

/** Codice TOTP per un passo. */
export function totp(key: Uint8Array, step: number, digits = TOTP_DIGITS): string {
  return hotp(key, step, digits);
}

/**
 * Confronta il codice con i passi nella finestra (±1) e restituisce il passo che corrisponde, oppure null.
 * Il confronto avviene in tempo costante su tutti i passi della finestra. Il controllo che il passo non sia
 * già stato usato spetta a chi chiama.
 */
export function matchTotp(key: Uint8Array, code: string, nowMs: number, window = TOTP_WINDOW): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = totpStep(nowMs);
  const given = Buffer.from(code);
  let matched: number | null = null;
  for (let step = current - window; step <= current + window; step++) {
    if (step < 0) continue;
    if (timingSafeEqual(Buffer.from(totp(key, step)), given) && matched === null) matched = step;
  }
  return matched;
}
