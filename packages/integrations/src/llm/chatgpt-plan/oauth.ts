import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, errors as joseErrors, type JWTVerifyGetKey, jwtVerify } from 'jose';
import {
  CHATGPT_AGENT_NAME,
  CHATGPT_AUTHORIZE_URL,
  CHATGPT_CALLBACK_PATH,
  CHATGPT_DYNAMIC_CLIENT_ID,
  CHATGPT_ID_TOKEN_ALGORITHMS,
  CHATGPT_ISSUER,
  CHATGPT_JWKS_URL,
  CHATGPT_RESOURCE,
  CHATGPT_SCOPES,
  CHATGPT_TERMINAL_REFRESH_ERRORS,
  CHATGPT_TOKEN_TIMEOUT_MS,
  CHATGPT_TOKEN_URL,
} from './constants.js';

// OAuth di «Sign in with ChatGPT» (pagine «Sign in», «Accounts and sessions», «Token reference», «Errors and
// recovery»): richiesta d'autorizzazione con PKCE S256, `state` e `nonce` nuovi a ogni tentativo, ritorno su
// 127.0.0.1, scambio del codice e rinnovo come form `application/x-www-form-urlencoded` senza segreto del client
// (client pubblico), token d'identità verificato sul JWKS pubblicato (firma RS256, iss, aud = client rilasciato, exp,
// nonce). Nessun token esce mai da qui in un messaggio o in un indirizzo diverso da quello di OpenAI.

export type { JWTVerifyGetKey } from 'jose';

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

// --- PKCE, state, nonce ----------------------------------------------------------------------------------------------

/** Verificatore PKCE: 43 caratteri non riservati (32 byte casuali in base64url). */
export const newPkceVerifier = (): string => randomBytes(32).toString('base64url');
/** BASE64URL(SHA-256(verificatore)), senza riempimento. */
export const pkceChallengeOf = (verifier: string): string => createHash('sha256').update(verifier).digest('base64url');
export const newOAuthState = (): string => randomBytes(24).toString('base64url');
export const newOAuthNonce = (): string => randomBytes(24).toString('base64url');

/** Indirizzo di ritorno: sempre `http://127.0.0.1:<porta>/auth/callback`, mai `localhost`. */
export const chatGptRedirectUri = (port: number): string => `http://127.0.0.1:${port}${CHATGPT_CALLBACK_PATH}`;

export interface AuthorizeUrlInput {
  /** Client rilasciato (riautorizzazione), oppure null alla prima registrazione dinamica. */
  clientId: string | null;
  hostId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
  /** Email del token d'identità già verificato, solo alla riautorizzazione. */
  loginHint?: string | null;
  authorizeUrl?: string;
}

/**
 * Indirizzo della richiesta d'autorizzazione. Alla prima registrazione `client_id=dynamic_agent_client` e
 * `agent_name_hint`; dopo, solo il client rilasciato e mai `agent_name_hint`. `id_token_hint` non si manda mai (scelta
 * prudente: niente token negli indirizzi né nella cronologia del browser; si mostra solo la scelta dell'account).
 */
export function chatGptAuthorizeUrl(input: AuthorizeUrlInput): string {
  const url = new URL(input.authorizeUrl ?? CHATGPT_AUTHORIZE_URL);
  const params = url.searchParams;
  params.set('client_id', input.clientId ?? CHATGPT_DYNAMIC_CLIENT_ID);
  if (input.clientId === null) params.set('agent_name_hint', CHATGPT_AGENT_NAME);
  params.set('ext_agent_host_id', input.hostId);
  if (input.clientId !== null && input.loginHint) params.set('login_hint', input.loginHint);
  params.set('response_type', 'code');
  params.set('redirect_uri', input.redirectUri);
  params.set('scope', CHATGPT_SCOPES.join(' '));
  params.set('resource', CHATGPT_RESOURCE);
  params.set('state', input.state);
  params.set('nonce', input.nonce);
  params.set('code_challenge_method', 'S256');
  params.set('code_challenge', input.codeChallenge);
  return url.toString();
}

// --- ritorno dal browser ---------------------------------------------------------------------------------------------

export type CallbackCheck =
  | { ok: true; code: string; clientId: string }
  | {
      ok: false;
      reason: 'STATE_MISMATCH' | 'ACCESS_DENIED' | 'OAUTH_ERROR' | 'CODE_MISSING' | 'REGISTRATION_INCOMPLETE' | 'CLIENT_MISMATCH';
      /** Codice OAuth dell'errore, solo se ben formato. */
      error?: string;
    };

const OAUTH_CODE = /^[a-z0-9_.]{1,60}$/;

/**
 * Controlla i parametri del ritorno, nell'ordine della guida: prima `state` (anche per un errore), poi l'errore OAuth
 * (`access_denied` ⇒ ci si ferma, nessuno scambio), poi il codice, poi il client: nuova registrazione ⇒ serve il
 * `client_id` rilasciato (mai `dynamic_agent_client`), altrimenti registrazione incompleta; riautorizzazione ⇒ il
 * client può mancare, ma se c'è e non è quello salvato il ritorno si rifiuta.
 */
