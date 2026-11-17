import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  CHATGPT_CALLBACK_PATH,
  CHATGPT_ISSUER,
  CHATGPT_PLAN_SCOPE,
  type ChatGptCredentials,
  chatGptAuthorizeUrl,
  chatGptRedirectUri,
  chatGptRemoteJwks,
  checkChatGptCallback,
  checkCredentialsPath,
  CREDENTIALS_FAILURE_TEXT,
  exchangeChatGptCode,
  type FetchLike,
  type JWTVerifyGetKey,
  newHostId,
  newOAuthNonce,
  newOAuthState,
  newPkceVerifier,
  pkceChallengeOf,
  readCredentialsFile,
  reauthorizationRecord,
  unregisteredCredentials,
  verifyChatGptIdToken,
  withCredentialsLock,
  writeCredentialsFile,
} from '@iconweave/integrations';
import { getValue, readEnv } from './mail-setup.js';

// `pnpm chatgpt:setup`: accesso del proprietario a ChatGPT con il suo abbonamento, da eseguire solo nel proprio
// terminale. Flusso ufficiale di OpenAI «Sign in with ChatGPT» per app open source o ospitate in locale, con
// registrazione dinamica (developers.openai.com/siwc/token-sharing-open-source, pagine «Sign in» e «Accounts and
// sessions»):
// 1. identificativo dell'host (`ext_agent_host_id`, `urn:uuid:` generato una volta) scritto nel file PRIMA del primo
//    accesso;
// 2. server di ritorno su 127.0.0.1 (porta scelta dal sistema, percorso /auth/callback) avviato PRIMA di aprire il
//    browser; `state`, `nonce` e PKCE S256 nuovi a ogni tentativo;
// 3. prima volta `client_id=dynamic_agent_client` con `agent_name_hint=Iconweave OS`; con `--riautorizza` il client
//    già rilasciato (`oaiapp_…`) e `login_hint`; un ritorno con un client diverso si rifiuta;
// 4. scambio del codice, token d'identità verificato sul JWKS pubblicato (firma RS256, iss, aud, exp, nonce), stesso
//    account (`sub`) alla riautorizzazione, permesso del piano letto SOLO dagli scope concessi;
// 5. scrittura atomica del file (cartella 700, file 600) sotto il blocco condiviso con il worker.
// Non stampa mai token né codici: solo l'esito, l'email, il percorso, il permesso e la scadenza. Il client rilasciato
// si conserva anche quando l'accesso non va a buon fine dopo la registrazione, così un nuovo tentativo non registra un
// secondo client.

/** Attesa massima del ritorno dal browser. */
export const CHATGPT_SETUP_TIMEOUT_MS = 5 * 60_000;

export interface ChatGptSetupOptions {
  envPath: string;
  projectRoot: string;
  reauthorize: boolean;
  print: (line: string) => void;
  /** Apre l'indirizzo nel browser; false se non ci riesce (l'indirizzo si stampa comunque). */
  openUrl: (url: string) => Promise<boolean>;
  /** Solo per le prove: servizio finto e JWKS generato. */
  fetch?: FetchLike;
  authorizeUrl?: string;
  tokenUrl?: string;
  jwks?: JWTVerifyGetKey;
  timeoutMs?: number;
  now?: () => Date;
}

export type ChatGptSetupOutcome =
  | 'CONFIGURED'
  | 'PATH_REFUSED'
  | 'FILE_INVALID'
  | 'ALREADY_REGISTERED'
  | 'NOT_REGISTERED'
  | 'TIMEOUT'
  | 'STATE_MISMATCH'
  | 'CONSENT_DENIED'
  | 'OAUTH_ERROR'
  | 'REGISTRATION_INCOMPLETE'
  | 'CLIENT_MISMATCH'
  | 'TOKEN_REJECTED'
  | 'ID_TOKEN_INVALID'
  | 'ACCOUNT_MISMATCH'
  | 'PLAN_NOT_GRANTED'
  | 'WRITE_FAILED';

