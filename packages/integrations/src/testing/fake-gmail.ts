import { GMAIL_READONLY_SCOPE } from '../gmail/provider.js';
import { GMAIL_SEND_SCOPE } from '../gmail/send-provider.js';
import { neverSentError } from './network-errors.js';

// Gmail finto, per le prove: risponde come descrive la documentazione (API v1) al rinnovo del token
// (`POST https://oauth2.googleapis.com/token`), al profilo, all'elenco dei messaggi (`labelIds`, `q` con
// `after:`/`before:` in secondi, `maxResults`, `pageToken`), al messaggio (`format=metadata` con `metadataHeaders`,
// `format=full`) e all'allegato (`data` in base64url). Si usa come `fetch` iniettata: nessuna rete. Rifiuta le
// ricerche che non conosce e ogni metodo diverso da GET verso Gmail, così una deriva del fornitore si vede subito.
// Invio (solo con `sendRefreshToken`): `POST …/messages/send` con `{ raw }` in base64url, accettato solo con il token
// del permesso gmail.send (che a sua volta non legge nulla); il messaggio finisce in «Posta inviata» (`sent`, etichetta
// SENT). Come Gmail vero (osservato sulla casella vera il 16/11/2026): il Message-ID è sempre assegnato da Gmail
// (`<CA…@mail.gmail.com>`), quello fornito è sostituito e non conservato in nessuna intestazione; `X-Iconweave-Action`
// resta. Ricerche in Posta inviata (`labelIds=SENT`): `rfc822msgid:<id>` (solo l'id assegnato), `to:"<indirizzo>"`
// con `after:<secondi>` facoltativo (a pagine, dal più recente, indirizzo senza distinzione di maiuscole) e
// `header:<nome>:<valore>` secondo `headerSearch` (comportamento del servizio vero non provato). Per le prove degli
// esiti incerti: `{ kind: 'lost' }` esegue l'invio e poi perde la risposta (rete, attesa infinita, 500 o corpo
// illeggibile).

export interface FakeMailAttachment {
  filename: string;
  mimeType: string;
  data: Buffer;
  /** Null: contenuto non scaricabile a parte (la parte non ha `attachmentId`). */
  attachmentId?: string | null;
  /** Dimensione dichiarata (predefinita quella dei dati). */
  size?: number;
}

export interface FakeMailMessage {
  id: string;
  threadId?: string;
  /** Istante di arrivo. */
  receivedAt: string;
  labelIds?: string[];
  from: string;
  subject?: string;
  /** Altre intestazioni (nome → valore). */
  headers?: Record<string, string>;
  snippet?: string;
  /** Corpo: Gmail lo restituirebbe con `format=full`; il fornitore non lo chiede mai. */
  body?: string;
  attachments?: FakeMailAttachment[];
}

export type FakeGmailEndpoint = 'token' | 'profile' | 'list' | 'get' | 'attachment' | 'send' | 'other';

export type FakeGmailBehaviour = { on?: FakeGmailEndpoint } & (
  | { kind: 'status'; status: number; retryAfter?: string; body?: unknown }
  /** Corpo grezzo, non JSON (per esempio vuoto): per provare le risposte che non si leggono. */
  | { kind: 'raw'; status: number; body: string }
  | { kind: 'network' }
  /** La connessione non si apre mai (puntata 112): nessun effetto. */
  | { kind: 'not_sent'; code?: string }
  | { kind: 'hang' }
  | { kind: 'before'; before: () => void }
  /** L'effetto avviene (per `send`: il messaggio è in Posta inviata), poi la risposta si perde. */
  | { kind: 'lost'; after: 'network' | 'hang' | 'server_error' | 'garbage' }
);

/** Messaggio inviato, come lo conserva Gmail. */
export interface FakeSentMessage {
  id: string;
  threadId: string;
  sentAt: string;
  labelIds: string[];
  /** Messaggio RFC 5322 decodificato da `raw`. */
  raw: string;
  /** Intestazioni (nome in minuscolo → valore, ripiegature unite) come le restituirebbe Gmail. */
  headers: Record<string, string>;
  /** Nomi delle intestazioni nell'ordine del messaggio, come scritte. */
  headerNames: string[];
}

