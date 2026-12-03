import { chmod, lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCredentialsFile, writeCredentialsFile } from '@iconweave/integrations';
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWTVerifyGetKey, SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runChatGptSetup, type ChatGptSetupOptions } from './chatgpt-setup.js';

// `pnpm chatgpt:setup` contro un servizio OAuth finto: il «browser» è una richiesta vera al server di ritorno su
// 127.0.0.1, lo scambio del codice un `fetch` finto, il JWKS generato qui. Nessuna chiamata a OpenAI.

const PROJECT_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const ISSUED = 'oaiapp_rilasciato_42';
const SUBJECT = 'utente-opaco-1';
const EMAIL = 'proprietario@example.test';
const SECRET_ACCESS = 'accesso-segreto-mai-stampato';
const SECRET_REFRESH = 'rinnovo-segreto-mai-stampato';
const SECRET_CODE = 'codice-segreto-mai-stampato';

let dir: string;
let envPath: string;
let credentialsPath: string;
let keys: { jwks: JWTVerifyGetKey; sign: (claims: Record<string, unknown>, audience?: string) => Promise<string> };

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'iconweave-chatgpt-setup-'));
  envPath = join(dir, '.env');
  credentialsPath = join(dir, 'config', 'iconweave', 'chatgpt-credentials.json');
  await writeFile(envPath, `PORT=3000\nCHATGPT_CREDENTIALS_FILE=${credentialsPath}\n`);
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' }] });
  keys = {
    jwks,
    sign: (claims, audience = ISSUED) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer('https://auth.openai.com')
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(privateKey),
  };
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

interface BrowserPlan {
  /** Parametri del ritorno; `state` è quello della richiesta salvo `state` esplicito. */
  callback: (authorize: URL) => Record<string, string>;
}

interface Service {
  authorize: URL[];
  tokenForms: URLSearchParams[];
}

function setup(
  plan: BrowserPlan,
  token: (form: URLSearchParams, authorize: URL) => Response | Promise<Response>,
  fields: Partial<ChatGptSetupOptions> = {},
) {
  const printed: string[] = [];
  const service: Service = { authorize: [], tokenForms: [] };
  const options: ChatGptSetupOptions = {
    envPath,
    projectRoot: PROJECT_ROOT,
    reauthorize: false,
    print: (line) => printed.push(line),
    jwks: keys.jwks,
    timeoutMs: 5_000,
    openUrl: async (url) => {
      const authorize = new URL(url);
      service.authorize.push(authorize);
      const redirect = new URL(authorize.searchParams.get('redirect_uri') ?? '');
      for (const [k, v] of Object.entries(plan.callback(authorize))) redirect.searchParams.set(k, v);
      // il «browser» segue il ritorno sul server locale
      setTimeout(() => void fetch(redirect).catch(() => undefined), 10);
      return true;
    },
    fetch: async (_url, init) => {
      const form = new URLSearchParams(String(init.body));
      service.tokenForms.push(form);
      return token(form, service.authorize.at(-1) as URL);
    },
    ...fields,
  };
  return { run: () => runChatGptSetup(options), printed, service };
}

const goodCallback: BrowserPlan = {
  callback: (a) => ({ code: SECRET_CODE, state: a.searchParams.get('state') ?? '', scope: 'chatgpt.tokens.use.direct email', client_id: ISSUED }),
};