export function checkChatGptCallback(
  params: URLSearchParams,
  expected: { state: string; savedClientId: string | null },
): CallbackCheck {
  const state = params.get('state');
  if (state === null || state !== expected.state) return { ok: false, reason: 'STATE_MISMATCH' };
  const error = params.get('error');
  if (error !== null) {
    const code = OAUTH_CODE.test(error) ? error : undefined;
    if (error === 'access_denied') return { ok: false, reason: 'ACCESS_DENIED', error };
    return code ? { ok: false, reason: 'OAUTH_ERROR', error: code } : { ok: false, reason: 'OAUTH_ERROR' };
  }
  const code = params.get('code');
  if (!code) return { ok: false, reason: 'CODE_MISSING' };
  const returned = params.get('client_id');
  if (expected.savedClientId === null) {
    if (!returned || returned === CHATGPT_DYNAMIC_CLIENT_ID || !/^[A-Za-z0-9._:-]{1,200}$/.test(returned)) {
      return { ok: false, reason: 'REGISTRATION_INCOMPLETE' };
    }
    return { ok: true, code, clientId: returned };
  }
  if (returned !== null && returned !== expected.savedClientId) return { ok: false, reason: 'CLIENT_MISMATCH' };
  return { ok: true, code, clientId: expected.savedClientId };
}

// --- risposta dei token ----------------------------------------------------------------------------------------------

export interface ChatGptTokenSet {
  accessToken: string;
  /** Assente se il servizio non l'ha rilasciato (allora si tiene quello di prima). */
  refreshToken: string | null;
  /** Assente su un rinnovo che non lo rilascia. */
  idToken: string | null;
  tokenType: 'Bearer';
  expiresInSeconds: number;
  /** Dallo `scope` della risposta (testo separato da spazi); null se la risposta non lo porta. */
  scopes: string[] | null;
}

const TOKEN_TEXT = /^[\x21-\x7e]{1,20000}$/;

/** Legge la risposta dei token senza mai ripeterne il contenuto; null se la forma non è quella attesa. */
export function parseTokenResponse(body: unknown): ChatGptTokenSet | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  const access = b.access_token;
  if (typeof access !== 'string' || !TOKEN_TEXT.test(access)) return null;
  if (typeof b.token_type !== 'string' || b.token_type.toLowerCase() !== 'bearer') return null;
  const expires = b.expires_in;
  if (typeof expires !== 'number' || !Number.isFinite(expires) || expires <= 0 || expires > 30 * 24 * 3600) return null;
  const refresh = typeof b.refresh_token === 'string' && TOKEN_TEXT.test(b.refresh_token) ? b.refresh_token : null;
  const id = typeof b.id_token === 'string' && TOKEN_TEXT.test(b.id_token) ? b.id_token : null;
  const scopes =
    typeof b.scope === 'string'
      ? [...new Set(b.scope.split(/\s+/).filter((s) => /^[A-Za-z0-9._:/-]{1,200}$/.test(s)))].sort()
      : null;
  return { accessToken: access, refreshToken: refresh, idToken: id, tokenType: 'Bearer', expiresInSeconds: Math.floor(expires), scopes };
}

/** Solo il codice d'errore OAuth (`error`), mai il resto della risposta. */
export async function oauthErrorCode(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { error?: unknown };
    return typeof body.error === 'string' && OAUTH_CODE.test(body.error) ? body.error : null;
  } catch {
    return null;
  }
}

async function postForm(fetchFn: FetchLike, url: string, form: Record<string, string>, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(form).toString(),
      signal: controller.signal,
      redirect: 'error',
    });
  } finally {
    clearTimeout(timer);
  }
}

export type CodeExchangeResult =
  | { ok: true; tokens: ChatGptTokenSet }
  | { ok: false; reason: 'REJECTED' | 'NETWORK' | 'MALFORMED'; status?: number; error?: string };

/** Scambio del codice: `authorization_code` con client rilasciato, codice, verificatore, stesso indirizzo di ritorno. */
export async function exchangeChatGptCode(input: {
  fetch?: FetchLike;
  tokenUrl?: string;
  clientId: string;
  code: string;
  codeVerifier: string;
  redirectUri: string;
  timeoutMs?: number;
}): Promise<CodeExchangeResult> {
  let response: Response;
  try {
    response = await postForm(
      input.fetch ?? ((url, init) => fetch(url, init)),
      input.tokenUrl ?? CHATGPT_TOKEN_URL,
      {
        grant_type: 'authorization_code',
        client_id: input.clientId,
        code: input.code,
        code_verifier: input.codeVerifier,
        redirect_uri: input.redirectUri,
        resource: CHATGPT_RESOURCE,
      },
      input.timeoutMs ?? CHATGPT_TOKEN_TIMEOUT_MS,
    );
  } catch {
    return { ok: false, reason: 'NETWORK' };
  }
  if (!response.ok) {
    const error = await oauthErrorCode(response);
    return { ok: false, reason: 'REJECTED', status: response.status, ...(error ? { error } : {}) };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, reason: 'MALFORMED' };
  }
  const tokens = parseTokenResponse(body);
  if (!tokens || tokens.idToken === null) return { ok: false, reason: 'MALFORMED' };
  return { ok: true, tokens };
}

