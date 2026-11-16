import { randomBytes } from 'node:crypto';
import { chmod, writeFile } from 'node:fs/promises';
import { CALENDAR_APP_CREATED_SCOPE, GOOGLE_CALENDAR_API_BASE_URL, GOOGLE_TOKEN_URL } from '@iconweave/integrations';
import {
  type Callback,
  consentUrl,
  errorCode,
  getValue,
  listenOnce,
  MAIL_SETUP_TIMEOUT_MS,
  pkceChallenge,
  pkceVerifier,
  readEnv,
  scopeReport,
  setValue,
} from './mail-setup.js';

// `pnpm calendar:setup`: consenso OAuth del proprietario per il calendario delle scadenze, da eseguire solo nel
// proprio terminale. Stesso flusso di `pnpm mail:setup` (app installata: loopback su 127.0.0.1 con porta scelta dal
// sistema, PKCE S256, `state`, `prompt=consent`), ma con il solo permesso `calendar.app.created`: l'app vede e
// modifica soltanto i calendari che crea lei, mai gli appuntamenti personali. Legge GCAL_CLIENT_ID e
// GCAL_CLIENT_SECRET dal .env; se GCAL_CALENDAR_ID manca crea il calendario dedicato («Scadenze · Iconweave OS»,
// fuso Europe/Rome), altrimenti verifica di poterlo leggere. Scrive GCAL_REFRESH_TOKEN (distinto da quello della
// posta) e GCAL_CALENDAR_ID nel .env (permessi 600) senza mostrarli.

export const CALENDAR_SUMMARY = 'Scadenze · Iconweave OS';
export const CALENDAR_DESCRIPTION =
  'Calendario scritto da Iconweave OS: un evento per ogni scadenza aperta. Lo scadenzario fa fede: le modifiche ' +
  'fatte qui si ripristinano alla sincronizzazione successiva.';
export const CALENDAR_TIME_ZONE = 'Europe/Rome';

export interface CalendarSetupOptions {
  envPath: string;
  print: (line: string) => void;
  openUrl: (url: string) => Promise<boolean>;
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  authUrl?: string;
  tokenUrl?: string;
  apiBaseUrl?: string;
  timeoutMs?: number;
}

export type CalendarSetupOutcome =
  | 'CONFIGURED'
  | 'CLIENT_MISSING'
  | 'CONSENT_DENIED'
  | 'STATE_MISMATCH'
  | 'TIMEOUT'
  | 'TOKEN_REJECTED'
  | 'SCOPE_INVALID'
  | 'NO_REFRESH_TOKEN'
  | 'CALENDAR_NOT_ACCESSIBLE'
  | 'CALENDAR_CREATE_FAILED';

export interface CalendarSetupResult {
  outcome: CalendarSetupOutcome;
  /** Vero se il calendario è stato creato ora (falso se esisteva già o se non si è arrivati fin lì). */
  created: boolean;
}

