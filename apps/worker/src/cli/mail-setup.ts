import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { GMAIL_API_BASE_URL, GMAIL_READONLY_SCOPE, GOOGLE_TOKEN_URL } from '@iconweave/integrations';

// `pnpm mail:setup`: consenso OAuth del proprietario per la lettura della posta, da eseguire solo nel proprio
// terminale. Flusso per app installate (documentazione Google «OAuth 2.0 for iOS & Desktop Apps»): reindirizzamento
// di loopback su 127.0.0.1 con porta scelta dal sistema, PKCE S256, `state`, solo `gmail.readonly`, `prompt=consent`
// (così Google rilascia sempre un token di aggiornamento nuovo). Legge GMAIL_CLIENT_ID e GMAIL_CLIENT_SECRET dal .env,
// scrive GMAIL_REFRESH_TOKEN nel .env (permessi 600) senza mostrarlo, e stampa solo la casella autorizzata e l'esito.
// Se GMAIL_MAILBOX è impostata e il consenso è per un'altra casella, non scrive nulla.

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
/** Attesa massima del ritorno dal browser. */
export const MAIL_SETUP_TIMEOUT_MS = 5 * 60_000;

export interface MailSetupOptions {
  envPath: string;
  print: (line: string) => void;
  /** Apre l'indirizzo del consenso nel browser; false se non ci riesce (allora si stampa l'indirizzo). */
  openUrl: (url: string) => Promise<boolean>;
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  authUrl?: string;
  tokenUrl?: string;
  apiBaseUrl?: string;
  timeoutMs?: number;
}

export type MailSetupOutcome =
  | 'CONFIGURED'
  | 'CLIENT_MISSING'
  | 'CONSENT_DENIED'
  | 'STATE_MISMATCH'
  | 'TIMEOUT'
  | 'TOKEN_REJECTED'
  | 'SCOPE_INVALID'
  | 'NO_REFRESH_TOKEN'
  | 'PROFILE_FAILED'
  | 'MAILBOX_MISMATCH';

export interface MailSetupResult {
  outcome: MailSetupOutcome;
  /** Casella autorizzata (solo l'indirizzo, mai i token). */
  mailbox: string | null;
}

// --- .env --------------------------------------------------------------------------------------------------------

export function getValue(lines: string[], key: string): string {
  const line = lines.find((l) => l.startsWith(`${key}=`));
  return line ? line.slice(key.length + 1).trim() : '';
}

export function setValue(lines: string[], key: string, value: string): void {
  const index = lines.findIndex((l) => l.startsWith(`${key}=`));
  if (index === -1) {
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    lines.push(`${key}=${value}`, '');
  } else {
    lines[index] = `${key}=${value}`;
  }
}

export async function readEnv(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}

// --- PKCE ---------------------------------------------------------------------------------------------------------

/** Verificatore PKCE: 43 caratteri non riservati (32 byte casuali in base64url). */
export const pkceVerifier = (): string => randomBytes(32).toString('base64url');
export const pkceChallenge = (verifier: string): string => createHash('sha256').update(verifier).digest('base64url');

export function consentUrl(input: {
  authUrl?: string;
  clientId: string;
  redirectUri: string;
  challenge: string;
  state: string;
  loginHint: string | null;
  /** Permesso richiesto: predefinito `gmail.readonly` (il calendario chiede `calendar.app.created`). */
  scope?: string;
}): string {
  const url = new URL(input.authUrl ?? GOOGLE_AUTH_URL);
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', input.scope ?? GMAIL_READONLY_SCOPE);
  url.searchParams.set('code_challenge', input.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', input.state);
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('access_type', 'offline');
  if (input.loginHint) url.searchParams.set('login_hint', input.loginHint);
  return url.toString();
}

// --- ritorno dal browser ------------------------------------------------------------------------------------------

export type Callback = { code: string; state: string } | { error: string; state: string | null };

const PAGE = (text: string) =>
  `<!doctype html><html lang="it"><meta charset="utf-8"><title>Iconweave OS</title><body style="font-family:sans-serif"><p>${text}</p></body></html>`;

/** Server di loopback su 127.0.0.1 (porta scelta dal sistema) che attende un solo ritorno. */
export async function listenOnce(timeoutMs: number): Promise<{ redirectUri: string; result: Promise<Callback | null>; close: () => void }> {
  let resolve: (value: Callback | null) => void = () => undefined;
  const result = new Promise<Callback | null>((r) => {
    resolve = r;
  });
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/') {
      response.writeHead(404).end();
      return;
    }
    const state = url.searchParams.get('state');
    const code = url.searchParams.get('code');
    const error = url.searchParams.get('error');
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(PAGE(code ? 'Consenso ricevuto: torna al terminale. Puoi chiudere questa finestra.' : 'Consenso non concesso: torna al terminale.'));
    if (code && state) resolve({ code, state });
    else resolve({ error: error ?? 'missing_code', state });
  });
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => ok());
  });
  const { port } = server.address() as AddressInfo;
  const timer = setTimeout(() => resolve(null), timeoutMs);
  return {
    redirectUri: `http://127.0.0.1:${port}`,
    result,
    close: () => {
      clearTimeout(timer);
      server.closeAllConnections();
      server.close();
    },
  };
}

