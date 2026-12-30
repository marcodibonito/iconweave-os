import { MAIL_PURPOSES, MAIL_RESOURCE, type MailPurpose } from '@iconweave/contracts';
import { F24_PDF_LIMITS, type MailHeaders, normalizeAddress } from '@iconweave/core';
import { ProviderError, type ProviderRequest, type ProviderSuccess, type ToolProvider } from '../tool-provider.js';
import { requestNeverSent } from '../network-failure.js';

// Fornitore Gmail (API v1), in sola lettura. Verificato sulla documentazione ufficiale il 13/11/2026 (non sulla
// casella vera): `GET /gmail/v1/users/{userId}/messages` (`labelIds`, `q`, `maxResults` fino a 500, `pageToken`;
// restituisce solo `id` e `threadId`), `GET …/messages/{id}` (`format=metadata` con `metadataHeaders`, oppure
// `format=full`), `GET …/messages/{id}/attachments/{attachmentId}` (`size`, `data` in base64url), `GET …/profile`;
// risposte parziali con `fields`; date della ricerca in secondi (`after:`/`before:`) per non dipendere dal fuso PST.
// Token d'accesso dal token di aggiornamento (`POST https://oauth2.googleapis.com/token`, `grant_type=refresh_token`).
// Limiti: 6.000 unità al minuto per utente; elenco 5, messaggio 20, allegato 20: il fornitore tiene un suo conto
// (sotto il limite) e, se non basta, risponde «limite» con l'attesa necessaria invece di chiamare il servizio.
// Lo chiama solo il Tool Gateway. Le credenziali le riceve dal worker e non escono mai (né in errori, risultati, log).
// Nel payload la casella è un alias (`MAIL_RESOURCE`). Nessuna operazione di invio, modifica, etichette o
// cancellazione, nemmeno predisposta; nessuna ricerca libera: la ricerca la costruisce il fornitore dallo scopo.

export const GMAIL_PROVIDER_NAME = 'gmail';
export const GMAIL_API_BASE_URL = 'https://gmail.googleapis.com';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
/** L'unico permesso ammesso. */
export const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

/** Costo in unità di quota (documentazione di Gmail). */
export const GMAIL_QUOTA_UNITS = { list: 5, get: 20, attachment: 20, profile: 1 } as const;

export interface GmailCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  /** Indirizzo della casella autorizzata: si verifica col profilo, non esce dal worker. */
  mailbox: string;
}

export interface GmailProviderOptions {
  /** Null se il worker non ha tutte le variabili GMAIL_*: ogni lettura chiude con `NOT_CONFIGURED`. */
  credentials: GmailCredentials | null;
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  apiBaseUrl?: string;
  tokenUrl?: string;
  /** Tempo massimo di ogni richiesta (predefinito 10 s). */
  timeoutMs?: number;
  /** Messaggi letti in parallelo (predefinito 5). */
  concurrency?: number;
  /** Unità al minuto che il fornitore si concede (predefinito 5.000, sotto le 6.000 del servizio). */
  unitsPerMinute?: number;
  /** Orologio in millisecondi, per il conto delle unità e la scadenza del token. */
  now?: () => number;
}

/** Allegato di un messaggio, ridotto ai campi usati. */
export type GmailAttachmentRecord = {
  partId: string | null;
  filename: string;
  mimeType: string | null;
  size: number;
  /** Null se il contenuto non si scarica a parte. */
  attachmentId: string | null;
};

/** Messaggio ridotto ai campi usati: intestazioni delle regole, estratto, allegati. Nessun corpo. */
export type GmailMessageRecord = {
  id: string;
  threadId: string;
  internalDate: string | null;
  labelIds: string[];
  headers: MailHeaders;
  /** Estratto del servizio (grezzo, troncato): lo ripulisce chi lo conserva. */
  snippet: string | null;
  attachments: GmailAttachmentRecord[];
};

export type GmailPageRecord = {
  messages: GmailMessageRecord[];
  nextPageToken: string | null;
  /** Messaggi elencati ma spariti prima della lettura (cancellati nel frattempo). */
  vanished: number;
};

