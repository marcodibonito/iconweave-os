import { isSecurityTestProfileKey, SECURITY_TEST_DATABASE_NAME_PATTERN, type SecurityTestProfileKey } from '@iconweave/core';

// Lettura dell'ambiente della CLI della parte API della batteria ostile (puntata 81): SOLO le tre variabili sotto, mai
// il `.env` né altre variabili. Il database deve essere un usa e getta `iw_sec_<16 hex>`, altrimenti rifiuto.

export interface SecurityApiCliConfig {
  databaseUrl: string;
  profile: SecurityTestProfileKey;
  sentinelSeed: string;
}

export type SecurityApiCliParse = { ok: true; config: SecurityApiCliConfig } | { ok: false; code: string };

export function parseSecurityApiEnv(env: Readonly<Record<string, string | undefined>>): SecurityApiCliParse {
  const databaseUrl = env.SECURITY_API_DATABASE_URL;
  const profile = env.SECURITY_API_PROFILE;
  const seed = env.SECURITY_API_SEED;
  if (!databaseUrl) return { ok: false, code: 'DATABASE_URL_MISSING' };
  let name: string;
  try {
    const url = new URL(databaseUrl);
    if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') return { ok: false, code: 'DATABASE_URL_INVALID' };
    name = decodeURIComponent(url.pathname.replace(/^\//, ''));
  } catch {
    return { ok: false, code: 'DATABASE_URL_INVALID' };
  }
  if (!SECURITY_TEST_DATABASE_NAME_PATTERN.test(name)) return { ok: false, code: 'DATABASE_NOT_DISPOSABLE' };
  if (!profile || !isSecurityTestProfileKey(profile)) return { ok: false, code: 'PROFILE_INVALID' };
  if (!seed || !/^[0-9a-f]{8,32}$/.test(seed)) return { ok: false, code: 'SEED_INVALID' };
  return { ok: true, config: { databaseUrl, profile, sentinelSeed: seed } };
}
