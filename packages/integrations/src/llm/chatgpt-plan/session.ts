import type { JWTVerifyGetKey } from 'jose';
import { CHATGPT_PLAN_SCOPE, CHATGPT_REFRESH_MARGIN_MS } from './constants.js';
import {
  type ChatGptCredentials,
  CredentialsLockTimeout,
  credentialsState,
  readCredentialsFile,
  reauthorizationRecord,
  withCredentialsLock,
  writeCredentialsFile,
} from './credentials.js';
import { type FetchLike, refreshChatGptTokens, verifyChatGptIdToken } from './oauth.js';

// Sessione di ChatGPT con l'abbonamento: dà un token d'accesso valido all'adattatore e lo rinnova quando mancano meno di
// 5 minuti alla scadenza (il token dura un'ora; il token di aggiornamento ruota a ogni rinnovo e va sostituito insieme
// al token d'accesso, alla scadenza e agli scope). Regole:
// - il file si rilegge a ogni richiesta (piccolo, locale): un nuovo accesso con `pnpm chatgpt:setup` vale subito, senza
//   riavviare il worker, e permessi rovinati fermano le chiamate;
// - un solo rinnovo alla volta: mutex nel processo più il blocco su file tra processi (worker e comando di accesso);
//   dopo aver preso il blocco il file si rilegge, così chi arriva secondo usa il rinnovo già fatto;
// - rinnovo rifiutato in modo definitivo (`invalid_grant`, `refresh_token_reused`…) ⇒ token cancellati,
//   `reauthorization_required: true` nel file, stato «da riautorizzare»; le chiamate rispondono AUTH senza contattare
//   OpenAI;
// - rete, attesa, 5xx o risposta illeggibile ⇒ nessuna cancellazione né scrittura; se il token d'accesso non è ancora
//   scaduto si continua a usarlo;
// - token d'identità del rinnovo (se c'è) verificato prima di sostituire: firma, iss, aud, exp e stesso `sub`; un
//   altro account ⇒ mai mescolare le credenziali, da riautorizzare.

export type ChatGptSessionState = 'configured' | 'reauthorization_required' | 'not_configured';

export type AccessTokenResult =
  | { ok: true; accessToken: string }
  | { ok: false; code: 'AUTH' | 'NETWORK' | 'TIMEOUT' | 'OVERLOADED' | 'UNKNOWN' };

/** Ciò che l'adattatore chiede alla sessione. */
export interface ChatGptAccessTokenSource {
  accessToken(): Promise<AccessTokenResult>;
  /** Il servizio ha rifiutato il token (401): alla prossima richiesta si rinnova, così un rifiuto definitivo si conferma. */
  markRejected(): void;
}

export interface ChatGptSessionOptions {
  credentialsPath: string;
  jwks: JWTVerifyGetKey;
  fetch?: FetchLike;
  tokenUrl?: string;
  now?: () => Date;
  refreshMarginMs?: number;
  /** Cambio di stato osservato (per la dichiarazione del worker): mai valori. */
  onStateChange?: (state: ChatGptSessionState) => void;
  lock?: { staleMs?: number; waitMs?: number; pollMs?: number };
}

export class ChatGptSession implements ChatGptAccessTokenSource {
  readonly #options: ChatGptSessionOptions;
  #queue: Promise<unknown> = Promise.resolve();
  /** Ultimo token d'accesso consegnato e, dopo un 401, quello rifiutato (mai scritti altrove). */
  #lastIssued: string | null = null;
  #rejectedToken: string | null = null;
  #lastState: ChatGptSessionState | null = null;

  constructor(options: ChatGptSessionOptions) {
    this.#options = options;
  }