export type GmailAttachmentContent = { size: number; data: string };

const OPERATIONS = ['mail.messages.list', 'mail.attachment.get'] as const;
const GMAIL_ID = /^[A-Za-z0-9_-]{1,64}$/;
const ATTACHMENT_ID = /^[A-Za-z0-9_-]{1,2048}$/;
const PAGE_TOKEN = /^[A-Za-z0-9._~-]{1,1024}$/;
const HEADER_NAMES: Record<keyof MailHeaders, string> = {
  from: 'From',
  subject: 'Subject',
  date: 'Date',
  listUnsubscribe: 'List-Unsubscribe',
  listId: 'List-Id',
  precedence: 'Precedence',
  autoSubmitted: 'Auto-Submitted',
};
const PART_FIELDS = 'partId,mimeType,filename,body/size,body/attachmentId';
const nestedParts = (depth: number): string =>
  depth === 0 ? PART_FIELDS : `${PART_FIELDS},parts(${nestedParts(depth - 1)})`;
const MAX_ATTACHMENTS = 20;
const MAX_RESPONSE_BYTES = { list: 1_000_000, message: 1_000_000, attachment: Math.ceil((F24_PDF_LIMITS.maxBytes * 4) / 3) + 100_000 };

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number): string | null => (typeof value === 'string' ? value.slice(0, max) : null);

/** Attesa chiesta dal servizio (`Retry-After`): secondi interi o data HTTP. */
export function retryAfter(header: string | null, now: number): number | null {
  if (header === null) return null;
  const trimmed = header.trim();
  if (/^\d{1,9}$/.test(trimmed)) return Number(trimmed);
  const at = Date.parse(trimmed);
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - now) / 1000));
}

/** Motivo dell'errore di Gmail (`error.errors[0].reason` o `error.status`): mai il messaggio, che può contenere dati. */
export function errorReason(body: string): string | null {
  try {
    const parsed: unknown = JSON.parse(body);
    if (!isObject(parsed) || !isObject(parsed.error)) return null;
    const errors = parsed.error.errors;
    if (Array.isArray(errors) && isObject(errors[0]) && typeof errors[0].reason === 'string') return errors[0].reason.slice(0, 60);
    return typeof parsed.error.status === 'string' ? parsed.error.status.slice(0, 60) : null;
  } catch {
    return null;
  }
}

export const RATE_REASONS: ReadonlySet<string> = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded', 'RESOURCE_EXHAUSTED']);

function apiError(status: number, reason: string | null, wait: number | null): ProviderError {
  if (status === 401) {
    return new ProviderError(
      'UNAUTHORIZED',
      "Gmail ha rifiutato il token d'accesso (401) anche dopo il rinnovo: ripeti il consenso con pnpm mail:setup.",
      true,
    );
  }
  if (status === 429 || (status === 403 && reason !== null && RATE_REASONS.has(reason))) {
    return new ProviderError('RATE_LIMITED', `Gmail chiede di rallentare (${status}).`, true, { retryAfterSeconds: wait });
  }
  if (status === 403) {
    return new ProviderError(
      'FORBIDDEN',
      "Gmail ha negato la lettura (403): manca il permesso gmail.readonly, oppure l'amministratore del dominio ha " +
        "bloccato l'app.",
      true,
    );
  }
  if (status >= 500) return new ProviderError('SERVER_ERROR', `Gmail non è disponibile (${status}).`, true);
  return new ProviderError('REQUEST_REJECTED', `Gmail ha rifiutato la richiesta (${status}).`, true);
}

interface ListInput {
  purpose: MailPurpose;
  after: number;
  before: number;
  pageToken: string | null;
  limit: number;
}

const reject = (detail: string) => new ProviderError('REQUEST_REJECTED', `Richiesta non valida: ${detail}.`, true);

