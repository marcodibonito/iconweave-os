import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GMAIL_READONLY_SCOPE } from '@iconweave/integrations';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { consentUrl, type MailSetupOptions, pkceChallenge, pkceVerifier, runMailSetup } from './mail-setup.js';

// `pnpm mail:setup` senza rete: Google finto (fetch iniettato) e browser simulato, che chiama il server di loopback
// su 127.0.0.1 come farebbe il reindirizzamento dopo il consenso. Nessun consenso reale, nessun servizio vero.

const CLIENT_ID = 'client-FINTO-setup.apps.googleusercontent.com';
const CLIENT_SECRET = 'GOCSPX-FINTO-setup-NON-DEVE-USCIRE';
const REFRESH = '1//FINTO-nuovo-aggiornamento-NON-DEVE-USCIRE';
const ACCESS = 'ya29.FINTO-accesso-setup-NON-DEVE-USCIRE';

let dir: string;
let envPath: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'iw-mail-setup-'));
  envPath = join(dir, '.env');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

interface Google {
  scope?: string;
  refreshToken?: string | null;
  profile?: string;
  tokenStatus?: number;
  /** Cosa fa il «browser» con l'indirizzo del consenso. */
  browser?: (url: URL) => URLSearchParams | null;
}

function google(options: Google = {}) {
  const exchanges: URLSearchParams[] = [];
  let consent: URL | null = null;
  const fetch = async (input: string, init: RequestInit): Promise<Response> => {
    if (input === 'https://oauth2.googleapis.com/token') {
      const form = new URLSearchParams(String(init.body));
      exchanges.push(form);
      if (options.tokenStatus) return new Response(JSON.stringify({ error: 'invalid_grant', error_description: REFRESH }), { status: options.tokenStatus });
      return Response.json({
        access_token: ACCESS,
        expires_in: 3599,
        scope: options.scope ?? GMAIL_READONLY_SCOPE,
        token_type: 'Bearer',
        ...(options.refreshToken === null ? {} : { refresh_token: options.refreshToken ?? REFRESH }),
      });
    }
    if (input === 'https://gmail.googleapis.com/gmail/v1/users/me/profile') {
      const auth = new Headers(init.headers).get('authorization');
      if (auth !== `Bearer ${ACCESS}`) return new Response('{}', { status: 401 });
      return Response.json({ emailAddress: options.profile ?? 'Amministrazione@Ideaware.example' });
    }
    throw new Error(`Richiesta inattesa: ${input}`);
  };
  const openUrl = async (url: string) => {
    consent = new URL(url);
    const params = (options.browser ?? ((u) => new URLSearchParams({ code: '4/FINTO-codice', state: u.searchParams.get('state') ?? '' })))(consent);
    if (params) {
      const redirect = consent.searchParams.get('redirect_uri') ?? '';
      // il browser segue il reindirizzamento; la risposta è la pagina «torna al terminale»
      void globalThis.fetch(`${redirect}/?${params.toString()}`).then((r) => r.text());
    }
    return true;
  };
  return { fetch, openUrl, exchanges, consent: () => consent };
}

async function run(env: string, g: ReturnType<typeof google>, extra: Partial<MailSetupOptions> = {}) {
  await writeFile(envPath, env, { mode: 0o644 });
  const printed: string[] = [];
  const result = await runMailSetup({ envPath, print: (l) => printed.push(l), openUrl: g.openUrl, fetch: g.fetch, timeoutMs: 2000, ...extra });
  return { result, printed: printed.join('\n'), env: await readFile(envPath, 'utf8') };
}

const BASE = `PORT=3000\nGMAIL_CLIENT_ID=${CLIENT_ID}\nGMAIL_CLIENT_SECRET=${CLIENT_SECRET}\nGMAIL_REFRESH_TOKEN=\nGMAIL_MAILBOX=\n`;