export type RefreshResult =
  | { ok: true; tokens: ChatGptTokenSet }
  /** Token di aggiornamento inutilizzabile: si cancellano i token e si riautorizza con il client salvato. */
  | { ok: false; kind: 'terminal'; error: string }
  /** Rifiuto non terminale (per esempio `invalid_client`): nessuna cancellazione. */
  | { ok: false; kind: 'rejected'; status: number; error: string | null }
  /** Rete, attesa scaduta, 5xx o risposta illeggibile: transitorio, nessuna cancellazione. */
  | { ok: false; kind: 'transient'; cause: 'NETWORK' | 'TIMEOUT' | 'SERVER' | 'MALFORMED' };

const TERMINAL = new Set<string>(CHATGPT_TERMINAL_REFRESH_ERRORS);

/** Rinnovo: `refresh_token` con il client rilasciato, il token salvato e `resource`; `scope` omesso (stesso consenso). */
export async function refreshChatGptTokens(input: {
  fetch?: FetchLike;
  tokenUrl?: string;
  clientId: string;
  refreshToken: string;
  timeoutMs?: number;
}): Promise<RefreshResult> {
  let response: Response;
  try {
    response = await postForm(
      input.fetch ?? ((url, init) => fetch(url, init)),
      input.tokenUrl ?? CHATGPT_TOKEN_URL,
      { grant_type: 'refresh_token', client_id: input.clientId, refresh_token: input.refreshToken, resource: CHATGPT_RESOURCE },
      input.timeoutMs ?? CHATGPT_TOKEN_TIMEOUT_MS,
    );
  } catch (error) {
    return { ok: false, kind: 'transient', cause: (error as Error)?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK' };
  }
  if (response.status >= 500 || response.status === 408 || response.status === 429) {
    return { ok: false, kind: 'transient', cause: 'SERVER' };
  }
  if (!response.ok) {
    const error = await oauthErrorCode(response);
    if (error !== null && TERMINAL.has(error)) return { ok: false, kind: 'terminal', error };
    return { ok: false, kind: 'rejected', status: response.status, error };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, kind: 'transient', cause: 'MALFORMED' };
  }
  const tokens = parseTokenResponse(body);
  return tokens ? { ok: true, tokens } : { ok: false, kind: 'transient', cause: 'MALFORMED' };
}

// --- token d'identità ------------------------------------------------------------------------------------------------

/** JWKS pubblicato da OpenAI (scaricato e tenuto in memoria da `jose`). */
export const chatGptRemoteJwks = (url: string = CHATGPT_JWKS_URL): JWTVerifyGetKey => createRemoteJWKSet(new URL(url));

export interface VerifiedIdentity {
  issuer: string;
  subject: string;
  email: string | null;
}

export type IdTokenCheck = { ok: true; identity: VerifiedIdentity } | { ok: false; reason: 'INVALID' | 'EXPIRED' | 'NONCE' | 'JWKS_UNAVAILABLE' };

/**
 * Verifica del token d'identità: firma sul JWKS pubblicato (solo RS256), `iss` = https://auth.openai.com, `aud` = client
 * rilasciato, `exp` non passata, `nonce` uguale a quello del tentativo (quando c'è un tentativo: non al rinnovo), `sub`
 * presente. L'identità è `sub`, non l'email (che non è stabile).
 */
export async function verifyChatGptIdToken(
  idToken: string,
  input: { clientId: string; nonce: string | null; jwks: JWTVerifyGetKey; now?: Date },
): Promise<IdTokenCheck> {
  try {
    const { payload } = await jwtVerify(idToken, input.jwks, {
      issuer: CHATGPT_ISSUER,
      audience: input.clientId,
      algorithms: [...CHATGPT_ID_TOKEN_ALGORITHMS],
      requiredClaims: ['exp', 'sub', 'iss', 'aud'],
      ...(input.now ? { currentDate: input.now } : {}),
    });
    if (input.nonce !== null && payload.nonce !== input.nonce) return { ok: false, reason: 'NONCE' };
    if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 200) return { ok: false, reason: 'INVALID' };
    const email = typeof payload.email === 'string' && /^[^@\s]{1,200}@[^@\s]{1,200}$/.test(payload.email) ? payload.email : null;
    return { ok: true, identity: { issuer: CHATGPT_ISSUER, subject: payload.sub, email } };
  } catch (error) {
    if (error instanceof joseErrors.JWTExpired) return { ok: false, reason: 'EXPIRED' };
    if (error instanceof joseErrors.JWKSTimeout || (error instanceof TypeError && /fetch/i.test(error.message))) {
      return { ok: false, reason: 'JWKS_UNAVAILABLE' };
    }
    return { ok: false, reason: 'INVALID' };
  }
}
