import { createHash } from 'node:crypto';
import { base32Decode } from './totp.js';

/** Variabili d'ambiente lette dall'accesso. I valori non finiscono mai nei log. */
export interface AuthConfigInput {
  OWNER_API_TOKEN?: string | undefined;
  OWNER_TOTP_SECRET?: string | undefined;
  OWNER_EMAIL?: string | undefined;
  NODE_ENV?: string | undefined;
}

export interface AuthConfig {
  /** SHA-256 del token del proprietario: il confronto avviene tra impronte di lunghezza fissa. */
  ownerTokenDigest: Buffer;
  totpKey: Buffer;
  ownerEmail: string;
  cookieSecure: boolean;
}

export type AuthConfigState = { ok: true; config: AuthConfig } | { ok: false; missing: string[] };

export const AUTH_CONFIG = Symbol('AUTH_CONFIG');

/** Lunghezze minime: un token corto o un segreto TOTP sotto i 128 bit chiudono l'accesso. */
const MIN_TOKEN_LENGTH = 32;
const MIN_TOTP_KEY_BYTES = 16;

/** Legge la configurazione. Se manca qualcosa l'accesso resta chiuso: mai aperto per difetto. */
export function parseAuthConfig(env: AuthConfigInput): AuthConfigState {
  const missing: string[] = [];
  const token = env.OWNER_API_TOKEN?.trim() ?? '';
  if (token.length < MIN_TOKEN_LENGTH) missing.push('OWNER_API_TOKEN');
  let totpKey: Buffer = Buffer.alloc(0);
  try {
    totpKey = base32Decode(env.OWNER_TOTP_SECRET ?? '');
  } catch {
    totpKey = Buffer.alloc(0);
  }
  if (totpKey.length < MIN_TOTP_KEY_BYTES) missing.push('OWNER_TOTP_SECRET');
  const email = env.OWNER_EMAIL?.trim().toLowerCase() ?? '';
  if (!email) missing.push('OWNER_EMAIL');
  if (missing.length > 0) return { ok: false, missing };
  return {
    ok: true,
    config: {
      ownerTokenDigest: createHash('sha256').update(token).digest(),
      totpKey,
      ownerEmail: email,
      cookieSecure: env.NODE_ENV === 'production',
    },
  };
}
