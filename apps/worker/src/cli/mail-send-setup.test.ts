import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GMAIL_SEND_SCOPE } from '@iconweave/integrations';
import { fakeIdToken } from '@iconweave/integrations/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAIL_SEND_SETUP_SCOPE, runMailSendSetup } from './mail-send-setup.js';
import { pkceChallenge } from './mail-setup.js';

// `pnpm mail:send-setup` senza rete: Google finto (fetch iniettato) e browser simulato che chiama il server di loopback
// su 127.0.0.1. Nessun consenso reale, nessun servizio vero.

const CLIENT_ID = 'client-FINTO-invio.apps.googleusercontent.com';
const CLIENT_SECRET = 'GOCSPX-FINTO-invio-NON-DEVE-USCIRE';
const READ_TOKEN = '1//FINTO-lettura-esistente';
const SEND_TOKEN = '1//FINTO-invio-nuovo-NON-DEVE-USCIRE';
const ACCESS = 'ya29.FINTO-accesso-invio-NON-DEVE-USCIRE';
const GRANTED = `openid https://www.googleapis.com/auth/userinfo.email ${GMAIL_SEND_SCOPE}`;

let dir: string;
let envPath: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'iw-mail-send-setup-'));
  envPath = join(dir, '.env');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

interface Google {
  scope?: string;
  refreshToken?: string | null;
  identity?: string | null;
  tokenStatus?: number;
  browser?: (url: URL) => URLSearchParams | null;
}

function google(options: Google = {}) {
  const exchanges: URLSearchParams[] = [];
  const requests: string[] = [];
  let consent: URL | null = null;
  const fetch = async (input: string, init: RequestInit): Promise<Response> => {
    requests.push(input);
    if (input !== 'https://oauth2.googleapis.com/token') throw new Error(`Richiesta inattesa: ${input}`);
    exchanges.push(new URLSearchParams(String(init.body)));
    if (options.tokenStatus) return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: options.tokenStatus });
    return Response.json({
      access_token: ACCESS,
      expires_in: 3599,
      scope: options.scope ?? GRANTED,
      token_type: 'Bearer',
      ...(options.identity === null ? {} : { id_token: fakeIdToken(options.identity ?? 'Amministrazione@Ideaware.example') }),
      ...(options.refreshToken === null ? {} : { refresh_token: options.refreshToken ?? SEND_TOKEN }),
    });
  };
  const openUrl = async (url: string) => {
    consent = new URL(url);
    const params = (options.browser ?? ((u) => new URLSearchParams({ code: '4/FINTO-codice', state: u.searchParams.get('state') ?? '' })))(consent);
    if (params) {
      const redirect = consent.searchParams.get('redirect_uri') ?? '';
      void globalThis.fetch(`${redirect}/?${params.toString()}`).then((r) => r.text());
    }
    return true;
  };
  return { fetch, openUrl, exchanges, requests, consent: () => consent };
}

async function run(env: string, g: ReturnType<typeof google>, timeoutMs = 2000) {
  await writeFile(envPath, env, { mode: 0o644 });
  const printed: string[] = [];
  const result = await runMailSendSetup({ envPath, print: (l) => printed.push(l), openUrl: g.openUrl, fetch: g.fetch, timeoutMs });
  return { result, printed: printed.join('\n'), env: await readFile(envPath, 'utf8') };
}

const BASE =
  `PORT=3000\nGMAIL_CLIENT_ID=${CLIENT_ID}\nGMAIL_CLIENT_SECRET=${CLIENT_SECRET}\nGMAIL_REFRESH_TOKEN=${READ_TOKEN}\n` +
  'GMAIL_MAILBOX=amministrazione@ideaware.example\nGMAIL_SEND_REFRESH_TOKEN=\n';