export async function runCalendarSetup(options: CalendarSetupOptions): Promise<CalendarSetupResult> {
  const print = options.print;
  const fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
  const apiBase = (options.apiBaseUrl ?? GOOGLE_CALENDAR_API_BASE_URL).replace(/\/+$/, '');
  const source = await readEnv(options.envPath);
  const lines = source.split('\n');
  const clientId = getValue(lines, 'GCAL_CLIENT_ID');
  const clientSecret = getValue(lines, 'GCAL_CLIENT_SECRET');
  const existingCalendar = getValue(lines, 'GCAL_CALENDAR_ID') || null;
  if (!clientId || !clientSecret) {
    print(`Mancano GCAL_CLIENT_ID o GCAL_CLIENT_SECRET in ${options.envPath}: crea le credenziali OAuth (vedi .env.example) e riprova.`);
    return { outcome: 'CLIENT_MISSING', created: false };
  }

  const verifier = pkceVerifier();
  const state = randomBytes(16).toString('base64url');
  const loopback = await listenOnce(options.timeoutMs ?? MAIL_SETUP_TIMEOUT_MS);
  let callback: Callback | null;
  try {
    const url = consentUrl({
      ...(options.authUrl ? { authUrl: options.authUrl } : {}),
      clientId,
      redirectUri: loopback.redirectUri,
      challenge: pkceChallenge(verifier),
      state,
      loginHint: null,
      scope: CALENDAR_APP_CREATED_SCOPE,
    });
    print('Si apre il browser sulla pagina di consenso di Google: accedi con l\'account del calendario e concedi solo');
    print('«i calendari secondari creati da questa app» (calendar.app.created): nessun accesso agli appuntamenti personali.');
    if (!(await options.openUrl(url))) {
      print('Browser non aperto: apri a mano questo indirizzo.');
      print(`  ${url}`);
    }
    callback = await loopback.result;
  } finally {
    loopback.close();
  }

  if (!callback) {
    print('Nessun ritorno dal browser entro il tempo massimo: nulla è cambiato. Riprova.');
    return { outcome: 'TIMEOUT', created: false };
  }
  if (callback.state !== state) {
    print('Ritorno dal browser non valido (state diverso): nulla è cambiato. Riprova.');
    return { outcome: 'STATE_MISMATCH', created: false };
  }
  if ('error' in callback) {
    print(`Consenso non concesso (${/^[a-z_]{1,40}$/.test(callback.error) ? callback.error : 'errore'}): nulla è cambiato.`);
    return { outcome: 'CONSENT_DENIED', created: false };
  }

  const tokenResponse = await fetchFn(options.tokenUrl ?? GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code: callback.code,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: loopback.redirectUri,
    }).toString(),
  });
  if (!tokenResponse.ok) {
    print(`Google ha rifiutato lo scambio del codice (${await errorCode(tokenResponse)}): nulla è cambiato.`);
    return { outcome: 'TOKEN_REJECTED', created: false };
  }
  const tokens = (await tokenResponse.json()) as { access_token?: unknown; refresh_token?: unknown; scope?: unknown };
  const scopes = typeof tokens.scope === 'string' ? tokens.scope.split(/\s+/).filter(Boolean) : [];
  if (scopes.length !== 1 || scopes[0] !== CALENDAR_APP_CREATED_SCOPE) {
    print('Il consenso non è limitato ai calendari creati dall\'app (serve solo calendar.app.created): non salvo nulla. Riprova.');
    for (const line of scopeReport({
      received: scopes,
      required: [CALENDAR_APP_CREATED_SCOPE],
      allowed: [CALENDAR_APP_CREATED_SCOPE],
      missingHint: 'nella pagina di consenso di Google la casella del permesso sui calendari creati dall’app non era spuntata: riprova e spuntala.',
    })) {
      print(line);
    }
    return { outcome: 'SCOPE_INVALID', created: false };
  }
  if (typeof tokens.refresh_token !== 'string' || tokens.refresh_token === '' || typeof tokens.access_token !== 'string') {
    print('Google non ha rilasciato il token di aggiornamento: nulla è cambiato. Riprova.');
    return { outcome: 'NO_REFRESH_TOKEN', created: false };
  }
  const authorization = `Bearer ${tokens.access_token}`;

  let calendarId: string;
  let created = false;
  if (existingCalendar) {
    // Il calendario indicato deve essere raggiungibile con questo permesso (cioè creato da questa app).
    const check = await fetchFn(`${apiBase}/calendars/${encodeURIComponent(existingCalendar)}`, {
      method: 'GET',
      headers: { authorization, accept: 'application/json' },
    });
    if (!check.ok) {
      print(`Il calendario di GCAL_CALENDAR_ID non è raggiungibile con questo consenso (HTTP ${check.status}): non salvo nulla.`);
      print('Se è stato cancellato o non è stato creato da questa app, togli GCAL_CALENDAR_ID dal .env e ripeti: ne creo uno nuovo.');
      return { outcome: 'CALENDAR_NOT_ACCESSIBLE', created: false };
    }
    calendarId = existingCalendar;
  } else {
    const response = await fetchFn(`${apiBase}/calendars`, {
      method: 'POST',
      headers: { authorization, accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ summary: CALENDAR_SUMMARY, description: CALENDAR_DESCRIPTION, timeZone: CALENDAR_TIME_ZONE }),
    });
    const body = response.ok ? ((await response.json().catch(() => null)) as { id?: unknown } | null) : null;
    if (!body || typeof body.id !== 'string' || body.id === '' || body.id.length > 1024 || /[\s/?#]/.test(body.id)) {
      print(`Creazione del calendario non riuscita (HTTP ${response.status}): nulla è cambiato.`);
      return { outcome: 'CALENDAR_CREATE_FAILED', created: false };
    }
    calendarId = body.id;
    created = true;
  }

  setValue(lines, 'GCAL_REFRESH_TOKEN', tokens.refresh_token);
  setValue(lines, 'GCAL_CALENDAR_ID', calendarId);
  await writeFile(options.envPath, lines.join('\n'), { mode: 0o600 });
  await chmod(options.envPath, 0o600);
  print(created ? `Calendario «${CALENDAR_SUMMARY}» creato.` : 'Calendario esistente verificato.');
  print(`GCAL_REFRESH_TOKEN e GCAL_CALENDAR_ID scritti in ${options.envPath} (permessi 600), non mostrati.`);
  print('Riavvia il worker perché legga i valori nuovi, poi concedi all\'agente cfo le operazioni del calendario dalla pagina');
  print('Impostazioni. Non copiare il token in chat, nel repository, nei log o nel vault.');
  return { outcome: 'CONFIGURED', created };
}
