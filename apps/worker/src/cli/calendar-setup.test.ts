import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CALENDAR_APP_CREATED_SCOPE } from '@iconweave/integrations';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CALENDAR_SUMMARY, CALENDAR_TIME_ZONE, type CalendarSetupOptions, runCalendarSetup } from './calendar-setup.js';

// `pnpm calendar:setup` senza rete: Google finto (fetch iniettato) e browser simulato, che chiama il server di loopback
// su 127.0.0.1 come farebbe il reindirizzamento dopo il consenso. Nessun consenso reale, nessun calendario creato davvero.

const CLIENT_ID = 'client-FINTO-calsetup.apps.googleusercontent.com';
const CLIENT_SECRET = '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RE';
const REFRESH = '1//FINTO-calendario-nuovo-NON-DEVE-USCIRE';
const ACCESS = 'ya29.FINTO-accesso-calsetup-NON-DEVE-USCIRE';
const NEW_CALENDAR = 'nuovo-FINTO-NON-MOSTRARE@group.calendar.google.com';
const OLD_CALENDAR = 'vecchio-FINTO@group.calendar.google.com';

let dir: string;
let envPath: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'iw-cal-setup-'));
  envPath = join(dir, '.env');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

interface Google {
  scope?: string;
  refreshToken?: string | null;
  tokenStatus?: number;
  createStatus?: number;
  /** Calendari raggiungibili con il consenso (quelli creati dall'app). */
  calendars?: string[];
  browser?: (url: URL) => URLSearchParams | null;
}

function google(options: Google = {}) {
  const exchanges: URLSearchParams[] = [];
  const created: unknown[] = [];
  const calendars = new Set(options.calendars ?? []);
  let consent: URL | null = null;
  const fetch = async (input: string, init: RequestInit): Promise<Response> => {
    if (input === 'https://oauth2.googleapis.com/token') {
      const form = new URLSearchParams(String(init.body));
      exchanges.push(form);
      if (options.tokenStatus) return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: options.tokenStatus });
      return Response.json({
        access_token: ACCESS,
        expires_in: 3599,
        scope: options.scope ?? CALENDAR_APP_CREATED_SCOPE,
        token_type: 'Bearer',
        ...(options.refreshToken === null ? {} : { refresh_token: options.refreshToken ?? REFRESH }),
      });
    }
    const auth = new Headers(init.headers).get('authorization');
    if (auth !== `Bearer ${ACCESS}`) return new Response('{}', { status: 401 });
    if (input === 'https://www.googleapis.com/calendar/v3/calendars' && init.method === 'POST') {
      created.push(JSON.parse(String(init.body)));
      if (options.createStatus) return new Response('{}', { status: options.createStatus });
      calendars.add(NEW_CALENDAR);
      return Response.json({ kind: 'calendar#calendar', id: NEW_CALENDAR, summary: CALENDAR_SUMMARY });
    }
    const match = /^https:\/\/www\.googleapis\.com\/calendar\/v3\/calendars\/([^/]+)$/.exec(input);
    if (match && init.method === 'GET') {
      const id = decodeURIComponent(match[1] ?? '');
      return calendars.has(id) ? Response.json({ id, summary: CALENDAR_SUMMARY }) : new Response('{}', { status: 404 });
    }
    throw new Error(`Richiesta inattesa: ${input}`);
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
  return { fetch, openUrl, exchanges, created, consent: () => consent };
}

async function run(env: string, g: ReturnType<typeof google>, extra: Partial<CalendarSetupOptions> = {}) {
  await writeFile(envPath, env, { mode: 0o644 });
  const printed: string[] = [];
  const result = await runCalendarSetup({ envPath, print: (l) => printed.push(l), openUrl: g.openUrl, fetch: g.fetch, timeoutMs: 2000, ...extra });
  return { result, printed: printed.join('\n'), env: await readFile(envPath, 'utf8') };
}

const BASE = `PORT=3000\nGMAIL_REFRESH_TOKEN=posta-distinta\nGCAL_CLIENT_ID=${CLIENT_ID}\nGCAL_CLIENT_SECRET=${CLIENT_SECRET}\nGCAL_REFRESH_TOKEN=\n`;