export interface ChatGptSetupResult {
  outcome: ChatGptSetupOutcome;
  /** Solo l'email dell'account, mai i token. */
  email: string | null;
  path: string | null;
}

type Callback = URLSearchParams | null;

const PAGE = (text: string) =>
  `<!doctype html><html lang="it"><meta charset="utf-8"><title>Iconweave OS</title><body style="font-family:sans-serif"><p>${text}</p></body></html>`;

/** Server su 127.0.0.1 (porta scelta dal sistema) che attende un solo ritorno su /auth/callback. */
export async function listenForChatGptCallback(timeoutMs: number): Promise<{ port: number; result: Promise<Callback>; close: () => void }> {
  let resolve: (value: Callback) => void = () => undefined;
  const result = new Promise<Callback>((r) => {
    resolve = r;
  });
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method !== 'GET' || url.pathname !== CHATGPT_CALLBACK_PATH) {
      response.writeHead(404).end();
      return;
    }
    const ok = url.searchParams.has('code') && !url.searchParams.has('error');
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(PAGE(ok ? 'Accesso ricevuto: torna al terminale. Puoi chiudere questa finestra.' : 'Accesso non completato: torna al terminale.'));
    resolve(url.searchParams);
  });
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => ok());
  });
  const { port } = server.address() as AddressInfo;
  const timer = setTimeout(() => resolve(null), timeoutMs);
  return {
    port,
    result,
    close: () => {
      clearTimeout(timer);
      server.closeAllConnections();
      server.close();
    },
  };
}

const formatDate = (iso: string) =>
  new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' }).format(new Date(iso));