// --- flusso -------------------------------------------------------------------------------------------------------

export const errorCode = async (response: Response): Promise<string> => {
  try {
    const body = (await response.json()) as { error?: unknown };
    // Solo il codice d'errore di OAuth (per esempio invalid_grant), mai il resto della risposta.
    return typeof body.error === 'string' && /^[a-z_]{1,40}$/.test(body.error) ? body.error : `HTTP ${response.status}`;
  } catch {
    return `HTTP ${response.status}`;
  }
};

const SCOPE_NAME = /^[A-Za-z0-9._:/-]{1,200}$/;
const MAX_SCOPES_SHOWN = 20;

/**
 * Perché un consenso non è quello atteso, in parole: permessi ricevuti, mancanti e di troppo (i nomi dei permessi non
 * sono segreti; un nome con caratteri inattesi non si stampa), più la causa più probabile. Mai token né codici.
 */
export function scopeReport(input: { received: readonly string[]; required: readonly string[]; allowed: readonly string[]; missingHint: string }): string[] {
  const show = (scopes: readonly string[]) =>
    scopes.length === 0
      ? 'nessuno'
      : [
          ...scopes.slice(0, MAX_SCOPES_SHOWN).map((scope) => (SCOPE_NAME.test(scope) ? scope : '[nome non leggibile]')),
          ...(scopes.length > MAX_SCOPES_SHOWN ? [`e altri ${scopes.length - MAX_SCOPES_SHOWN}`] : []),
        ].join(', ');
  const missing = input.required.filter((scope) => !input.received.includes(scope));
  const extra = input.received.filter((scope) => !input.allowed.includes(scope));
  const lines = [`Permessi ricevuti da Google: ${show(input.received)}.`];
  if (missing.length > 0) lines.push(`Mancano: ${show(missing)}.`);
  if (extra.length > 0) lines.push(`Di troppo: ${show(extra)}.`);
  if (missing.length > 0) lines.push(`Causa più probabile: ${input.missingHint}`);
  if (extra.length > 0) {
    lines.push(
      'Permessi in più: riprova concedendo solo quello richiesto; se ricompaiono, togli l’accesso dell’app dalla pagina delle ' +
        'autorizzazioni del tuo account Google e ripeti il consenso.',
    );
  }
  return lines;
}