  /** Stato dal file, senza rete. */
  async state(): Promise<ChatGptSessionState> {
    const read = await readCredentialsFile(this.#options.credentialsPath);
    return this.#observe(read.ok ? stateOf(read.record) : 'not_configured');
  }

  markRejected(): void {
    this.#rejectedToken = this.#lastIssued;
  }

  async accessToken(): Promise<AccessTokenResult> {
    const read = await readCredentialsFile(this.#options.credentialsPath);
    if (!read.ok) {
      this.#observe('not_configured');
      return { ok: false, code: 'AUTH' };
    }
    const quick = this.#usable(read.record);
    if (quick !== null) return quick;
    if (credentialsState(read.record) !== 'usable') {
      this.#observe(stateOf(read.record));
      return { ok: false, code: 'AUTH' };
    }
    return this.#serialized(() => this.#refreshLocked());
  }

  /** Token ancora lontano dalla scadenza, oppure null se serve un rinnovo (o il record non è utilizzabile). */
  #usable(record: ChatGptCredentials): AccessTokenResult | null {
    if (credentialsState(record) !== 'usable' || record.access_token === null || record.expires_at === null) return null;
    // Token appena rifiutato con un 401: si rinnova per confermare (o smentire) la disconnessione.
    if (this.#rejectedToken !== null && record.access_token === this.#rejectedToken) return null;
    const left = new Date(record.expires_at).getTime() - this.#now().getTime();
    if (left <= (this.#options.refreshMarginMs ?? CHATGPT_REFRESH_MARGIN_MS)) return null;
    this.#observe('configured');
    return this.#issue(record.access_token);
  }

  #issue(accessToken: string): AccessTokenResult {
    this.#lastIssued = accessToken;
    return { ok: true, accessToken };
  }

  #now(): Date {
    return this.#options.now ? this.#options.now() : new Date();
  }

  #observe(state: ChatGptSessionState): ChatGptSessionState {
    if (state !== this.#lastState) {
      this.#lastState = state;
      try {
        this.#options.onStateChange?.(state);
      } catch {
        // la dichiarazione è un di più: non ferma mai la chiamata
      }
    }
    return state;
  }

  /** Mutex nel processo: una sola operazione di rinnovo alla volta. */
  #serialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(fn, fn);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #refreshLocked(): Promise<AccessTokenResult> {
    const path = this.#options.credentialsPath;
    try {
      return await withCredentialsLock(path, () => this.#refresh(), this.#options.lock ?? {});
    } catch (error) {
      // blocco non ottenuto o non creabile: nessuna scrittura, esito transitorio
      return { ok: false, code: error instanceof CredentialsLockTimeout ? 'TIMEOUT' : 'UNKNOWN' };
    }
  }

  async #refresh(): Promise<AccessTokenResult> {
    // Riletto sotto il blocco: un altro processo (o un'altra richiesta) può avere già rinnovato.
    const read = await readCredentialsFile(this.#options.credentialsPath);
    if (!read.ok) {
      this.#observe('not_configured');
      return { ok: false, code: 'AUTH' };
    }
    const record = read.record;
    if (credentialsState(record) !== 'usable' || record.refresh_token === null || record.client_id === null) {
      this.#observe(stateOf(record));
      return { ok: false, code: 'AUTH' };
    }
    const fresh = this.#usable(record);
    if (fresh !== null) return fresh;
    const forced = this.#rejectedToken !== null && record.access_token === this.#rejectedToken;
    const now = this.#now();
    const result = await refreshChatGptTokens({
      clientId: record.client_id,
      refreshToken: record.refresh_token,
      ...(this.#options.fetch ? { fetch: this.#options.fetch } : {}),
      ...(this.#options.tokenUrl ? { tokenUrl: this.#options.tokenUrl } : {}),
    });
    if (!result.ok) {
      if (result.kind === 'terminal') return this.#requireReauthorization(record);
      if (result.kind === 'rejected') return { ok: false, code: 'AUTH' };
      // Transitorio: nessuna cancellazione; il token d'accesso ancora valido resta utilizzabile.
      const stillValid = record.access_token !== null && record.expires_at !== null && new Date(record.expires_at).getTime() > now.getTime();
      if (stillValid && !forced && record.access_token !== null) return this.#issue(record.access_token);
      return { ok: false, code: result.cause === 'TIMEOUT' ? 'TIMEOUT' : result.cause === 'NETWORK' ? 'NETWORK' : 'OVERLOADED' };
    }
    const tokens = result.tokens;
    let identity = { subject: record.subject, email: record.email };
    if (tokens.idToken !== null) {
      const check = await verifyChatGptIdToken(tokens.idToken, {
        clientId: record.client_id,
        nonce: null,
        jwks: this.#options.jwks,
        now,
      });
      if (!check.ok) {
        // JWKS non raggiungibile: transitorio, ma il token di aggiornamento è già ruotato e quello nuovo non si può
        // salvare senza verifica ⇒ da riautorizzare (mai credenziali non verificate, mai il vecchio token riusato).
        return this.#requireReauthorization(record);
      }
      if (check.identity.subject !== record.subject) return this.#requireReauthorization(record);
      identity = { subject: check.identity.subject, email: check.identity.email ?? record.email };
    }
    const updated: ChatGptCredentials = {
      ...record,
      email: identity.email,
      subject: identity.subject,
      id_token: tokens.idToken ?? record.id_token,
      access_token: tokens.accessToken,
      // Token di aggiornamento ruotato: si tiene sempre l'ultimo rilasciato.
      refresh_token: tokens.refreshToken ?? record.refresh_token,
      token_type: 'Bearer',
      expires_at: new Date(now.getTime() + tokens.expiresInSeconds * 1000).toISOString(),
      scopes: tokens.scopes ?? record.scopes,
      saved_at: now.toISOString(),
      reauthorization_required: false,
    };
    try {
      await writeCredentialsFile(this.#options.credentialsPath, updated);
    } catch {
      // Non scritto: il token nuovo vale per questa chiamata; il prossimo rinnovo userà il vecchio (rifiutato come
      // riuso ⇒ da riautorizzare). Nessuna cancellazione qui.
      return { ok: false, code: 'UNKNOWN' };
    }
    this.#rejectedToken = null;
    if (!updated.scopes.includes(CHATGPT_PLAN_SCOPE)) {
      this.#observe('reauthorization_required');
      return { ok: false, code: 'AUTH' };
    }
    this.#observe('configured');
    return this.#issue(tokens.accessToken);
  }

  async #requireReauthorization(record: ChatGptCredentials): Promise<AccessTokenResult> {
    try {
      await writeCredentialsFile(this.#options.credentialsPath, reauthorizationRecord(record));
    } catch {
      // anche senza scrittura le chiamate di questo giro rispondono AUTH
    }
    this.#rejectedToken = null;
    this.#observe('reauthorization_required');
    return { ok: false, code: 'AUTH' };
  }
}

function stateOf(record: ChatGptCredentials): ChatGptSessionState {
  const state = credentialsState(record);
  if (state === 'usable') return 'configured';
  if (state === 'unregistered') return 'not_configured';
  // da riautorizzare, oppure consenso senza il permesso del piano: in entrambi i casi serve un nuovo accesso
  return 'reauthorization_required';
}

export { stateOf as chatGptSessionStateOf };