const tokenResponse = async (authorize: URL, fields: Record<string, unknown> = {}) =>
  new Response(
    JSON.stringify({
      access_token: SECRET_ACCESS,
      refresh_token: SECRET_REFRESH,
      id_token: await keys.sign({ sub: SUBJECT, email: EMAIL, nonce: authorize.searchParams.get('nonce') }),
      token_type: 'Bearer',
      expires_in: 3600,
      scope: 'chatgpt.tokens.use.direct email offline_access openid profile resource.invoke',
      ...fields,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );

const saved = async () => {
  const read = await readCredentialsFile(credentialsPath);
  if (!read.ok) throw new Error(read.failure);
  return read.record;
};

describe('prima registrazione', () => {
  it('registrazione dinamica: richiesta, scambio, verifica, file 600 in una cartella 700; nessun token stampato', async () => {
    const { run, printed, service } = setup(goodCallback, (_form, authorize) => tokenResponse(authorize));
    const result = await run();
    expect(result).toEqual({ outcome: 'CONFIGURED', email: EMAIL, path: credentialsPath });
    const authorize = service.authorize[0] as URL;
    expect(authorize.origin + authorize.pathname).toBe('https://auth.openai.com/api/accounts/authorize');
    expect(authorize.searchParams.get('client_id')).toBe('dynamic_agent_client');
    expect(authorize.searchParams.get('agent_name_hint')).toBe('Iconweave OS');
    expect(authorize.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    const hostId = authorize.searchParams.get('ext_agent_host_id');
    expect(hostId).toMatch(/^urn:uuid:/);
    const form = service.tokenForms[0] as URLSearchParams;
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('client_id')).toBe(ISSUED);
    expect(form.get('code')).toBe(SECRET_CODE);
    expect(form.get('redirect_uri')).toBe(authorize.searchParams.get('redirect_uri'));
    expect(form.get('resource')).toBe('https://api.openai.com/v1');
    expect(form.has('client_secret')).toBe(false);
    const record = await saved();
    expect(record).toMatchObject({
      email: EMAIL,
      issuer: 'https://auth.openai.com',
      subject: SUBJECT,
      client_id: ISSUED,
      ext_agent_host_id: hostId,
      access_token: SECRET_ACCESS,
      refresh_token: SECRET_REFRESH,
      token_type: 'Bearer',
      reauthorization_required: false,
    });
    expect(record.scopes).toContain('chatgpt.tokens.use.direct');
    expect((await lstat(credentialsPath)).mode & 0o777).toBe(0o600);
    expect((await lstat(join(dir, 'config', 'iconweave'))).mode & 0o777).toBe(0o700);
    expect(printed).toContain(`Accesso riuscito come ${EMAIL}; credenziali salvate in ${credentialsPath}`);
    expect(printed.join('\n')).toContain('chatgpt.tokens.use.direct');
    const all = printed.join('\n');
    for (const secret of [SECRET_ACCESS, SECRET_REFRESH, SECRET_CODE]) expect(all).not.toContain(secret);
    // Nessun JWT stampato (token d'identità compreso): cerca la forma intestazione.contenuto., non il solo «eyJ», che può
    // comparire per caso nei valori casuali dell'indirizzo (`state`, `nonce`), senza punti.
    expect(all).not.toMatch(/eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\./);
    // il .env non cambia: le credenziali non ci vanno
    expect(await readFile(envPath, 'utf8')).toBe(`PORT=3000\nCHATGPT_CREDENTIALS_FILE=${credentialsPath}\n`);
  });

  it('già registrato e senza --riautorizza: si ferma senza aprire il browser', async () => {
    const first = setup(goodCallback, (_f, a) => tokenResponse(a));
    await first.run();
    const second = setup(goodCallback, (_f, a) => tokenResponse(a));
    expect(await second.run()).toMatchObject({ outcome: 'ALREADY_REGISTERED' });
    expect(second.service.authorize).toHaveLength(0);
    expect(second.printed.join('\n')).toContain('--riautorizza');
  });

  it('percorso dentro il progetto: rifiutato, nessun file', async () => {
    await writeFile(envPath, `CHATGPT_CREDENTIALS_FILE=${join(PROJECT_ROOT, 'chatgpt-credentials.json')}\n`);
    const { run, service } = setup(goodCallback, (_f, a) => tokenResponse(a));
    expect(await run()).toMatchObject({ outcome: 'PATH_REFUSED' });
    expect(service.authorize).toHaveLength(0);
  });
});

describe('ritorni sbagliati', () => {
  it('state diverso: rifiutato, nessuno scambio', async () => {
    const { run, service } = setup({ callback: () => ({ code: 'c', state: 'altro', client_id: ISSUED }) }, (_f, a) => tokenResponse(a));
    expect(await run()).toMatchObject({ outcome: 'STATE_MISMATCH' });
    expect(service.tokenForms).toHaveLength(0);
  });

  it('access_denied: ci si ferma', async () => {
    const { run, service } = setup({ callback: (a) => ({ error: 'access_denied', state: a.searchParams.get('state') ?? '' }) }, (_f, a) => tokenResponse(a));
    expect(await run()).toMatchObject({ outcome: 'CONSENT_DENIED' });
    expect(service.tokenForms).toHaveLength(0);
  });

  it('client rilasciato mancante: registrazione incompleta, il file resta senza client', async () => {
    const { run } = setup({ callback: (a) => ({ code: 'c', state: a.searchParams.get('state') ?? '' }) }, (_f, a) => tokenResponse(a));
    expect(await run()).toMatchObject({ outcome: 'REGISTRATION_INCOMPLETE' });
    expect((await saved()).client_id).toBeNull();
  });

  it('nessun ritorno entro il tempo: nulla cambia', async () => {
    const { run } = setup({ callback: () => ({}) }, (_f, a) => tokenResponse(a), {
      timeoutMs: 50,
      openUrl: async () => true,
    });
    expect(await run()).toMatchObject({ outcome: 'TIMEOUT' });
  });

  it('nonce diverso nel token d’identità: non salva i token, ma conserva il client rilasciato', async () => {
    const { run } = setup(goodCallback, async () =>
      new Response(
        JSON.stringify({
          access_token: SECRET_ACCESS,
          refresh_token: SECRET_REFRESH,
          id_token: await keys.sign({ sub: SUBJECT, email: EMAIL, nonce: 'non-questo' }),
          token_type: 'Bearer',
          expires_in: 3600,
          scope: 'chatgpt.tokens.use.direct openid',
        }),
        { status: 200 },
      ),
    );
    expect(await run()).toMatchObject({ outcome: 'ID_TOKEN_INVALID' });
    const record = await saved();
    expect(record).toMatchObject({ client_id: ISSUED, access_token: null, refresh_token: null, reauthorization_required: true });
    expect(await readFile(credentialsPath, 'utf8')).not.toContain('segreto');
  });

  it('token d’identità per un altro client (aud): rifiutato', async () => {
    const { run } = setup(goodCallback, async (_f, a) =>
      tokenResponse(a, { id_token: await keys.sign({ sub: SUBJECT, nonce: a.searchParams.get('nonce') }, 'oaiapp_altro') }),
    );
    expect(await run()).toMatchObject({ outcome: 'ID_TOKEN_INVALID' });
  });

  it('scambio rifiutato: solo il codice OAuth nel messaggio', async () => {
    const { run, printed } = setup(goodCallback, () =>
      new Response(JSON.stringify({ error: 'invalid_grant', error_description: SECRET_CODE }), { status: 400 }),
    );
    expect(await run()).toMatchObject({ outcome: 'TOKEN_REJECTED' });
    expect(printed.join('\n')).toContain('invalid_grant');
    expect(printed.join('\n')).not.toContain(SECRET_CODE);
  });

  it('senza il permesso del piano: accesso tenuto, token non salvati, causa in parole', async () => {
    const { run, printed } = setup(goodCallback, (_f, a) => tokenResponse(a, { scope: 'openid profile email offline_access' }));
    expect(await run()).toMatchObject({ outcome: 'PLAN_NOT_GRANTED', email: EMAIL });
    expect(await saved()).toMatchObject({ client_id: ISSUED, access_token: null, reauthorization_required: true, scopes: ['email', 'offline_access', 'openid', 'profile'] });
    expect(printed.join('\n')).toContain('chatgpt.tokens.use.direct');
  });

  it('file esistente leggibile da altri: non lo sovrascrive', async () => {
    const first = setup(goodCallback, (_f, a) => tokenResponse(a));
    await first.run();
    await chmod(credentialsPath, 0o644);
    const second = setup(goodCallback, (_f, a) => tokenResponse(a), { reauthorize: true });
    expect(await second.run()).toMatchObject({ outcome: 'FILE_INVALID' });
    expect(second.service.authorize).toHaveLength(0);
  });
});

describe('riautorizzazione (--riautorizza)', () => {
  const register = async () => {
    const first = setup(goodCallback, (_f, a) => tokenResponse(a));
    await first.run();
    return first.service.authorize[0]?.searchParams.get('ext_agent_host_id');
  };

  it('usa il client rilasciato e lo stesso host, senza agent_name_hint; il ritorno può non avere il client', async () => {
    const hostId = await register();
    const again = setup({ callback: (a) => ({ code: 'c2', state: a.searchParams.get('state') ?? '' }) }, (_f, a) =>
      tokenResponse(a, { access_token: 'accesso-nuovo', refresh_token: 'rinnovo-nuovo' }),
      { reauthorize: true },
    );
    expect(await again.run()).toMatchObject({ outcome: 'CONFIGURED' });
    const authorize = again.service.authorize[0] as URL;
    expect(authorize.searchParams.get('client_id')).toBe(ISSUED);
    expect(authorize.searchParams.has('agent_name_hint')).toBe(false);
    expect(authorize.searchParams.has('id_token_hint')).toBe(false);
    expect(authorize.searchParams.get('login_hint')).toBe(EMAIL);
    expect(authorize.searchParams.get('ext_agent_host_id')).toBe(hostId);
    expect(again.service.tokenForms[0]?.get('client_id')).toBe(ISSUED);
    expect(await saved()).toMatchObject({ refresh_token: 'rinnovo-nuovo', ext_agent_host_id: hostId, reauthorization_required: false });
  });

  it('un client diverso nel ritorno: rifiutato, credenziali invariate', async () => {
    await register();
    const before = await readFile(credentialsPath, 'utf8');
    const again = setup({ callback: (a) => ({ code: 'c2', state: a.searchParams.get('state') ?? '', client_id: 'oaiapp_altro' }) }, (_f, a) => tokenResponse(a), {
      reauthorize: true,
    });
    expect(await again.run()).toMatchObject({ outcome: 'CLIENT_MISMATCH' });
    expect(again.service.tokenForms).toHaveLength(0);
    expect(await readFile(credentialsPath, 'utf8')).toBe(before);
  });

  it('un altro account (sub diverso): le credenziali non si sostituiscono', async () => {
    await register();
    const before = await readFile(credentialsPath, 'utf8');
    const again = setup(
      { callback: (a) => ({ code: 'c2', state: a.searchParams.get('state') ?? '' }) },
      async (_f, a) => tokenResponse(a, { id_token: await keys.sign({ sub: 'altro-utente', email: 'altro@example.test', nonce: a.searchParams.get('nonce') }) }),
      { reauthorize: true },
    );
    expect(await again.run()).toMatchObject({ outcome: 'ACCOUNT_MISMATCH' });
    expect(await readFile(credentialsPath, 'utf8')).toBe(before);
  });

  it('--riautorizza senza registrazione: spiegato, nulla aperto', async () => {
    const { run, service } = setup(goodCallback, (_f, a) => tokenResponse(a), { reauthorize: true });
    expect(await run()).toMatchObject({ outcome: 'NOT_REGISTERED' });
    expect(service.authorize).toHaveLength(0);
  });

  it('dopo un rinnovo terminale (file da riautorizzare) il nuovo accesso riporta la strada utilizzabile', async () => {
    await register();
    const record = await saved();
    await writeCredentialsFile(credentialsPath, {
      ...record,
      access_token: null,
      refresh_token: null,
      id_token: null,
      token_type: null,
      expires_at: null,
      reauthorization_required: true,
    });
    const plain = setup(goodCallback, (_f, a) => tokenResponse(a));
    expect(await plain.run()).toMatchObject({ outcome: 'ALREADY_REGISTERED' });
    const again = setup({ callback: (a) => ({ code: 'c3', state: a.searchParams.get('state') ?? '' }) }, (_f, a) => tokenResponse(a), { reauthorize: true });
    expect(await again.run()).toMatchObject({ outcome: 'CONFIGURED' });
    expect((await saved()).reauthorization_required).toBe(false);
  });
});