export async function runMailSetup(options: MailSetupOptions): Promise<MailSetupResult> {
  const print = options.print;
  const fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
  const source = await readEnv(options.envPath);
  const lines = source.split('\n');
  const clientId = getValue(lines, 'GMAIL_CLIENT_ID');
  const clientSecret = getValue(lines, 'GMAIL_CLIENT_SECRET');
  const configuredMailbox = getValue(lines, 'GMAIL_MAILBOX').toLowerCase() || null;
  if (!clientId || !clientSecret) {
    print(`Mancano GMAIL_CLIENT_ID o GMAIL_CLIENT_SECRET in ${options.envPath}: crea l'app OAuth interna (vedi .env.example) e riprova.`);
    return { outcome: 'CLIENT_MISSING', mailbox: null };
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
      loginHint: configuredMailbox,
    });
    print('Si apre il browser sulla pagina di consenso di Google: accedi con la casella da autorizzare e concedi la sola lettura.');
    if (!(await options.openUrl(url))) {
      // L'indirizzo non contiene segreti: l'ID del client è pubblico per le app installate, la sfida PKCE non svela il verificatore.
      print('Browser non aperto: apri a mano questo indirizzo.');
      print(`  ${url}`);
    }
    callback = await loopback.result;
  } finally {
    loopback.close();
  }

  if (!callback) {
    print('Nessun ritorno dal browser entro il tempo massimo: nulla è cambiato. Riprova.');
    return { outcome: 'TIMEOUT', mailbox: null };
  }
  if (callback.state !== state) {
    print('Ritorno dal browser non valido (state diverso): nulla è cambiato. Riprova.');
    return { outcome: 'STATE_MISMATCH', mailbox: null };
  }
  if ('error' in callback) {
    print(`Consenso non concesso (${/^[a-z_]{1,40}$/.test(callback.error) ? callback.error : 'errore'}): nulla è cambiato.`);
    return { outcome: 'CONSENT_DENIED', mailbox: null };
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
    return { outcome: 'TOKEN_REJECTED', mailbox: null };
  }
  const tokens = (await tokenResponse.json()) as { access_token?: unknown; refresh_token?: unknown; scope?: unknown };
  const scopes = typeof tokens.scope === 'string' ? tokens.scope.split(/\s+/).filter(Boolean) : [];
  if (scopes.length !== 1 || scopes[0] !== GMAIL_READONLY_SCOPE) {
    print('Il consenso non è di sola lettura (serve solo gmail.readonly): non salvo nulla. Riprova concedendo solo la lettura.');
    for (const line of scopeReport({
      received: scopes,
      required: [GMAIL_READONLY_SCOPE],
      allowed: [GMAIL_READONLY_SCOPE],
      missingHint: 'nella pagina di consenso di Google la casella del permesso di lettura della posta non era spuntata: riprova e spuntala.',
    })) {
      print(line);
    }
    return { outcome: 'SCOPE_INVALID', mailbox: null };
  }
  if (typeof tokens.refresh_token !== 'string' || tokens.refresh_token === '' || typeof tokens.access_token !== 'string') {
    print('Google non ha rilasciato il token di aggiornamento: nulla è cambiato. Riprova.');
    return { outcome: 'NO_REFRESH_TOKEN', mailbox: null };
  }

  const profile = await fetchFn(`${(options.apiBaseUrl ?? GMAIL_API_BASE_URL).replace(/\/+$/, '')}/gmail/v1/users/me/profile`, {
    method: 'GET',
    headers: { authorization: `Bearer ${tokens.access_token}` },
  });
  const address = profile.ok ? ((await profile.json()) as { emailAddress?: unknown }).emailAddress : null;
  if (typeof address !== 'string' || !/^[^@\s]+@[^@\s]+$/.test(address)) {
    print(`Lettura del profilo della casella non riuscita (HTTP ${profile.status}): nulla è cambiato.`);
    return { outcome: 'PROFILE_FAILED', mailbox: null };
  }
  const mailbox = address.toLowerCase();
  if (configuredMailbox && configuredMailbox !== mailbox) {
    print(`Consenso concesso per ${mailbox}, ma GMAIL_MAILBOX indica un'altra casella: non salvo nulla.`);
    print('Riprova accedendo con la casella giusta, oppure correggi GMAIL_MAILBOX.');
    return { outcome: 'MAILBOX_MISMATCH', mailbox };
  }

  setValue(lines, 'GMAIL_REFRESH_TOKEN', tokens.refresh_token);
  if (!configuredMailbox) setValue(lines, 'GMAIL_MAILBOX', mailbox);
  await writeFile(options.envPath, lines.join('\n'), { mode: 0o600 });
  await chmod(options.envPath, 0o600);
  print(`Casella autorizzata in sola lettura: ${mailbox}`);
  print(`GMAIL_REFRESH_TOKEN scritto in ${options.envPath} (permessi 600), non mostrato.${configuredMailbox ? '' : ' Impostata anche GMAIL_MAILBOX.'}`);
  print('Riavvia il worker perché legga i valori nuovi. Non copiare il token in chat, nel repository, nei log o nel vault.');
  return { outcome: 'CONFIGURED', mailbox };
}