export interface FakeGmailRequest {
  endpoint: FakeGmailEndpoint;
  method: string;
  url: URL;
  authorization: string | null;
  /** Corpo del rinnovo del token (per controllare che il fornitore mandi ciò che serve). */
  form: URLSearchParams | null;
}

export interface FakeGmailCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  mailbox: string;
  /** Token di aggiornamento del consenso d'invio (gmail.send); senza, nessun invio è possibile. */
  sendRefreshToken?: string;
}

/** Permessi che Google restituisce per il consenso d'invio chiesto da `pnpm mail:send-setup`. */
export const FAKE_SEND_SCOPE = `openid https://www.googleapis.com/auth/userinfo.email ${GMAIL_SEND_SCOPE}`;

/** id_token finto (firma assente): il fornitore ne legge solo il campo `email`. */
export function fakeIdToken(email: string): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: 'https://accounts.google.com', email, email_verified: true })}.firma-finta`;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const apiError = (status: number, reason: string, message = 'Errore') =>
  json(status, { error: { code: status, message, errors: [{ reason, message, domain: 'global' }] } });

const QUERY = /^after:(\d+) before:(\d+)( has:attachment filename:pdf \{subject:f24 filename:f24\})?$/;

export class FakeGmail {
  readonly requests: FakeGmailRequest[] = [];
  readonly messages: FakeMailMessage[] = [];
  /** Casella che il token autorizza (di solito quella configurata). */
  profileAddress: string;
  /** Permessi restituiti dal rinnovo. */
  scope = GMAIL_READONLY_SCOPE;
  /** Vero dopo la revoca: il rinnovo risponde `invalid_grant`. */
  revoked = false;
  /**
   * Vero: un elenco senza risultati risponde 200 con corpo vuoto (non `{}`), come fa con ogni probabilità Gmail quando
   * `fields` esclude tutto ciò che c'è da restituire. Comportamento non verificato sul servizio vero.
   */
  emptyListBody = false;
  /** Permessi restituiti dal rinnovo del token d'invio. */
  sendScope = FAKE_SEND_SCOPE;
  /** Casella nell'id_token del consenso d'invio; null: nessun id_token. */
  sendIdentity: string | null;
  /**
   * Ricerca `header:` in Posta inviata: `rejected` (predefinito, 400 come una query non ammessa), `empty` (accettata
   * ma senza risultati), `supported` (trova i messaggi con quell'intestazione e quel valore).
   */
  headerSearch: 'rejected' | 'empty' | 'supported' = 'rejected';
  /** Messaggi in Posta inviata. */
  readonly sent: FakeSentMessage[] = [];
  private readonly queue: FakeGmailBehaviour[] = [];
  private readonly tokens = new Set<string>();
  private readonly sendTokens = new Set<string>();
  private issued = 0;

  constructor(
    private readonly credentials: FakeGmailCredentials,
    readonly apiBaseUrl = 'https://gmail.googleapis.com',
    readonly tokenUrl = 'https://oauth2.googleapis.com/token',
    /** Orologio di Gmail (istante d'invio dei messaggi), predefinito quello del sistema. */
    private readonly now: () => number = () => Date.now(),
  ) {
    this.profileAddress = credentials.mailbox;
    this.sendIdentity = credentials.mailbox;
  }

  /** Comportamenti delle prossime richieste (per `on`, l'endpoint a cui si applicano); finiti, risponde normalmente. */
  script(...behaviours: FakeGmailBehaviour[]): this {
    this.queue.push(...behaviours);
    return this;
  }

  put(...messages: FakeMailMessage[]): this {
    for (const message of messages) {
      const index = this.messages.findIndex((m) => m.id === message.id);
      if (index >= 0) this.messages[index] = message;
      else this.messages.push(message);
    }
    return this;
  }

  remove(id: string): this {
    const index = this.messages.findIndex((m) => m.id === id);
    if (index >= 0) this.messages.splice(index, 1);
    return this;
  }

  /** Token d'accesso emessi (per cercarli in database, log e risposte). */
  get accessTokens(): string[] {
    return [...this.tokens, ...this.sendTokens];
  }

  /** Invalida i token d'accesso emessi (scaduti lato servizio): la prossima chiamata riceve 401. */
  expireAccessTokens(): void {
    this.tokens.clear();
    this.sendTokens.clear();
  }

  requestsTo(endpoint: FakeGmailEndpoint): FakeGmailRequest[] {
    return this.requests.filter((r) => r.endpoint === endpoint);
  }

  readonly fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const method = init.method ?? 'GET';
    const headers = new Headers(init.headers);
    const endpoint = this.endpoint(url, method);
    const form = endpoint === 'token' && typeof init.body === 'string' ? new URLSearchParams(init.body) : null;
    this.requests.push({ endpoint, method, url, authorization: headers.get('authorization'), form });
    const index = this.queue.findIndex((b) => b.on === undefined || b.on === endpoint);
    const behaviour = index >= 0 ? this.queue.splice(index, 1)[0] : undefined;
    if (behaviour?.kind === 'network') throw new TypeError('fetch failed');
    if (behaviour?.kind === 'not_sent') throw neverSentError(behaviour.code);
    if (behaviour?.kind === 'hang') {
      return new Promise<Response>((_resolve, reject) => {
        const signal = init.signal;
        const abort = () => reject(signal?.reason ?? new DOMException('Interrotta', 'AbortError'));
        if (signal?.aborted) abort();
        else signal?.addEventListener('abort', abort, { once: true });
      });
    }
    if (behaviour?.kind === 'status') {
      const extra: Record<string, string> = behaviour.retryAfter ? { 'retry-after': behaviour.retryAfter } : {};
      return json(behaviour.status, behaviour.body ?? { error: { code: behaviour.status, message: 'Errore' } }, extra);
    }
    if (behaviour?.kind === 'raw') return new Response(behaviour.body, { status: behaviour.status, headers: { 'content-type': 'application/json' } });
    if (behaviour?.kind === 'before') behaviour.before();
    const response = this.respond(endpoint, url, headers, form, init.body);
    if (behaviour?.kind === 'lost') {
      if (behaviour.after === 'network') throw new TypeError('fetch failed');
      if (behaviour.after === 'server_error') return apiError(500, 'backendError', 'Backend Error');
      if (behaviour.after === 'garbage') return new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } });
      return new Promise<Response>((_resolve, reject) => {
        const signal = init.signal;
        const abort = () => reject(signal?.reason ?? new DOMException('Interrotta', 'AbortError'));
        if (signal?.aborted) abort();
        else signal?.addEventListener('abort', abort, { once: true });
      });
    }
    return response;
  };

  private endpoint(url: URL, method: string): FakeGmailEndpoint {
    if (url.toString().split('?')[0] === this.tokenUrl && method === 'POST') return 'token';
    if (url.toString().startsWith(this.apiBaseUrl) && method === 'POST' && url.pathname === '/gmail/v1/users/me/messages/send') return 'send';
    if (!url.toString().startsWith(this.apiBaseUrl) || method !== 'GET') return 'other';
    const path = url.pathname;
    if (path === '/gmail/v1/users/me/profile') return 'profile';
    if (path === '/gmail/v1/users/me/messages') return 'list';
    if (/^\/gmail\/v1\/users\/me\/messages\/[^/]+$/.test(path)) return 'get';
    if (/^\/gmail\/v1\/users\/me\/messages\/[^/]+\/attachments\/[^/]+$/.test(path)) return 'attachment';
    return 'other';
  }

  private respond(endpoint: FakeGmailEndpoint, url: URL, headers: Headers, form: URLSearchParams | null, body?: unknown): Response {
    if (endpoint === 'other') return apiError(405, 'methodNotAllowed', 'Metodo non previsto');
    if (endpoint === 'token') return this.token(form);
    const auth = headers.get('authorization') ?? '';
    const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (endpoint === 'send') {
      if (this.tokens.has(bearer)) return apiError(403, 'insufficientPermissions', 'Request had insufficient authentication scopes.');
      if (!this.sendTokens.has(bearer)) return apiError(401, 'authError', 'Invalid Credentials');
      return this.send(body);
    }
    if (this.sendTokens.has(bearer)) return apiError(403, 'insufficientPermissions', 'Request had insufficient authentication scopes.');
    if (!this.tokens.has(bearer)) return apiError(401, 'authError', 'Invalid Credentials');
    if (endpoint === 'profile') return json(200, { emailAddress: this.profileAddress, messagesTotal: this.messages.length });
    if (endpoint === 'list') return url.searchParams.getAll('labelIds').join(',') === 'SENT' ? this.listSent(url) : this.list(url);
    const parts = url.pathname.split('/');
    const sent = this.sent.find((m) => m.id === parts[6]);
    if (sent && endpoint === 'get') return this.getSent(sent, url);
    const message = this.messages.find((m) => m.id === parts[6]);
    if (!message) return apiError(404, 'notFound', 'Requested entity was not found.');
    if (endpoint === 'get') return this.get(message, url);
    const attachment = (message.attachments ?? []).find((a, i) => this.attachmentId(message, a, i) === parts[8]);
    if (!attachment) return apiError(404, 'notFound', 'Requested entity was not found.');
    return json(200, { size: attachment.data.length, data: attachment.data.toString('base64url') });
  }

  private token(form: URLSearchParams | null): Response {
    if (!form || form.get('grant_type') !== 'refresh_token') return json(400, { error: 'unsupported_grant_type' });
    if (form.get('client_id') !== this.credentials.clientId || form.get('client_secret') !== this.credentials.clientSecret) {
      return json(401, { error: 'invalid_client', error_description: 'The OAuth client was not found.' });
    }
    const refresh = form.get('refresh_token');
    const forSend = this.credentials.sendRefreshToken !== undefined && refresh === this.credentials.sendRefreshToken;
    if (this.revoked || (refresh !== this.credentials.refreshToken && !forSend)) {
      return json(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
    }
    const token = `ya29.FINTO-accesso-${++this.issued}-NON-DEVE-USCIRE`;
    if (forSend) {
      this.sendTokens.add(token);
      return json(200, {
        access_token: token,
        expires_in: 3599,
        scope: this.sendScope,
        token_type: 'Bearer',
        ...(this.sendIdentity ? { id_token: fakeIdToken(this.sendIdentity) } : {}),
      });
    }
    this.tokens.add(token);
    return json(200, { access_token: token, expires_in: 3599, scope: this.scope, token_type: 'Bearer' });
  }

  /** `users.messages.send`: `{ raw }` in base64url con un messaggio RFC 5322 completo. */
  private send(body: unknown): Response {
    let raw: string;
    try {
      const parsed: unknown = JSON.parse(typeof body === 'string' ? body : '');
      const value = (parsed as { raw?: unknown }).raw;
      if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) throw new Error('raw');
      raw = Buffer.from(value, 'base64url').toString('utf8');
    } catch {
      return apiError(400, 'invalidArgument', "'raw' RFC822 payload message string or uploading message via /upload/* URL required");
    }
    const split = raw.indexOf('\r\n\r\n');
    if (split < 0) return apiError(400, 'invalidArgument', 'Invalid message');
    const lines = raw.slice(0, split).split('\r\n');
    const headers: Record<string, string> = {};
    const headerNames: string[] = [];
    let current: string | null = null;
    for (const line of lines) {
      if (/^[ \t]/.test(line) && current) {
        headers[current] += line.slice(1);
        continue;
      }
      const colon = line.indexOf(':');
      if (colon <= 0) return apiError(400, 'invalidArgument', 'Invalid header');
      const name = line.slice(0, colon);
      current = name.toLowerCase();
      headerNames.push(name);
      headers[current] = line.slice(colon + 1).trim();
    }
    if (!headers.to) return apiError(400, 'invalidArgument', 'Recipient address required');
    const id = `18f${String(this.sent.length + 1).padStart(13, '0')}`;
    // Gmail assegna sempre il proprio Message-ID: quello fornito non resta da nessuna parte.
    if (!headers['message-id']) headerNames.push('Message-ID');
    headers['message-id'] = `<CANGYhFINTO${String(this.sent.length + 1).padStart(6, '0')}@mail.gmail.com>`;
    this.sent.push({ id, threadId: id, sentAt: new Date(this.now()).toISOString(), labelIds: ['SENT'], raw, headers, headerNames });
    return json(200, { id, threadId: id, labelIds: ['SENT'] });
  }

  /** Ricerca in Posta inviata: le forme che usa la verifica dell'invio (più `rfc822msgid:`, che non usa più). */
  private listSent(url: URL): Response {
    const max = Number(url.searchParams.get('maxResults') ?? '100');
    if (!Number.isInteger(max) || max < 1 || max > 500) return apiError(400, 'invalidArgument', 'maxResults');
    const q = url.searchParams.get('q') ?? '';
    const byId = /^rfc822msgid:(\S+)$/.exec(q);
    const byTo = /^to:"([^"\\]+)"(?: after:(\d+))?$/.exec(q);
    const byHeader = /^header:([A-Za-z0-9-]+):(\S+)$/.exec(q);
    if (byHeader && this.headerSearch === 'rejected') return apiError(400, 'invalidArgument', 'Invalid query');
    if (!byId && !byTo && !byHeader) return apiError(400, 'invalidArgument', 'Invalid query');
    const items = this.sent
      .filter((m) => {
        if (byId) return (m.headers['message-id'] ?? '').replace(/^<|>$/g, '') === byId[1];
        if (byHeader) return this.headerSearch === 'supported' && m.headers[(byHeader[1] ?? '').toLowerCase()] === byHeader[2];
        const to = (m.headers.to ?? '').toLowerCase() === (byTo?.[1] ?? '').toLowerCase();
        return to && (byTo?.[2] === undefined || Date.parse(m.sentAt) / 1000 > Number(byTo[2]));
      })
      .reverse();
    const offset = Number(url.searchParams.get('pageToken') ?? '0');
    if (!Number.isInteger(offset) || offset < 0) return apiError(400, 'invalidArgument', 'pageToken');
    const page = items.slice(offset, offset + max);
    const next = offset + max < items.length ? String(offset + max) : undefined;
    if (this.emptyListBody && page.length === 0 && !next) return new Response('', { status: 200, headers: { 'content-type': 'application/json' } });
    return json(200, {
      ...(page.length > 0 ? { messages: page.map((m) => ({ id: m.id, threadId: m.threadId })) } : {}),
      ...(next ? { nextPageToken: next } : {}),
      resultSizeEstimate: items.length,
    });
  }

  private getSent(message: FakeSentMessage, url: URL): Response {
    if (url.searchParams.get('format') !== 'metadata') return apiError(400, 'invalidArgument', 'format');
    const wanted = url.searchParams.getAll('metadataHeaders').map((h) => h.toLowerCase());
    const headers = Object.entries(message.headers)
      .filter(([name]) => wanted.length === 0 || wanted.includes(name))
      .map(([name, value]) => ({ name: name === 'message-id' ? 'Message-ID' : name, value }));
    return json(200, { id: message.id, threadId: message.threadId, labelIds: message.labelIds, payload: { mimeType: 'text/plain', headers } });
  }

  private list(url: URL): Response {
    if (url.searchParams.getAll('labelIds').join(',') !== 'INBOX') return apiError(400, 'invalidArgument', 'labelIds');
    const max = Number(url.searchParams.get('maxResults') ?? '100');
    if (!Number.isInteger(max) || max < 1 || max > 500) return apiError(400, 'invalidArgument', 'maxResults');
    const query = QUERY.exec(url.searchParams.get('q') ?? '');
    if (!query) return apiError(400, 'invalidArgument', 'Invalid query');
    const after = Number(query[1]);
    const before = Number(query[2]);
    const f24 = Boolean(query[3]);
    const items = this.messages
      .filter((m) => (m.labelIds ?? ['INBOX']).includes('INBOX'))
      .filter((m) => {
        const seconds = Date.parse(m.receivedAt) / 1000;
        return seconds > after && seconds < before;
      })
      .filter((m) => {
        if (!f24) return true;
        const pdfs = (m.attachments ?? []).filter((a) => /\.pdf$/i.test(a.filename) || a.mimeType === 'application/pdf');
        // ricerca per parole, come Gmail: «f24» come parola nell'oggetto o nel nome del file
        return pdfs.length > 0 && (/\bf24\b/i.test(m.subject ?? '') || pdfs.some((a) => /\bf24\b/i.test(a.filename.replace(/[._-]/g, ' '))));
      })
      .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt) || b.id.localeCompare(a.id));
    const offset = Number(url.searchParams.get('pageToken') ?? '0');
    if (!Number.isInteger(offset) || offset < 0) return apiError(400, 'invalidArgument', 'pageToken');
    const page = items.slice(offset, offset + max);
    const next = offset + max < items.length ? String(offset + max) : undefined;
    if (this.emptyListBody && page.length === 0 && !next) {
      return new Response('', { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return json(200, {
      ...(page.length > 0 ? { messages: page.map((m) => ({ id: m.id, threadId: m.threadId ?? m.id })) } : {}),
      ...(next ? { nextPageToken: next } : {}),
      resultSizeEstimate: items.length,
    });
  }

  private attachmentId(message: FakeMailMessage, attachment: FakeMailAttachment, index: number): string | null {
    if (attachment.attachmentId === null) return null;
    return attachment.attachmentId ?? `ANGjdJ_${message.id}_${index}`;
  }

  private allHeaders(message: FakeMailMessage): { name: string; value: string }[] {
    return [
      { name: 'From', value: message.from },
      ...(message.subject !== undefined ? [{ name: 'Subject', value: message.subject }] : []),
      { name: 'Date', value: new Date(message.receivedAt).toUTCString() },
      { name: 'To', value: this.credentials.mailbox },
      ...Object.entries(message.headers ?? {}).map(([name, value]) => ({ name, value })),
    ];
  }

  private get(message: FakeMailMessage, url: URL): Response {
    const format = url.searchParams.get('format') ?? 'full';
    const base = {
      id: message.id,
      threadId: message.threadId ?? message.id,
      labelIds: message.labelIds ?? ['INBOX', 'UNREAD'],
      snippet: message.snippet ?? '',
      internalDate: String(Date.parse(message.receivedAt)),
      sizeEstimate: 1000,
    };
    if (format === 'metadata') {
      const wanted = url.searchParams.getAll('metadataHeaders').map((h) => h.toLowerCase());
      const headers = this.allHeaders(message).filter((h) => wanted.length === 0 || wanted.includes(h.name.toLowerCase()));
      return json(200, { ...base, payload: { mimeType: 'multipart/mixed', headers } });
    }
    if (format !== 'full') return apiError(400, 'invalidArgument', 'format');
    // Con `fields` (come fa il fornitore) il contenuto delle parti non arriva.
    const withData = !url.searchParams.has('fields');
    const textPart = {
      partId: '0',
      mimeType: 'text/plain',
      filename: '',
      body: { size: (message.body ?? '').length, ...(withData ? { data: Buffer.from(message.body ?? '').toString('base64url') } : {}) },
    };
    const attachmentParts = (message.attachments ?? []).map((a, i) => {
      const id = this.attachmentId(message, a, i);
      return {
        partId: String(i + 1),
        mimeType: a.mimeType,
        filename: a.filename,
        body: { size: a.size ?? a.data.length, ...(id ? { attachmentId: id } : withData ? { data: a.data.toString('base64url') } : {}) },
      };
    });
    return json(200, {
      ...base,
      payload: { partId: '', mimeType: 'multipart/mixed', filename: '', headers: this.allHeaders(message), body: { size: 0 }, parts: [textPart, ...attachmentParts] },
    });
  }
}
