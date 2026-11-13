import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseAuthConfig } from './auth.config.js';
import { base32Encode } from './totp.js';

const valid = {
  OWNER_API_TOKEN: randomBytes(32).toString('base64url'),
  OWNER_TOTP_SECRET: base32Encode(randomBytes(20)),
  OWNER_EMAIL: 'Proprietario@Example.test',
};

describe('configurazione dell\'accesso', () => {
  it('con tutti i valori l\'accesso è configurato', () => {
    const state = parseAuthConfig(valid);
    expect(state.ok).toBe(true);
    if (state.ok) {
      expect(state.config.ownerEmail).toBe('proprietario@example.test');
      expect(state.config.cookieSecure).toBe(false);
    }
  });

  it('in produzione il cookie è secure', () => {
    const state = parseAuthConfig({ ...valid, NODE_ENV: 'production' });
    expect(state.ok && state.config.cookieSecure).toBe(true);
  });

  it.each([
    ['token mancante', { ...valid, OWNER_API_TOKEN: undefined }, 'OWNER_API_TOKEN'],
    ['token troppo corto', { ...valid, OWNER_API_TOKEN: 'corto' }, 'OWNER_API_TOKEN'],
    ['segreto TOTP mancante', { ...valid, OWNER_TOTP_SECRET: '' }, 'OWNER_TOTP_SECRET'],
    ['segreto TOTP non base32', { ...valid, OWNER_TOTP_SECRET: '1111!!!!' }, 'OWNER_TOTP_SECRET'],
    ['segreto TOTP sotto i 128 bit', { ...valid, OWNER_TOTP_SECRET: base32Encode(randomBytes(10)) }, 'OWNER_TOTP_SECRET'],
    ['email mancante', { ...valid, OWNER_EMAIL: ' ' }, 'OWNER_EMAIL'],
  ])('%s: accesso chiuso', (_name, env, variable) => {
    const state = parseAuthConfig(env);
    expect(state).toEqual({ ok: false, missing: [variable] });
  });
});