export async function runChatGptSetup(options: ChatGptSetupOptions): Promise<ChatGptSetupResult> {
  const print = options.print;
  const now = options.now ?? (() => new Date());
  const lines = (await readEnv(options.envPath)).split('\n');
  const checked = await checkCredentialsPath(getValue(lines, 'CHATGPT_CREDENTIALS_FILE'), options.projectRoot);
  if (!checked.ok) {
    print(`CHATGPT_CREDENTIALS_FILE non ammesso: ${checked.reason}. Indica un file fuori dal progetto (per esempio ~/.config/iconweave/chatgpt-credentials.json).`);
    return { outcome: 'PATH_REFUSED', email: null, path: null };
  }
  const path = checked.path;
  const fail = (outcome: ChatGptSetupOutcome, email: string | null = null): ChatGptSetupResult => ({ outcome, email, path });

  // Record esistente, oppure uno nuovo con il solo identificativo dell'host (scritto prima del primo accesso).
  const existing = await readCredentialsFile(path);
  let record: ChatGptCredentials;
  if (existing.ok) {
    record = existing.record;
  } else if (existing.failure === 'MISSING') {
    record = unregisteredCredentials(newHostId());
  } else {
    print(`File delle credenziali non utilizzabile: ${CREDENTIALS_FAILURE_TEXT[existing.failure]}. Correggilo (o spostalo) e riprova: non lo sovrascrivo.`);
    return fail('FILE_INVALID');
  }
  if (record.client_id !== null && !options.reauthorize) {
    print(
      record.reauthorization_required
        ? 'L’accesso va rifatto: esegui pnpm chatgpt:setup --riautorizza (usa il client già registrato).'
        : `Accesso già configurato${record.email ? ` come ${record.email}` : ''}. Per rifarlo esegui pnpm chatgpt:setup --riautorizza.`,
    );
    return fail('ALREADY_REGISTERED', record.email);
  }
  if (record.client_id === null && options.reauthorize) {
    print('Nessuna registrazione da riautorizzare: esegui pnpm chatgpt:setup senza --riautorizza.');
    return fail('NOT_REGISTERED');
  }
  if (!existing.ok) {
    try {
      await withCredentialsLock(path, () => writeCredentialsFile(path, record));
    } catch {
      print('Non riesco a scrivere il file delle credenziali (cartella con permessi troppo larghi o non scrivibile): nulla è cambiato.');
      return fail('WRITE_FAILED');
    }
  }
  const savedClientId = record.client_id;

  const verifier = newPkceVerifier();
  const state = newOAuthState();
  const nonce = newOAuthNonce();
  // Il server di ritorno parte prima di aprire il browser.
  const loopback = await listenForChatGptCallback(options.timeoutMs ?? CHATGPT_SETUP_TIMEOUT_MS);
  const redirectUri = chatGptRedirectUri(loopback.port);
  let callback: Callback;
  try {
    const url = chatGptAuthorizeUrl({
      clientId: savedClientId,
      hostId: record.ext_agent_host_id,
      redirectUri,
      state,
      nonce,
      codeChallenge: pkceChallengeOf(verifier),
      loginHint: record.email,
      ...(options.authorizeUrl ? { authorizeUrl: options.authorizeUrl } : {}),
    });
    print('Si apre il browser sulla pagina di OpenAI: accedi con il tuo account ChatGPT e consenti l’uso del piano a Iconweave OS.');
    const opened = await options.openUrl(url);
    // L'indirizzo non contiene token: solo identificativi pubblici, state, nonce e la sfida PKCE (che non svela il verificatore).
    print(opened ? 'Se il browser non si è aperto, apri a mano questo indirizzo:' : 'Browser non aperto: apri a mano questo indirizzo.');
    print(`  ${url}`);
    callback = await loopback.result;
  } finally {
    loopback.close();
  }
  if (callback === null) {
    print('Nessun ritorno dal browser entro il tempo massimo: nulla è cambiato. Riprova.');
    return fail('TIMEOUT');
  }
  const check = checkChatGptCallback(callback, { state, savedClientId });
  if (!check.ok) {
    const message: Record<typeof check.reason, string> = {
      STATE_MISMATCH: 'Ritorno dal browser non valido (state diverso): nulla è cambiato. Riprova.',
      ACCESS_DENIED: 'Accesso negato nella pagina di OpenAI: nulla è cambiato.',
      OAUTH_ERROR: `OpenAI ha risposto con un errore${check.error ? ` (${check.error})` : ''}: nulla è cambiato.`,
      CODE_MISSING: 'Il ritorno dal browser non porta il codice: nulla è cambiato. Riprova.',
      REGISTRATION_INCOMPLETE: 'Registrazione incompleta: OpenAI non ha restituito l’identificativo del client. Riprova.',
      CLIENT_MISMATCH: 'Il ritorno porta un client diverso da quello registrato: rifiutato, nulla è cambiato.',
    };
    print(message[check.reason]);
    const outcome: Record<typeof check.reason, ChatGptSetupOutcome> = {
      STATE_MISMATCH: 'STATE_MISMATCH',
      ACCESS_DENIED: 'CONSENT_DENIED',
      OAUTH_ERROR: 'OAUTH_ERROR',
      CODE_MISSING: 'OAUTH_ERROR',
      REGISTRATION_INCOMPLETE: 'REGISTRATION_INCOMPLETE',
      CLIENT_MISMATCH: 'CLIENT_MISMATCH',
    };
    return fail(outcome[check.reason]);
  }
  const clientId = check.clientId;
  // Client appena rilasciato: si conserva subito (con i token vuoti), così un errore dopo non costringe a registrarne un altro.
  const keepClient = async () => {
    if (savedClientId !== null) return;
    await withCredentialsLock(path, () => writeCredentialsFile(path, reauthorizationRecord({ ...record, client_id: clientId }))).catch(() => undefined);
  };

  const exchange = await exchangeChatGptCode({
    clientId,
    code: check.code,
    codeVerifier: verifier,
    redirectUri,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.tokenUrl ? { tokenUrl: options.tokenUrl } : {}),
  });
  if (!exchange.ok) {
    await keepClient();
    print(
      exchange.reason === 'NETWORK'
        ? 'OpenAI non raggiungibile durante lo scambio del codice: nulla è cambiato. Riprova.'
        : exchange.reason === 'MALFORMED'
          ? 'Risposta di OpenAI non valida allo scambio del codice: nulla è cambiato. Riprova.'
          : `OpenAI ha rifiutato lo scambio del codice (${exchange.error ?? `HTTP ${exchange.status ?? '?'}`}): riprova con pnpm chatgpt:setup --riautorizza.`,
    );
    return fail('TOKEN_REJECTED');
  }
  const tokens = exchange.tokens;
  const identity = await verifyChatGptIdToken(tokens.idToken ?? '', {
    clientId,
    nonce,
    jwks: options.jwks ?? chatGptRemoteJwks(),
    now: now(),
  });
  if (!identity.ok) {
    await keepClient();
    const why = {
      INVALID: 'firma, emittente o destinatario non validi',
      EXPIRED: 'token scaduto',
      NONCE: 'nonce diverso da quello del tentativo',
      JWKS_UNAVAILABLE: 'chiavi pubbliche di OpenAI non raggiungibili',
    }[identity.reason];
    print(`Token d’identità non valido (${why}): non salvo nulla. Riprova.`);
    return fail('ID_TOKEN_INVALID');
  }
  if (savedClientId !== null && record.subject !== null && identity.identity.subject !== record.subject) {
    print('Hai fatto l’accesso con un account diverso da quello registrato: non sostituisco le credenziali. Riprova con lo stesso account.');
    return fail('ACCOUNT_MISMATCH', identity.identity.email);
  }
  const email = identity.identity.email;
  const scopes = tokens.scopes ?? [];
  const saved: ChatGptCredentials = {
    email,
    issuer: CHATGPT_ISSUER,
    subject: identity.identity.subject,
    client_id: clientId,
    ext_agent_host_id: record.ext_agent_host_id,
    id_token: tokens.idToken,
    access_token: tokens.accessToken,
    refresh_token: tokens.refreshToken,
    token_type: 'Bearer',
    expires_at: new Date(now().getTime() + tokens.expiresInSeconds * 1000).toISOString(),
    scopes,
    saved_at: now().toISOString(),
    reauthorization_required: false,
  };
  if (!scopes.includes(CHATGPT_PLAN_SCOPE) || tokens.refreshToken === null) {
    // Accesso riuscito ma senza il permesso del piano (o senza rinnovo): client e account si tengono, i token no.
    await withCredentialsLock(path, () => writeCredentialsFile(path, reauthorizationRecord(saved))).catch(() => undefined);
    print(
      tokens.refreshToken === null
        ? 'OpenAI non ha rilasciato il token di rinnovo (offline_access): non salvo i token. Riprova con pnpm chatgpt:setup --riautorizza.'
        : `Accesso riuscito${email ? ` come ${email}` : ''}, ma senza il permesso d’uso del piano (${CHATGPT_PLAN_SCOPE}): il tuo piano potrebbe non essere idoneo o il consenso non è stato dato. Token non salvati; riprova con pnpm chatgpt:setup --riautorizza.`,
    );
    return fail('PLAN_NOT_GRANTED', email);
  }
  try {
    await withCredentialsLock(path, () => writeCredentialsFile(path, saved));
  } catch {
    print('Non riesco a scrivere il file delle credenziali: accesso non salvato. Controlla i permessi della cartella (700) e riprova.');
    return fail('WRITE_FAILED', email);
  }
  print(`Accesso riuscito come ${email ?? '(email non fornita)'}; credenziali salvate in ${path}`);
  print(`Permesso del piano: ${CHATGPT_PLAN_SCOPE}. Il token d’accesso scade il ${formatDate(saved.expires_at ?? '')} e il worker lo rinnova da solo.`);
  print('Riavvia il worker se non vede ancora la strada. Non copiare il file in chat, nel repository, nei log o nel vault.');
  return { outcome: 'CONFIGURED', email, path };
}