function checkKeys(payload: Record<string, unknown>, allowed: readonly string[]): void {
  for (const key of Object.keys(payload)) if (!allowed.includes(key)) throw reject(`campo ${key.slice(0, 40)} non previsto`);
  if (payload.mailbox !== MAIL_RESOURCE) throw reject('casella diversa da quella configurata nel worker');
}

function listInput(payload: Record<string, unknown>): ListInput {
  checkKeys(payload, ['mailbox', 'purpose', 'after', 'before', 'pageToken', 'limit']);
  const { purpose, after, before, pageToken, limit } = payload;
  if (typeof purpose !== 'string' || !(MAIL_PURPOSES as readonly string[]).includes(purpose)) throw reject('scopo non ammesso');
  const instant = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < 1e11;
  if (!instant(after) || !instant(before) || (after as number) >= (before as number)) throw reject('finestra non valida');
  if (pageToken !== null && (typeof pageToken !== 'string' || !PAGE_TOKEN.test(pageToken))) throw reject('pagina non valida');
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw reject('messaggi per pagina tra 1 e 100');
  }
  return { purpose: purpose as MailPurpose, after: after as number, before: before as number, pageToken: pageToken as string | null, limit };
}

/** Ricerca costruita dal fornitore: mai un testo arrivato da fuori. */
export function gmailQuery(input: Pick<ListInput, 'purpose' | 'after' | 'before'>): string {
  const window = `after:${input.after} before:${input.before}`;
  // F24: la forma più stretta che la ricerca consente; la regola esatta («f24» nell'oggetto o nel nome) la riapplica
  // il worker sui dati letti.
  return input.purpose === 'f24' ? `${window} has:attachment filename:pdf {subject:f24 filename:f24}` : window;
}

/** Conto delle unità di quota: secchio che si riempie in un minuto. */
export class QuotaBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly capacity: number,
    private readonly now: () => number,
  ) {
    this.tokens = capacity;
    this.last = now();
  }

  /** Prende le unità, oppure dice quanti secondi aspettare. */
  take(units: number): number | null {
    const now = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((now - this.last) * this.capacity) / 60_000);
    this.last = now;
    if (units > this.capacity) return 60;
    if (this.tokens >= units) {
      this.tokens -= units;
      return null;
    }
    return Math.ceil(((units - this.tokens) * 60_000) / this.capacity / 1000);
  }
}

export class GmailProvider implements ToolProvider {
  readonly name = GMAIL_PROVIDER_NAME;
  readonly operations: readonly string[] = OPERATIONS;
  private readonly credentials: GmailCredentials | null;
  private readonly fetchFn: (input: string, init: RequestInit) => Promise<Response>;
  private readonly apiBaseUrl: string;
  private readonly tokenUrl: string;
  private readonly timeoutMs: number;
  private readonly concurrency: number;
  private readonly now: () => number;
  private readonly quota: QuotaBucket;
  private accessToken: { value: string; expiresAt: number } | null = null;
  private mailboxVerified = false;

  constructor(options: GmailProviderOptions) {
    const c = options.credentials;
    const complete = c && [c.clientId, c.clientSecret, c.refreshToken, c.mailbox].every((v) => v.trim() !== '');
    this.credentials = complete ? c : null;
    this.fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
    this.apiBaseUrl = (options.apiBaseUrl ?? GMAIL_API_BASE_URL).replace(/\/+$/, '');
    this.tokenUrl = options.tokenUrl ?? GOOGLE_TOKEN_URL;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.concurrency = Math.max(1, Math.min(10, options.concurrency ?? 5));
    this.now = options.now ?? (() => Date.now());
    this.quota = new QuotaBucket(options.unitsPerMinute ?? 5000, this.now);
  }

  /** Vero se il worker ha tutte le credenziali. Non dice quali sono. */
  get configured(): boolean {
    return this.credentials !== null;
  }

