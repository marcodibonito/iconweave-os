import { describe, expect, it } from 'vitest';
import {
  CHATGPT_AUTHORIZE_URL,
  CHATGPT_TERMINAL_REFRESH_ERRORS,
  CHATGPT_TOKEN_URL,
  chatGptAuthorizeUrl,
  chatGptRedirectUri,
  checkChatGptCallback,
  exchangeChatGptCode,
  newOAuthNonce,
  newOAuthState,
  newPkceVerifier,
  parseTokenResponse,
  pkceChallengeOf,
  refreshChatGptTokens,
  verifyChatGptIdToken,
} from '../../../src/index.js';
import { CLIENT_ID, fakeFetch, HOST_ID, json, makeKeys, SUBJECT } from './helpers.js';

// OAuth di «Sign in with ChatGPT» contro un servizio finto: indirizzo d'autorizzazione, ritorno dal browser, scambio
// del codice, rinnovo e verifica del token d'identità su un JWKS generato qui.

const tokenBody = (fields: Record<string, unknown> = {}) => ({
  access_token: 'accesso-nuovo',
  refresh_token: 'rinnovo-nuovo',
  id_token: 'id.nuovo',
  token_type: 'Bearer',
  expires_in: 3600,
  scope: 'chatgpt.tokens.use.direct email offline_access openid profile resource.invoke',
  earliest_refresh_at: 1_794_900_000,
  ...fields,
});