describe('pnpm mail:setup', () => {
  it('PKCE S256 e indirizzo del consenso: solo gmail.readonly, loopback 127.0.0.1, state, prompt=consent', () => {
    const verifier = pkceVerifier();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // esempio della RFC 7636, appendice B
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    const url = new URL(consentUrl({ clientId: 'c', redirectUri: 'http://127.0.0.1:5555', challenge: 'x', state: 's', loginHint: 'a@b.it' }));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'c',
      redirect_uri: 'http://127.0.0.1:5555',
      response_type: 'code',
      scope: GMAIL_READONLY_SCOPE,
      code_challenge: 'x',
      code_challenge_method: 'S256',
      state: 's',
      prompt: 'consent',
      access_type: 'offline',
      login_hint: 'a@b.it',
    });
  });

  it('consenso riuscito: scrive token e casella nel .env (600) senza mostrarli', async () => {
    const g = google();
    const { result, printed, env } = await run(BASE, g);
    expect(result).toEqual({ outcome: 'CONFIGURED', mailbox: 'amministrazione@ideaware.example' });
    expect(env).toContain(`GMAIL_REFRESH_TOKEN=${REFRESH}\n`);
    expect(env).toContain('GMAIL_MAILBOX=amministrazione@ideaware.example\n');
    expect(env).toContain('PORT=3000\n');
    expect((await stat(envPath)).mode & 0o777).toBe(0o600);
    expect(printed).toContain('amministrazione@ideaware.example');
    for (const secret of [REFRESH, ACCESS, CLIENT_SECRET, CLIENT_ID]) expect(printed).not.toContain(secret);
    // Scambio del codice con il verificatore che corrisponde alla sfida inviata
    const [exchange] = g.exchanges;
    expect(exchange?.get('grant_type')).toBe('authorization_code');
    expect(exchange?.get('code')).toBe('4/FINTO-codice');
    expect(pkceChallenge(exchange?.get('code_verifier') ?? '')).toBe(g.consent()?.searchParams.get('code_challenge'));
    expect(exchange?.get('redirect_uri')).toBe(g.consent()?.searchParams.get('redirect_uri'));
    expect(g.consent()?.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(g.consent()?.searchParams.has('login_hint')).toBe(false);
  });

  it('casella già indicata: suggerita a Google; consenso per un’altra ⇒ nulla scritto', async () => {
    const env = BASE.replace('GMAIL_MAILBOX=', 'GMAIL_MAILBOX=amministrazione@ideaware.example');
    const ok = await run(env, google({ profile: 'amministrazione@ideaware.example' }));
    expect(ok.result.outcome).toBe('CONFIGURED');

    const g = google({ profile: 'personale@ideaware.example' });
    const other = await run(env, g);
    expect(g.consent()?.searchParams.get('login_hint')).toBe('amministrazione@ideaware.example');
    expect(other.result).toEqual({ outcome: 'MAILBOX_MISMATCH', mailbox: 'personale@ideaware.example' });
    expect(other.env).toBe(env);
  });

  it('permessi più larghi, niente token di aggiornamento, codice rifiutato: nulla scritto, nessun segreto stampato', async () => {
    for (const [options, outcome] of [
      [{ scope: `${GMAIL_READONLY_SCOPE} https://mail.google.com/` }, 'SCOPE_INVALID'],
      [{ scope: 'https://www.googleapis.com/auth/gmail.modify' }, 'SCOPE_INVALID'],
      [{ refreshToken: null }, 'NO_REFRESH_TOKEN'],
      [{ tokenStatus: 400 }, 'TOKEN_REJECTED'],
    ] as const) {
      const { result, printed, env } = await run(BASE, google(options));
      expect(result.outcome).toBe(outcome);
      expect(env).toBe(BASE);
      for (const secret of [REFRESH, ACCESS, CLIENT_SECRET]) expect(printed).not.toContain(secret);
    }
  });

  it('permessi non attesi: dice quali sono arrivati, quali mancano o sono di troppo, senza segreti', async () => {
    const { result, printed, env } = await run(BASE, google({ scope: 'https://www.googleapis.com/auth/gmail.modify' }));
    expect(result.outcome).toBe('SCOPE_INVALID');
    expect(printed).toContain('Permessi ricevuti da Google: https://www.googleapis.com/auth/gmail.modify.');
    expect(printed).toContain(`Mancano: ${GMAIL_READONLY_SCOPE}.`);
    expect(printed).toContain('Di troppo: https://www.googleapis.com/auth/gmail.modify.');
    expect(printed).toContain('permesso di lettura della posta non era spuntata');
    expect(env).toBe(BASE);
    for (const secret of [REFRESH, ACCESS, CLIENT_SECRET]) expect(printed).not.toContain(secret);
  });

  it('consenso negato, state diverso, nessun ritorno: nulla scritto', async () => {
    const denied = await run(BASE, google({ browser: (u) => new URLSearchParams({ error: 'access_denied', state: u.searchParams.get('state') ?? '' }) }));
    expect(denied.result.outcome).toBe('CONSENT_DENIED');
    const forged = await run(BASE, google({ browser: () => new URLSearchParams({ code: 'x', state: 'falso' }) }));
    expect(forged.result.outcome).toBe('STATE_MISMATCH');
    const g = google({ browser: () => null });
    const silent = await run(BASE, g, { timeoutMs: 100 });
    expect(silent.result.outcome).toBe('TIMEOUT');
    expect(g.exchanges).toHaveLength(0);
    for (const r of [denied, forged, silent]) expect(r.env).toBe(BASE);
  });

  it('senza GMAIL_CLIENT_ID o GMAIL_CLIENT_SECRET: non parte nulla', async () => {
    const g = google();
    const { result } = await run('PORT=3000\n', g);
    expect(result.outcome).toBe('CLIENT_MISSING');
    expect(g.consent()).toBeNull();
  });
});
