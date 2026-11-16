import { randomBytes } from 'node:crypto';
import { chmod, writeFile } from 'node:fs/promises';
import { GMAIL_SEND_SCOPE, GOOGLE_TOKEN_URL, idTokenEmail } from '@iconweave/integrations';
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

// `pnpm mail:send-setup`: consenso OAuth del proprietario per l'invio di email, distinto da quello della lettura, da
// eseguire solo nel proprio terminale. Stesso flusso per app installate di `pnpm mail:setup` (loopback su 127.0.0.1,
// porta scelta dal sistema, PKCE S256, `state`, `prompt=consent`), con il solo permesso `gmail.send` più `openid email`
// per sapere quale casella ha concesso il permesso (`gmail.send` non consente di leggere il profilo). Legge
// GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET e GMAIL_MAILBOX dal .env (condivise con la lettura) e scrive solo
// GMAIL_SEND_REFRESH_TOKEN (permessi 600), senza mostrarlo. Se GMAIL_MAILBOX manca, o il consenso è per un'altra
// casella, non scrive nulla: l'invio parte solo dalla casella configurata, la stessa che serve a verificare un invio
// incerto. Il contenuto dell'id_token si legge senza verificarne la firma: arriva direttamente da Google, nella risposta
// allo scambio del codice su HTTPS, e serve solo a confrontare l'indirizzo, non ad autenticare qualcuno.

/** Permessi richiesti: invio più l'identità della casella (nessuna lettura della posta). */
export const MAIL_SEND_SETUP_SCOPE = `${GMAIL_SEND_SCOPE} openid email`;
/** Permessi che Google può restituire per questa richiesta (`email` torna come `userinfo.email`). */
const ALLOWED_SCOPES = new Set([GMAIL_SEND_SCOPE, 'openid', 'email', 'https://www.googleapis.com/auth/userinfo.email']);

export interface MailSendSetupOptions {
  envPath: string;
  print: (line: string) => void;
  openUrl: (url: string) => Promise<boolean>;
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  authUrl?: string;
  tokenUrl?: string;
  timeoutMs?: number;
}

export type MailSendSetupOutcome =
  | 'CONFIGURED'
  | 'CLIENT_MISSING'
  | 'MAILBOX_MISSING'
  | 'CONSENT_DENIED'
  | 'STATE_MISMATCH'
  | 'TIMEOUT'
  | 'TOKEN_REJECTED'
  | 'SCOPE_INVALID'
  | 'NO_REFRESH_TOKEN'
  | 'IDENTITY_MISSING'
  | 'MAILBOX_MISMATCH';

export interface MailSendSetupResult {
  outcome: MailSendSetupOutcome;
  /** Casella che ha concesso il permesso (solo l'indirizzo, mai i token). */
  mailbox: string | null;
}

export async function runMailSendSetup(options: MailSendSetupOptions): Promise<MailSendSetupResult> {
  const print = options.print;
  const fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
  const lines = (await readEnv(options.envPath)).split('\n');
  const clientId = getValue(lines, 'GMAIL_CLIENT_ID');
  const clientSecret = getValue(lines, 'GMAIL_CLIENT_SECRET');
  const configuredMailbox = getValue(lines, 'GMAIL_MAILBOX').toLowerCase() || null;
  if (!clientId || !clientSecret) {
    print(`Mancano GMAIL_CLIENT_ID o GMAIL_CLIENT_SECRET in ${options.envPath}: crea l'app OAuth interna (vedi .env.example) e riprova.`);
    return { outcome: 'CLIENT_MISSING', mailbox: null };
  }
  if (!configuredMailbox) {
    print(`Manca GMAIL_MAILBOX in ${options.envPath}: l'invio parte solo dalla casella configurata. Esegui prima pnpm mail:setup o impostala a mano.`);
    return { outcome: 'MAILBOX_MISSING', mailbox: null };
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
      scope: MAIL_SEND_SETUP_SCOPE,
    });
    print(`Si apre il browser sulla pagina di consenso di Google: accedi con ${configuredMailbox} e concedi il solo invio di email.`);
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
  const tokens = (await tokenResponse.json()) as { refresh_token?: unknown; scope?: unknown; id_token?: unknown };
  const scopes = typeof tokens.scope === 'string' ? tokens.scope.split(/\s+/).filter(Boolean) : [];
  if (!scopes.includes(GMAIL_SEND_SCOPE) || scopes.some((scope) => !ALLOWED_SCOPES.has(scope))) {
    print('Il consenso non è quello atteso (serve gmail.send, senza altri permessi sulla posta): non salvo nulla. Riprova concedendo solo l’invio.');
    for (const line of scopeReport({
      received: scopes,
      required: [GMAIL_SEND_SCOPE],
      allowed: [...ALLOWED_SCOPES],
      missingHint: 'nella pagina di consenso di Google la casella del permesso di invio di email non era spuntata: riprova e spuntala.',
    })) {
      print(line);
    }
    return { outcome: 'SCOPE_INVALID', mailbox: null };
  }
  if (typeof tokens.refresh_token !== 'string' || tokens.refresh_token === '') {
    print('Google non ha rilasciato il token di aggiornamento: nulla è cambiato. Riprova.');
    return { outcome: 'NO_REFRESH_TOKEN', mailbox: null };
  }
  const mailbox = typeof tokens.id_token === 'string' ? idTokenEmail(tokens.id_token) : null;
  if (!mailbox) {
    print('Google non ha indicato la casella che ha concesso il permesso: nulla è cambiato. Riprova.');
    return { outcome: 'IDENTITY_MISSING', mailbox: null };
  }
  if (mailbox !== configuredMailbox) {
    print(`Consenso concesso per ${mailbox}, ma GMAIL_MAILBOX indica un'altra casella: non salvo nulla.`);
    print('Riprova accedendo con la casella giusta.');
    return { outcome: 'MAILBOX_MISMATCH', mailbox };
  }

  setValue(lines, 'GMAIL_SEND_REFRESH_TOKEN', tokens.refresh_token);
  await writeFile(options.envPath, lines.join('\n'), { mode: 0o600 });
  await chmod(options.envPath, 0o600);
  print(`Invio di email autorizzato per: ${mailbox}`);
  print(`GMAIL_SEND_REFRESH_TOKEN scritto in ${options.envPath} (permessi 600), non mostrato.`);
  print('Riavvia il worker perché legga il valore nuovo. Ogni invio resta L2: parte solo dopo il tuo consenso dalla dashboard.');
  print('Non copiare il token in chat, nel repository, nei log o nel vault.');
  return { outcome: 'CONFIGURED', mailbox };
}