describe('richiesta d’autorizzazione', () => {
  const base = {
    hostId: HOST_ID,
    redirectUri: chatGptRedirectUri(54321),
    state: 'stato-1',
    nonce: 'nonce-1',
    codeChallenge: pkceChallengeOf('verificatore'),
  };

  it('prima registrazione: dynamic_agent_client, agent_name_hint, tutti i parametri documentati', () => {
    const url = new URL(chatGptAuthorizeUrl({ ...base, clientId: null }));
    expect(`${url.origin}${url.pathname}`).toBe('https://auth.openai.com/api/accounts/authorize');
    expect(CHATGPT_AUTHORIZE_URL).toBe('https://auth.openai.com/api/accounts/authorize');
    const p = url.searchParams;
    expect(p.get('client_id')).toBe('dynamic_agent_client');
    expect(p.get('agent_name_hint')).toBe('Iconweave OS');
    expect(p.get('ext_agent_host_id')).toBe(HOST_ID);
    expect(p.get('response_type')).toBe('code');
    expect(p.get('redirect_uri')).toBe('http://127.0.0.1:54321/auth/callback');
    expect(p.get('scope')).toBe('openid profile email offline_access resource.invoke chatgpt.tokens.use.direct');
    expect(p.get('resource')).toBe('https://api.openai.com/v1');
    expect(p.get('state')).toBe('stato-1');
    expect(p.get('nonce')).toBe('nonce-1');
    expect(p.get('code_challenge_method')).toBe('S256');
    expect(p.get('code_challenge')).toBe(pkceChallengeOf('verificatore'));
    expect(p.has('login_hint')).toBe(false);
    expect(p.has('id_token_hint')).toBe(false);
  });

  it('riautorizzazione: client rilasciato, mai agent_name_hint né id_token_hint; login_hint facoltativo', () => {
    const p = new URL(chatGptAuthorizeUrl({ ...base, clientId: CLIENT_ID, loginHint: 'proprietario@example.test' })).searchParams;
    expect(p.get('client_id')).toBe(CLIENT_ID);
    expect(p.has('agent_name_hint')).toBe(false);
    expect(p.has('id_token_hint')).toBe(false);
    expect(p.get('login_hint')).toBe('proprietario@example.test');
    expect(p.get('ext_agent_host_id')).toBe(HOST_ID);
  });

  it('PKCE S256, state e nonce nuovi a ogni tentativo; ritorno su 127.0.0.1, mai localhost', () => {
    const verifier = newPkceVerifier();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // vettore di RFC 7636, appendice B
    expect(pkceChallengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    expect(newOAuthState()).not.toBe(newOAuthState());
    expect(newOAuthNonce()).not.toBe(newOAuthNonce());
    expect(chatGptRedirectUri(1455)).toBe('http://127.0.0.1:1455/auth/callback');
  });
});

describe('ritorno dal browser', () => {
  const params = (values: Record<string, string>) => new URLSearchParams(values);

  it('nuova registrazione: codice e client rilasciato', () => {
    expect(checkChatGptCallback(params({ code: 'c', state: 's', client_id: CLIENT_ID }), { state: 's', savedClientId: null })).toEqual({
      ok: true,
      code: 'c',
      clientId: CLIENT_ID,
    });
  });

  it('state diverso o mancante: rifiutato prima di tutto, anche con un errore', () => {
    expect(checkChatGptCallback(params({ code: 'c', state: 'altro', client_id: CLIENT_ID }), { state: 's', savedClientId: null })).toEqual({
      ok: false,
      reason: 'STATE_MISMATCH',
    });
    expect(checkChatGptCallback(params({ error: 'access_denied' }), { state: 's', savedClientId: null })).toEqual({ ok: false, reason: 'STATE_MISMATCH' });
  });

  it('access_denied dopo lo state valido: ci si ferma', () => {
    expect(checkChatGptCallback(params({ error: 'access_denied', state: 's' }), { state: 's', savedClientId: null })).toEqual({
      ok: false,
      reason: 'ACCESS_DENIED',
      error: 'access_denied',
    });
    expect(checkChatGptCallback(params({ error: '<script>', state: 's' }), { state: 's', savedClientId: null })).toEqual({ ok: false, reason: 'OAUTH_ERROR' });
  });

  it('nuova registrazione senza client rilasciato (o con dynamic_agent_client): incompleta', () => {
    expect(checkChatGptCallback(params({ code: 'c', state: 's' }), { state: 's', savedClientId: null })).toMatchObject({ reason: 'REGISTRATION_INCOMPLETE' });
    expect(checkChatGptCallback(params({ code: 'c', state: 's', client_id: 'dynamic_agent_client' }), { state: 's', savedClientId: null })).toMatchObject({
      reason: 'REGISTRATION_INCOMPLETE',
    });
    expect(checkChatGptCallback(params({ state: 's', client_id: CLIENT_ID }), { state: 's', savedClientId: null })).toMatchObject({ reason: 'CODE_MISSING' });
  });

  it('riautorizzazione: client assente ammesso, client diverso rifiutato', () => {
    expect(checkChatGptCallback(params({ code: 'c', state: 's' }), { state: 's', savedClientId: CLIENT_ID })).toEqual({ ok: true, code: 'c', clientId: CLIENT_ID });
    expect(checkChatGptCallback(params({ code: 'c', state: 's', client_id: 'oaiapp_altro' }), { state: 's', savedClientId: CLIENT_ID })).toEqual({
      ok: false,
      reason: 'CLIENT_MISMATCH',
    });
  });
});

describe('scambio del codice e rinnovo', () => {
  it('scambio: form authorization_code con client, codice, verificatore, ritorno e resource; nessun segreto', async () => {
    const service = fakeFetch(() => json(200, tokenBody()));
    const result = await exchangeChatGptCode({
      fetch: service.fetch,
      clientId: CLIENT_ID,
      code: 'codice',
      codeVerifier: 'verificatore',
      redirectUri: 'http://127.0.0.1:5/auth/callback',
    });
    expect(result).toMatchObject({ ok: true, tokens: { accessToken: 'accesso-nuovo', refreshToken: 'rinnovo-nuovo', idToken: 'id.nuovo', expiresInSeconds: 3600 } });
    const call = service.calls[0];
    expect(call?.url).toBe(CHATGPT_TOKEN_URL);
    expect(call?.headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(Object.fromEntries(call?.form ?? [])).toEqual({
      grant_type: 'authorization_code',
      client_id: CLIENT_ID,
      code: 'codice',
      code_verifier: 'verificatore',
      redirect_uri: 'http://127.0.0.1:5/auth/callback',
      resource: 'https://api.openai.com/v1',
    });
  });

  it('scambio rifiutato: solo il codice OAuth, mai il resto', async () => {
    const service = fakeFetch(() => json(400, { error: 'invalid_grant', error_description: 'codice segreto ripetuto' }));
    const result = await exchangeChatGptCode({ fetch: service.fetch, clientId: CLIENT_ID, code: 'c', codeVerifier: 'v', redirectUri: 'r' });
    expect(result).toEqual({ ok: false, reason: 'REJECTED', status: 400, error: 'invalid_grant' });
  });

  it('scambio senza token d’identità: risposta non valida', async () => {
    const service = fakeFetch(() => json(200, tokenBody({ id_token: undefined })));
    expect(await exchangeChatGptCode({ fetch: service.fetch, clientId: CLIENT_ID, code: 'c', codeVerifier: 'v', redirectUri: 'r' })).toEqual({
      ok: false,
      reason: 'MALFORMED',
    });
  });

  it('rinnovo: form refresh_token con client, token e resource, senza scope', async () => {
    const service = fakeFetch(() => json(200, tokenBody()));
    const result = await refreshChatGptTokens({ fetch: service.fetch, clientId: CLIENT_ID, refreshToken: 'rinnovo-1' });
    expect(result).toMatchObject({ ok: true, tokens: { refreshToken: 'rinnovo-nuovo' } });
    expect(Object.fromEntries(service.calls[0]?.form ?? [])).toEqual({
      grant_type: 'refresh_token',
      client_id: CLIENT_ID,
      refresh_token: 'rinnovo-1',
      resource: 'https://api.openai.com/v1',
    });
  });

  it('ogni errore terminale documentato ⇒ da riautorizzare', async () => {
    expect([...CHATGPT_TERMINAL_REFRESH_ERRORS]).toEqual([
      'invalid_grant',
      'invalid_refresh_token',
      'token_expired',
      'refresh_token_expired',
      'refresh_token_invalidated',
      'refresh_token_reused',
    ]);
    for (const error of CHATGPT_TERMINAL_REFRESH_ERRORS) {
      const service = fakeFetch(() => json(400, { error }));
      expect(await refreshChatGptTokens({ fetch: service.fetch, clientId: CLIENT_ID, refreshToken: 'r' })).toEqual({ ok: false, kind: 'terminal', error });
    }
  });

  it('invalid_client e altri rifiuti: non terminali; 5xx, 429, rete e risposte illeggibili: transitori', async () => {
    const reject = fakeFetch(() => json(401, { error: 'invalid_client' }));
    expect(await refreshChatGptTokens({ fetch: reject.fetch, clientId: CLIENT_ID, refreshToken: 'r' })).toEqual({
      ok: false,
      kind: 'rejected',
      status: 401,
      error: 'invalid_client',
    });
    for (const status of [500, 502, 503, 429]) {
      const service = fakeFetch(() => json(status, { error: 'invalid_grant' }));
      expect(await refreshChatGptTokens({ fetch: service.fetch, clientId: CLIENT_ID, refreshToken: 'r' })).toEqual({ ok: false, kind: 'transient', cause: 'SERVER' });
    }
    const network = fakeFetch(() => {
      throw new TypeError('fetch failed');
    });
    expect(await refreshChatGptTokens({ fetch: network.fetch, clientId: CLIENT_ID, refreshToken: 'r' })).toEqual({ ok: false, kind: 'transient', cause: 'NETWORK' });
    const garbled = fakeFetch(() => new Response('non json', { status: 200 }));
    expect(await refreshChatGptTokens({ fetch: garbled.fetch, clientId: CLIENT_ID, refreshToken: 'r' })).toEqual({ ok: false, kind: 'transient', cause: 'MALFORMED' });
  });

  it('attesa scaduta ⇒ transitorio TIMEOUT', async () => {
    const slow = fakeFetch(
      (captured) =>
        new Promise<Response>((_, fail) => {
          void captured;
          setTimeout(() => fail(Object.assign(new Error('aborted'), { name: 'AbortError' })), 30);
        }),
    );
    expect(await refreshChatGptTokens({ fetch: slow.fetch, clientId: CLIENT_ID, refreshToken: 'r', timeoutMs: 10 })).toEqual({
      ok: false,
      kind: 'transient',
      cause: 'TIMEOUT',
    });
  });

  it('risposta dei token: scope in elenco ordinato, forme sbagliate rifiutate', () => {
    expect(parseTokenResponse(tokenBody())?.scopes).toEqual(['chatgpt.tokens.use.direct', 'email', 'offline_access', 'openid', 'profile', 'resource.invoke']);
    expect(parseTokenResponse(tokenBody({ scope: undefined }))?.scopes).toBeNull();
    expect(parseTokenResponse(tokenBody({ refresh_token: undefined }))?.refreshToken).toBeNull();
    expect(parseTokenResponse(tokenBody({ token_type: 'MAC' }))).toBeNull();
    expect(parseTokenResponse(tokenBody({ expires_in: -1 }))).toBeNull();
    expect(parseTokenResponse(tokenBody({ access_token: '' }))).toBeNull();
    expect(parseTokenResponse(null)).toBeNull();
  });
});

describe('token d’identità sul JWKS', () => {
  it('valido: firma, iss, aud, exp e nonce; identità dal sub', async () => {
    const keys = await makeKeys();
    const token = await keys.sign({ sub: SUBJECT, email: 'proprietario@example.test', nonce: 'n-1' });
    expect(await verifyChatGptIdToken(token, { clientId: CLIENT_ID, nonce: 'n-1', jwks: keys.jwks })).toEqual({
      ok: true,
      identity: { issuer: 'https://auth.openai.com', subject: SUBJECT, email: 'proprietario@example.test' },
    });
  });

  it('nonce diverso, aud diversa, issuer diverso, scaduto, chiave sconosciuta: rifiutati', async () => {
    const keys = await makeKeys();
    const other = await makeKeys('chiave-2');
    const check = (token: string, nonce: string | null = 'n-1') => verifyChatGptIdToken(token, { clientId: CLIENT_ID, nonce, jwks: keys.jwks });
    expect(await check(await keys.sign({ sub: SUBJECT, nonce: 'altro' }))).toEqual({ ok: false, reason: 'NONCE' });
    expect(await check(await keys.sign({ sub: SUBJECT }))).toEqual({ ok: false, reason: 'NONCE' });
    expect(await check(await keys.sign({ sub: SUBJECT, nonce: 'n-1' }, { audience: 'oaiapp_altro' }))).toEqual({ ok: false, reason: 'INVALID' });
    expect(await check(await keys.sign({ sub: SUBJECT, nonce: 'n-1' }, { audience: 'dynamic_agent_client' }))).toEqual({ ok: false, reason: 'INVALID' });
    expect(await check(await keys.sign({ sub: SUBJECT, nonce: 'n-1' }, { issuer: 'https://attaccante.example' }))).toEqual({ ok: false, reason: 'INVALID' });
    expect(await check(await keys.sign({ sub: SUBJECT, nonce: 'n-1' }, { expiresAt: Math.floor(Date.now() / 1000) - 3600 }))).toEqual({
      ok: false,
      reason: 'EXPIRED',
    });
    expect(await check(await other.sign({ sub: SUBJECT, nonce: 'n-1' }))).toEqual({ ok: false, reason: 'INVALID' });
    expect(await check('non.un.jwt')).toEqual({ ok: false, reason: 'INVALID' });
    // senza sub
    expect(await check(await keys.sign({ nonce: 'n-1' }))).toEqual({ ok: false, reason: 'INVALID' });
  });

  it('algoritmo diverso da RS256 (anche "none") rifiutato', async () => {
    const keys = await makeKeys();
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({ iss: 'https://auth.openai.com', aud: CLIENT_ID, sub: SUBJECT, nonce: 'n', exp: Math.floor(Date.now() / 1000) + 600 }),
    ).toString('base64url');
    expect(await verifyChatGptIdToken(`${header}.${payload}.`, { clientId: CLIENT_ID, nonce: 'n', jwks: keys.jwks })).toEqual({ ok: false, reason: 'INVALID' });
  });

  it('al rinnovo il nonce non si controlla (nonce: null)', async () => {
    const keys = await makeKeys();
    const token = await keys.sign({ sub: SUBJECT });
    expect(await verifyChatGptIdToken(token, { clientId: CLIENT_ID, nonce: null, jwks: keys.jwks })).toMatchObject({ ok: true });
  });
});
