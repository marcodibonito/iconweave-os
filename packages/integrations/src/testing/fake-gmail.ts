import { GMAIL_READONLY_SCOPE } from '../gmail/provider.js';

// Gmail finto, per le prove: risponde come descrive la documentazione (API v1) al rinnovo del token
// (`POST https://oauth2.googleapis.com/token`), al profilo, all'elenco dei messaggi (`labelIds`, `q` con
// `after:`/`before:` in secondi, `maxResults`, `pageToken`), al messaggio (`format=metadata` con `metadataHeaders`,
// `format=full`) e all'allegato (`data` in base64url). Si usa come `fetch` iniettata: nessuna rete. Rifiuta le
// ricerche che non conosce e ogni metodo diverso da GET verso Gmail, così una deriva del fornitore si vede subito.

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

export type FakeGmailEndpoint = 'token' | 'profile' | 'list' | 'get' | 'attachment' | 'other';

export type FakeGmailBehaviour = { on?: FakeGmailEndpoint } & (
  | { kind: 'status'; status: number; retryAfter?: string; body?: unknown }
  /** Corpo grezzo, non JSON (per esempio vuoto): per provare le risposte che non si leggono. */
  | { kind: 'raw'; status: number; body: string }
  | { kind: 'network' }
  | { kind: 'hang' }
  | { kind: 'before'; before: () => void }
);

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
  private readonly queue: FakeGmailBehaviour[] = [];
  private readonly tokens = new Set<string>();
  private issued = 0;

  constructor(
    private readonly credentials: FakeGmailCredentials,
    readonly apiBaseUrl = 'https://gmail.googleapis.com',
    readonly tokenUrl = 'https://oauth2.googleapis.com/token',
  ) {
    this.profileAddress = credentials.mailbox;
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
    return [...this.tokens];
  }

  /** Invalida i token d'accesso emessi (scaduti lato servizio): la prossima chiamata riceve 401. */
  expireAccessTokens(): void {
    this.tokens.clear();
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
    return this.respond(endpoint, url, headers, form);
  };

  private endpoint(url: URL, method: string): FakeGmailEndpoint {
    if (url.toString().split('?')[0] === this.tokenUrl && method === 'POST') return 'token';
    if (!url.toString().startsWith(this.apiBaseUrl) || method !== 'GET') return 'other';
    const path = url.pathname;
    if (path === '/gmail/v1/users/me/profile') return 'profile';
    if (path === '/gmail/v1/users/me/messages') return 'list';
    if (/^\/gmail\/v1\/users\/me\/messages\/[^/]+$/.test(path)) return 'get';
    if (/^\/gmail\/v1\/users\/me\/messages\/[^/]+\/attachments\/[^/]+$/.test(path)) return 'attachment';
    return 'other';
  }

  private respond(endpoint: FakeGmailEndpoint, url: URL, headers: Headers, form: URLSearchParams | null): Response {
    if (endpoint === 'other') return apiError(405, 'methodNotAllowed', 'Solo lettura');
    if (endpoint === 'token') return this.token(form);
    const auth = headers.get('authorization') ?? '';
    if (!auth.startsWith('Bearer ') || !this.tokens.has(auth.slice(7))) {
      return apiError(401, 'authError', 'Invalid Credentials');
    }
    if (endpoint === 'profile') return json(200, { emailAddress: this.profileAddress, messagesTotal: this.messages.length });
    if (endpoint === 'list') return this.list(url);
    const parts = url.pathname.split('/');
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
    if (this.revoked || form.get('refresh_token') !== this.credentials.refreshToken) {
      return json(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
    }
    const token = `ya29.FINTO-accesso-${++this.issued}-NON-DEVE-USCIRE`;
    this.tokens.add(token);
    return json(200, { access_token: token, expires_in: 3599, scope: this.scope, token_type: 'Bearer' });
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
