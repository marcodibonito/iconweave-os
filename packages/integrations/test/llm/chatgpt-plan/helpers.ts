import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWTVerifyGetKey, SignJWT } from 'jose';
import { type ChatGptCredentials, CHATGPT_ISSUER, CHATGPT_SCOPES } from '../../../src/index.js';

// Banco di prova del flusso «Sign in with ChatGPT»: chiavi RSA e JWKS generati qui, token finti, cartelle temporanee
// fuori dal progetto. Nessuna chiamata vera a OpenAI.

export const CLIENT_ID = 'oaiapp_finto_123';
export const HOST_ID = 'urn:uuid:3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b';
export const SUBJECT = 'utente-opaco-1';

export interface Keys {
  jwks: JWTVerifyGetKey;
  sign: (claims: Record<string, unknown>, options?: { audience?: string; issuer?: string; expiresAt?: number; alg?: string }) => Promise<string>;
}

export async function makeKeys(kid = 'chiave-1'): Promise<Keys> {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid, alg: 'RS256', use: 'sig' };
  const jwks = createLocalJWKSet({ keys: [jwk] });
  const sign: Keys['sign'] = (claims, options = {}) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid })
      .setIssuer(options.issuer ?? CHATGPT_ISSUER)
      .setAudience(options.audience ?? CLIENT_ID)
      .setIssuedAt()
      .setExpirationTime(options.expiresAt ?? Math.floor(Date.now() / 1000) + 3600)
      .sign(privateKey);
  return { jwks, sign };
}

export async function tempDir(): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'iconweave-chatgpt-'));
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

export const usableRecord = (fields: Partial<ChatGptCredentials> = {}): ChatGptCredentials => ({
  email: 'proprietario@example.test',
  issuer: CHATGPT_ISSUER,
  subject: SUBJECT,
  client_id: CLIENT_ID,
  ext_agent_host_id: HOST_ID,
  id_token: 'id.token.finto',
  access_token: 'accesso-1',
  refresh_token: 'rinnovo-1',
  token_type: 'Bearer',
  expires_at: new Date(Date.now() + 3600_000).toISOString(),
  scopes: [...CHATGPT_SCOPES].sort(),
  saved_at: new Date().toISOString(),
  reauthorization_required: false,
  ...fields,
});

export interface Captured {
  url: string;
  form: URLSearchParams | null;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
  signal: AbortSignal | null;
}

/** `fetch` finto: registra le richieste e risponde con `responder`. */
export function fakeFetch(responder: (captured: Captured) => Response | Promise<Response>) {
  const calls: Captured[] = [];
  const fn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const raw = typeof init?.body === 'string' ? init.body : null;
    const isForm = headers['content-type']?.startsWith('application/x-www-form-urlencoded') ?? false;
    const captured: Captured = {
      url,
      headers,
      form: raw !== null && isForm ? new URLSearchParams(raw) : null,
      body: raw !== null && !isForm ? (JSON.parse(raw) as Record<string, unknown>) : null,
      signal: init?.signal ?? null,
    };
    calls.push(captured);
    return responder(captured);
  };
  return { calls, fetch: fn as typeof fetch };
}

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

export const delay = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