describe('pnpm mail:send-setup', () => {
  it('consenso riuscito: solo GMAIL_SEND_REFRESH_TOKEN scritto (600), lettura intatta, nulla di segreto stampato', async () => {
    const g = google();
    const { result, printed, env } = await run(BASE, g);
    expect(result).toEqual({ outcome: 'CONFIGURED', mailbox: 'amministrazione@ideaware.example' });
    expect(env).toBe(BASE.replace('GMAIL_SEND_REFRESH_TOKEN=', `GMAIL_SEND_REFRESH_TOKEN=${SEND_TOKEN}`));
    expect((await stat(envPath)).mode & 0o777).toBe(0o600);
    for (const secret of [SEND_TOKEN, ACCESS, CLIENT_SECRET, READ_TOKEN]) expect(printed).not.toContain(secret);
    const consent = g.consent();
    expect(consent?.searchParams.get('scope')).toBe(MAIL_SEND_SETUP_SCOPE);
    expect(consent?.searchParams.get('scope')).not.toContain('readonly');
    expect(consent?.searchParams.get('login_hint')).toBe('amministrazione@ideaware.example');
    expect(consent?.searchParams.get('code_challenge_method')).toBe('S256');
    expect(consent?.searchParams.get('prompt')).toBe('consent');
    expect(consent?.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const [exchange] = g.exchanges;
    expect(pkceChallenge(exchange?.get('code_verifier') ?? '')).toBe(consent?.searchParams.get('code_challenge'));
    // nessuna lettura della casella: l'identità viene dall'id_token
    expect(g.requests).toEqual(['https://oauth2.googleapis.com/token']);
  });

  it('senza la variabile in coda al file la aggiunge', async () => {
    const env = BASE.replace('GMAIL_SEND_REFRESH_TOKEN=\n', '');
    const { result, env: after } = await run(env, google());
    expect(result.outcome).toBe('CONFIGURED');
    expect(after).toContain(`GMAIL_SEND_REFRESH_TOKEN=${SEND_TOKEN}\n`);
    expect(after).toContain(`GMAIL_REFRESH_TOKEN=${READ_TOKEN}\n`);
  });

  it('un’altra casella, nessuna identità, permessi diversi o più larghi, niente token, codice rifiutato: nulla scritto', async () => {
    for (const [options, outcome] of [
      [{ identity: 'personale@ideaware.example' }, 'MAILBOX_MISMATCH'],
      [{ identity: null }, 'IDENTITY_MISSING'],
      [{ scope: 'openid https://www.googleapis.com/auth/userinfo.email' }, 'SCOPE_INVALID'],
      [{ scope: `${GRANTED} https://www.googleapis.com/auth/gmail.readonly` }, 'SCOPE_INVALID'],
      [{ scope: `${GRANTED} https://mail.google.com/` }, 'SCOPE_INVALID'],
      [{ refreshToken: null }, 'NO_REFRESH_TOKEN'],
      [{ tokenStatus: 400 }, 'TOKEN_REJECTED'],
    ] as const) {
      const { result, printed, env } = await run(BASE, google(options));
      expect(result.outcome, outcome).toBe(outcome);
      expect(env).toBe(BASE);
      for (const secret of [SEND_TOKEN, ACCESS, CLIENT_SECRET]) expect(printed).not.toContain(secret);
    }
  });

  it('permessi non attesi: il messaggio dice quali sono arrivati, quali mancano o sono di troppo e la causa probabile', async () => {
    // Prima prova sul vero (16/11/2026): la casella del permesso d'invio non era spuntata ⇒ solo l'identità.
    const unchecked = await run(BASE, google({ scope: 'openid https://www.googleapis.com/auth/userinfo.email' }));
    expect(unchecked.result.outcome).toBe('SCOPE_INVALID');
    expect(unchecked.printed).toContain('Permessi ricevuti da Google: openid, https://www.googleapis.com/auth/userinfo.email.');
    expect(unchecked.printed).toContain(`Mancano: ${GMAIL_SEND_SCOPE}.`);
    expect(unchecked.printed).toContain('casella del permesso di invio di email non era spuntata');
    expect(unchecked.printed).not.toContain('Di troppo');
    const wide = await run(BASE, google({ scope: `${GRANTED} https://www.googleapis.com/auth/gmail.readonly` }));
    expect(wide.printed).toContain('Di troppo: https://www.googleapis.com/auth/gmail.readonly.');
    expect(wide.printed).not.toContain('Mancano');
    // un nome di permesso con caratteri inattesi non si stampa
    const odd = await run(BASE, google({ scope: `${GRANTED} <script>` }));
    expect(odd.printed).toContain('Di troppo: [nome non leggibile].');
    for (const r of [unchecked, wide, odd]) {
      expect(r.env).toBe(BASE);
      for (const secret of [SEND_TOKEN, ACCESS, CLIENT_SECRET, '4/FINTO-codice']) expect(r.printed).not.toContain(secret);
    }
  });

  it('senza GMAIL_MAILBOX o senza client: non parte nulla', async () => {
    const g = google();
    expect((await run(BASE.replace('GMAIL_MAILBOX=amministrazione@ideaware.example', 'GMAIL_MAILBOX='), g)).result.outcome).toBe('MAILBOX_MISSING');
    expect((await run('PORT=3000\n', g)).result.outcome).toBe('CLIENT_MISSING');
    expect(g.consent()).toBeNull();
  });

  it('consenso negato, state diverso, nessun ritorno: nulla scritto', async () => {
    const denied = await run(BASE, google({ browser: (u) => new URLSearchParams({ error: 'access_denied', state: u.searchParams.get('state') ?? '' }) }));
    expect(denied.result.outcome).toBe('CONSENT_DENIED');
    const forged = await run(BASE, google({ browser: () => new URLSearchParams({ code: 'x', state: 'falso' }) }));
    expect(forged.result.outcome).toBe('STATE_MISMATCH');
    const silent = await run(BASE, google({ browser: () => null }), 100);
    expect(silent.result.outcome).toBe('TIMEOUT');
    for (const r of [denied, forged, silent]) expect(r.env).toBe(BASE);
  });
});