  async execute(request: ProviderRequest): Promise<ProviderSuccess> {
    const operation = request.operationType;
    if (!(OPERATIONS as readonly string[]).includes(operation)) {
      throw new ProviderError('REQUEST_REJECTED', 'Operazione non eseguita da questo fornitore.', true);
    }
    const payload = request.payload as Record<string, unknown>;
    if (operation === 'mail.messages.list') {
      const input = listInput(payload);
      this.requireCredentials();
      this.reserve(GMAIL_QUOTA_UNITS.list + GMAIL_QUOTA_UNITS.get * input.limit + (this.mailboxVerified ? 0 : GMAIL_QUOTA_UNITS.profile));
      await this.verifyMailbox();
      return { remoteOperationId: null, result: await this.listPage(input), costCents: 0 };
    }
    checkKeys(payload, ['mailbox', 'messageId', 'attachmentId']);
    const { messageId, attachmentId } = payload;
    if (typeof messageId !== 'string' || !GMAIL_ID.test(messageId)) throw reject('messaggio non valido');
    if (typeof attachmentId !== 'string' || !ATTACHMENT_ID.test(attachmentId)) throw reject('allegato non valido');
    this.requireCredentials();
    this.reserve(GMAIL_QUOTA_UNITS.attachment + (this.mailboxVerified ? 0 : GMAIL_QUOTA_UNITS.profile));
    await this.verifyMailbox();
    return { remoteOperationId: null, result: await this.attachment(messageId, attachmentId), costCents: 0 };
  }

  private requireCredentials(): GmailCredentials {
    if (!this.credentials) {
      throw new ProviderError(
        'NOT_CONFIGURED',
        'Posta non configurata: nel file .env del worker manca una tra GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, ' +
          'GMAIL_REFRESH_TOKEN e GMAIL_MAILBOX.',
        true,
      );
    }
    return this.credentials;
  }

  /** Unità di quota prima di chiamare: se non bastano, nessuna richiesta parte e si indica l'attesa. */
  private reserve(units: number): void {
    const wait = this.quota.take(units);
    if (wait !== null) {
      throw new ProviderError('RATE_LIMITED', 'Limite di utilizzo di Gmail: attesa prima della prossima lettura.', true, {
        retryAfterSeconds: wait,
      });
    }
  }

  /** La casella del token deve essere quella configurata: una sola casella. */
  private async verifyMailbox(): Promise<void> {
    if (this.mailboxVerified) return;
    const body = await this.api('/gmail/v1/users/me/profile?fields=emailAddress', MAX_RESPONSE_BYTES.message);
    const parsed = this.json(body);
    const address = isObject(parsed) ? normalizeAddress(text(parsed.emailAddress, 320)) : null;
    if (!address) throw new ProviderError('RESPONSE_INVALID', 'Profilo di Gmail con una forma inattesa.', true);
    if (address !== normalizeAddress(this.requireCredentials().mailbox)) {
      throw new ProviderError(
        'MAILBOX_MISMATCH',
        'Il token autorizza una casella diversa da GMAIL_MAILBOX: nessun messaggio letto. Ripeti pnpm mail:setup con la casella giusta.',
        true,
      );
    }
    this.mailboxVerified = true;
  }