describe('pnpm calendar:setup', () => {
  it('consenso con il solo calendar.app.created; crea il calendario dedicato e scrive token e id nel .env (600) senza mostrarli', async () => {
    const g = google();
    const { result, printed, env } = await run(BASE, g);
    expect(result).toEqual({ outcome: 'CONFIGURED', created: true });
    const consent = g.consent();
    expect(consent?.searchParams.get('scope')).toBe(CALENDAR_APP_CREATED_SCOPE);
    expect(consent?.searchParams.get('code_challenge_method')).toBe('S256');
    expect(consent?.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(consent?.searchParams.get('prompt')).toBe('consent');
    expect(g.created).toEqual([{ summary: CALENDAR_SUMMARY, description: expect.any(String), timeZone: CALENDAR_TIME_ZONE }]);
    expect(env).toContain(`GCAL_REFRESH_TOKEN=${REFRESH}\n`);
    expect(env).toContain(`GCAL_CALENDAR_ID=${NEW_CALENDAR}\n`);
    expect(env).toContain('GMAIL_REFRESH_TOKEN=posta-distinta\n');
    expect((await stat(envPath)).mode & 0o777).toBe(0o600);
    for (const secret of [REFRESH, ACCESS, CLIENT_SECRET, NEW_CALENDAR]) expect(printed).not.toContain(secret);
  });

  it('calendario già indicato e raggiungibile: nessuno nuovo; non raggiungibile ⇒ nulla scritto', async () => {
    const env = `${BASE}GCAL_CALENDAR_ID=${OLD_CALENDAR}\n`;
    const ok = await run(env, google({ calendars: [OLD_CALENDAR] }));
    expect(ok.result).toEqual({ outcome: 'CONFIGURED', created: false });
    expect(ok.env).toContain(`GCAL_CALENDAR_ID=${OLD_CALENDAR}\n`);

    const g = google();
    const gone = await run(env, g);
    expect(gone.result.outcome).toBe('CALENDAR_NOT_ACCESSIBLE');
    expect(gone.env).toBe(env);
    expect(g.created).toHaveLength(0);
  });

  it('permessi più larghi, niente token di aggiornamento, codice rifiutato, creazione fallita: nulla scritto', async () => {
    for (const [options, outcome] of [
      [{ scope: `${CALENDAR_APP_CREATED_SCOPE} https://www.googleapis.com/auth/calendar` }, 'SCOPE_INVALID'],
      [{ scope: 'https://www.googleapis.com/auth/calendar.events' }, 'SCOPE_INVALID'],
      [{ refreshToken: null }, 'NO_REFRESH_TOKEN'],
      [{ tokenStatus: 400 }, 'TOKEN_REJECTED'],
      [{ createStatus: 403 }, 'CALENDAR_CREATE_FAILED'],
    ] as const) {
      const { result, printed, env } = await run(BASE, google(options));
      expect(result.outcome, outcome).toBe(outcome);
      expect(env).toBe(BASE);
      for (const secret of [REFRESH, ACCESS, CLIENT_SECRET]) expect(printed).not.toContain(secret);
    }
  });

  it('permessi non attesi: dice quali sono arrivati, quali mancano o sono di troppo, senza segreti', async () => {
    const { result, printed, env } = await run(BASE, google({ scope: 'https://www.googleapis.com/auth/calendar.events' }));
    expect(result.outcome).toBe('SCOPE_INVALID');
    expect(printed).toContain('Permessi ricevuti da Google: https://www.googleapis.com/auth/calendar.events.');
    expect(printed).toContain(`Mancano: ${CALENDAR_APP_CREATED_SCOPE}.`);
    expect(printed).toContain('Di troppo: https://www.googleapis.com/auth/calendar.events.');
    expect(printed).toContain('calendari creati dall’app non era spuntata');
    expect(env).toBe(BASE);
    for (const secret of [REFRESH, ACCESS, CLIENT_SECRET]) expect(printed).not.toContain(secret);
  });

  it('consenso negato, state diverso, nessun ritorno, client mancante: nulla scritto', async () => {
    const denied = await run(BASE, google({ browser: (u) => new URLSearchParams({ error: 'access_denied', state: u.searchParams.get('state') ?? '' }) }));
    expect(denied.result.outcome).toBe('CONSENT_DENIED');
    const forged = await run(BASE, google({ browser: () => new URLSearchParams({ code: 'x', state: 'falso' }) }));
    expect(forged.result.outcome).toBe('STATE_MISMATCH');
    const g = google({ browser: () => null });
    const silent = await run(BASE, g, { timeoutMs: 100 });
    expect(silent.result.outcome).toBe('TIMEOUT');
    expect(g.exchanges).toHaveLength(0);
    for (const r of [denied, forged, silent]) expect(r.env).toBe(BASE);
    const none = google();
    expect((await run('PORT=3000\n', none)).result.outcome).toBe('CLIENT_MISSING');
    expect(none.consent()).toBeNull();
  });
});