  private async listPage(input: ListInput): Promise<GmailPageRecord> {
    const params = new URLSearchParams({
      labelIds: 'INBOX',
      includeSpamTrash: 'false',
      maxResults: String(input.limit),
      q: gmailQuery(input),
      // `resultSizeEstimate` solo perché la risposta non resti vuota quando non c'è nessun messaggio: il valore non si usa.
      fields: 'messages(id),nextPageToken,resultSizeEstimate',
    });
    if (input.pageToken) params.set('pageToken', input.pageToken);
    const body = await this.api(`/gmail/v1/users/me/messages?${params.toString()}`, MAX_RESPONSE_BYTES.list);
    // Solo per l'elenco: un 200 con corpo vuoto (o di soli spazi) è una pagina senza messaggi e senza successiva.
    // Gmail lo restituisce con ogni probabilità quando `fields` esclude tutto ciò che c'è (ricerca senza risultati);
    // ipotesi non verificata sul servizio vero, per questo il caso si tratta comunque, anche con `resultSizeEstimate`.
    const parsed = body.trim() === '' ? {} : this.json(body);
    const invalid = () => new ProviderError('RESPONSE_INVALID', 'Elenco di Gmail con una forma inattesa.', true);
    if (!isObject(parsed)) throw invalid();
    const list = parsed.messages ?? [];
    if (!Array.isArray(list) || list.length > input.limit) throw invalid();
    const ids = list.map((item) => (isObject(item) && typeof item.id === 'string' && GMAIL_ID.test(item.id) ? item.id : null));
    if (ids.some((id) => id === null)) throw invalid();
    const next = parsed.nextPageToken;
    if (next !== undefined && (typeof next !== 'string' || !PAGE_TOKEN.test(next))) throw invalid();

    const messages: (GmailMessageRecord | null)[] = new Array(ids.length).fill(null);
    let cursor = 0;
    const worker = async () => {
      while (cursor < ids.length) {
        const index = cursor++;
        messages[index] = await this.message(ids[index] as string, input.purpose);
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.concurrency, ids.length) }, worker));
    const found = messages.filter((m): m is GmailMessageRecord => m !== null);
    return { messages: found, nextPageToken: typeof next === 'string' ? next : null, vanished: ids.length - found.length };
  }

  /** Un messaggio, solo i campi usati. Sparito nel frattempo (404) ⇒ null. */
  private async message(id: string, purpose: MailPurpose): Promise<GmailMessageRecord | null> {
    const params = new URLSearchParams();
    if (purpose === 'leads') {
      params.set('format', 'metadata');
      for (const name of Object.values(HEADER_NAMES)) params.append('metadataHeaders', name);
      params.set('fields', 'id,threadId,labelIds,snippet,internalDate,payload/headers');
    } else {
      // `full` serve per la struttura delle parti; con `fields` non arriva il contenuto delle parti (`body/data`).
      params.set('format', 'full');
      params.set('fields', `id,threadId,labelIds,internalDate,payload(headers,${nestedParts(5)})`);
    }
    const body = await this.api(`/gmail/v1/users/me/messages/${id}?${params.toString()}`, MAX_RESPONSE_BYTES.message, {
      missingAsNull: true,
    });
    if (body === null) return null;
    const parsed = this.json(body);
    const invalid = () => new ProviderError('RESPONSE_INVALID', 'Messaggio di Gmail con una forma inattesa.', true);
    if (!isObject(parsed) || parsed.id !== id || typeof parsed.threadId !== 'string' || !GMAIL_ID.test(parsed.threadId)) {
      throw invalid();
    }
    const payload = isObject(parsed.payload) ? parsed.payload : {};
    const rawHeaders = Array.isArray(payload.headers) ? payload.headers : [];
    const headers = Object.fromEntries(Object.keys(HEADER_NAMES).map((key) => [key, null])) as unknown as MailHeaders;
    for (const [key, name] of Object.entries(HEADER_NAMES) as [keyof MailHeaders, string][]) {
      const found = rawHeaders.find(
        (h) => isObject(h) && typeof h.name === 'string' && h.name.toLowerCase() === name.toLowerCase(),
      ) as Record<string, unknown> | undefined;
      headers[key] = found ? text(found.value, 1000) ?? '' : null;
    }
    const labels = Array.isArray(parsed.labelIds)
      ? parsed.labelIds.filter((l): l is string => typeof l === 'string').map((l) => l.slice(0, 100)).slice(0, 100)
      : [];
    const internalDate = typeof parsed.internalDate === 'string' && /^\d{1,15}$/.test(parsed.internalDate) ? parsed.internalDate : null;
    return {
      id,
      threadId: parsed.threadId,
      internalDate,
      labelIds: labels,
      headers,
      snippet: purpose === 'leads' ? text(parsed.snippet, 500) : null,
      attachments: purpose === 'f24' ? collectAttachments(payload) : [],
    };
  }

  private async attachment(messageId: string, attachmentId: string): Promise<GmailAttachmentContent> {
    const body = await this.api(
      `/gmail/v1/users/me/messages/${messageId}/attachments/${attachmentId}?fields=size,data`,
      MAX_RESPONSE_BYTES.attachment,
    );
    if (body === null) throw new ProviderError('REQUEST_REJECTED', 'Allegato non più presente in Gmail.', true);
    const parsed = this.json(body);
    if (!isObject(parsed) || typeof parsed.data !== 'string' || !/^[A-Za-z0-9_-]*={0,2}$/.test(parsed.data)) {
      throw new ProviderError('RESPONSE_INVALID', 'Allegato di Gmail con una forma inattesa.', true);
    }
    const size = typeof parsed.size === 'number' && Number.isSafeInteger(parsed.size) ? parsed.size : -1;
    return { size, data: parsed.data };
  }

  /** Token d'accesso valido (rinnovato se manca o sta per scadere). Resta in memoria, mai altrove. */
  private async token(force = false): Promise<string> {
    if (!force && this.accessToken && this.accessToken.expiresAt - 60_000 > this.now()) return this.accessToken.value;
    const credentials = this.requireCredentials();
    const form = new URLSearchParams({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      refresh_token: credentials.refreshToken,
      grant_type: 'refresh_token',
    });
    const response = await this.send(this.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: form.toString(),
    });
    const body = await this.read(response, 100_000);
    if (!response.ok) {
      let code: string | null = null;
      try {
        const parsed: unknown = JSON.parse(body);
        code = isObject(parsed) && typeof parsed.error === 'string' ? parsed.error : null;
      } catch {
        code = null;
      }
      if (response.status >= 500) throw new ProviderError('SERVER_ERROR', `Google non è disponibile (${response.status}).`, true);
      if (code === 'invalid_grant') {
        throw new ProviderError(
          'UNAUTHORIZED',
          'Google ha rifiutato il token di aggiornamento di Gmail (scaduto, revocato, limitato da un amministratore o ' +
            'invalidato dal cambio della password): ripeti il consenso con pnpm mail:setup.',
          true,
        );
      }
      throw new ProviderError(
        'UNAUTHORIZED',
        `Google ha rifiutato le credenziali dell'app (${code === 'invalid_client' || code === 'unauthorized_client' ? code : response.status}): ` +
          'controlla GMAIL_CLIENT_ID e GMAIL_CLIENT_SECRET nel file .env del worker.',
        true,
      );
    }
    const parsed = this.json(body);
    if (!isObject(parsed) || typeof parsed.access_token !== 'string' || parsed.access_token === '') {
      throw new ProviderError('RESPONSE_INVALID', 'Risposta di Google al rinnovo del token con una forma inattesa.', true);
    }
    if (typeof parsed.scope === 'string') {
      const scopes = parsed.scope.split(/\s+/).filter(Boolean);
      if (!scopes.includes(GMAIL_READONLY_SCOPE) || scopes.some((scope) => scope !== GMAIL_READONLY_SCOPE)) {
        throw new ProviderError(
          'FORBIDDEN',
          'Il consenso di Gmail non è di sola lettura (permesso diverso da gmail.readonly): ripeti pnpm mail:setup.',
          true,
        );
      }
    }
    const seconds = typeof parsed.expires_in === 'number' && parsed.expires_in > 0 ? parsed.expires_in : 3600;
    this.accessToken = { value: parsed.access_token, expiresAt: this.now() + seconds * 1000 };
    return this.accessToken.value;
  }

  /** GET all'API di Gmail con il token; un 401 rinnova il token e riprova una volta. 404 ⇒ null se richiesto. */
  private async api(path: string, maxBytes: number, options: { missingAsNull: true }): Promise<string | null>;
  private async api(path: string, maxBytes: number): Promise<string>;
  private async api(path: string, maxBytes: number, options?: { missingAsNull: true }): Promise<string | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.token(attempt > 0);
      const response = await this.send(`${this.apiBaseUrl}${path}`, {
        method: 'GET',
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      });
      if (response.ok) return this.read(response, maxBytes);
      const body = await this.read(response, 100_000).catch(() => '');
      if (response.status === 401 && attempt === 0) {
        this.accessToken = null;
        continue;
      }
      if (response.status === 404 && options?.missingAsNull) return null;
      throw apiError(response.status, errorReason(body), retryAfter(response.headers.get('retry-after'), this.now()));
    }
    throw apiError(401, null, null);
  }

  /** Una richiesta con tempo massimo. Gli errori di rete non riportano il testo originale (può contenere indirizzi). */
  private async send(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();
    try {
      return await this.fetchFn(url, { ...init, signal: controller.signal, redirect: 'error' });
    } catch (error) {
      if (requestNeverSent(error)) throw new ProviderError('NOT_SENT', 'Gmail non raggiunto: la richiesta non è partita.', true);
      if (controller.signal.aborted) throw new ProviderError('TIMEOUT', `Gmail non ha risposto entro ${this.timeoutMs} ms.`, true);
      throw new ProviderError('NETWORK', 'Gmail non raggiungibile (errore di rete).', true);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Corpo della risposta con un tetto di dimensione. */
  private async read(response: Response, maxBytes: number): Promise<string> {
    const declared = Number(response.headers.get('content-length') ?? '0');
    if (declared > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProviderError('RESPONSE_INVALID', 'Risposta di Gmail oltre la dimensione ammessa.', true);
    }
    let body: string;
    try {
      body = await response.text();
    } catch {
      throw new ProviderError('NETWORK', 'Risposta di Gmail interrotta.', true);
    }
    if (body.length > maxBytes) throw new ProviderError('RESPONSE_INVALID', 'Risposta di Gmail oltre la dimensione ammessa.', true);
    return body;
  }

  /** JSON della risposta. Se non si legge, l'errore riporta solo la lunghezza del corpo, mai il contenuto. */
  private json(body: string): unknown {
    try {
      return JSON.parse(body);
    } catch {
      throw new ProviderError('RESPONSE_INVALID', `Risposta di Gmail non leggibile (${body.length} caratteri).`, true);
    }
  }
}

/** Allegati (parti con un nome del file), in profondità; al massimo `MAX_ATTACHMENTS`. */
function collectAttachments(root: Record<string, unknown>): GmailAttachmentRecord[] {
  const found: GmailAttachmentRecord[] = [];
  const visit = (part: unknown, depth: number) => {
    if (!isObject(part) || depth > 6 || found.length >= MAX_ATTACHMENTS) return;
    const filename = typeof part.filename === 'string' ? part.filename.slice(0, 255) : '';
    if (filename.trim() !== '') {
      const body = isObject(part.body) ? part.body : {};
      const attachmentId = typeof body.attachmentId === 'string' && ATTACHMENT_ID.test(body.attachmentId) ? body.attachmentId : null;
      const size = typeof body.size === 'number' && Number.isSafeInteger(body.size) && body.size >= 0 ? body.size : 0;
      found.push({ partId: text(part.partId, 40), filename, mimeType: text(part.mimeType, 100), size, attachmentId });
    }
    if (Array.isArray(part.parts)) for (const child of part.parts) visit(child, depth + 1);
  };
  visit(root, 0);
  return found;
}

/** Lettura tipizzata del risultato di una pagina (dal Gateway): null se la forma non torna. */
export function parseGmailPage(value: unknown): GmailPageRecord | null {
  if (!isObject(value) || !Array.isArray(value.messages)) return null;
  if (value.nextPageToken !== null && typeof value.nextPageToken !== 'string') return null;
  if (typeof value.vanished !== 'number') return null;
  return value as unknown as GmailPageRecord;
}

/** Lettura tipizzata del risultato di un allegato: contenuto decodificato. Null se la forma non torna. */
export function parseGmailAttachment(value: unknown): Buffer | null {
  if (!isObject(value) || typeof value.data !== 'string') return null;
  return Buffer.from(value.data, 'base64url');
}
