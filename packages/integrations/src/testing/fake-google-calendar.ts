import { CALENDAR_APP_CREATED_SCOPE } from '../google-calendar/provider.js';
import { neverSentError } from './network-errors.js';

// Google Calendar finto, per le prove: risponde come descrive la documentazione (API v3) al rinnovo del token
// (`POST https://oauth2.googleapis.com/token`), a `events.list` (`timeMin`/`timeMax`, `showDeleted`, `maxResults`,
// `pageToken`), `events.get`, `events.insert` (409 se l'identificativo è già usato, anche da un evento cancellato),
// `events.update` (sostituzione completa; ripristina un evento cancellato se `status: confirmed`), `events.delete`
// (410 se già cancellato), `calendars.get` e `calendars.insert` (per il comando di consenso). Si usa come `fetch`
// iniettata: nessuna rete. Le assunzioni non verificate sul servizio vero (409 dopo la cancellazione, ripristino con
// `update`, `get` di un evento cancellato con `status: cancelled`) sono le stesse del fornitore e sono scritte lì.
//
// Simula anche ciò che serve alle prove: esito perso dopo l'effetto (`effect_then_hang`, `effect_then_network`),
// limiti di utilizzo (`status` 429/403 con `Retry-After`), token revocato, modifiche fatte a mano sul calendario.

export interface FakeCalendarCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  calendarId: string;
}

export type FakeCalendarEndpoint =
  | 'token'
  | 'list'
  | 'get'
  | 'insert'
  | 'update'
  | 'delete'
  | 'calendar_get'
  | 'calendar_insert'
  | 'other';

export type FakeCalendarBehaviour = { on?: FakeCalendarEndpoint } & (
  | { kind: 'status'; status: number; retryAfter?: string; reason?: string; body?: unknown }
  | { kind: 'network' }
  /** La connessione non si apre mai (puntata 112): nessun effetto. */
  | { kind: 'not_sent'; code?: string }
  | { kind: 'hang' }
  /** L'effetto avviene, poi nessuna risposta finché la richiesta non scade (timeout dopo l'effetto). */
  | { kind: 'effect_then_hang' }
  /** L'effetto avviene, poi la connessione cade (risposta persa). */
  | { kind: 'effect_then_network' }
  | { kind: 'before'; before: () => void }
);

export interface FakeCalendarRequest {
  endpoint: FakeCalendarEndpoint;
  method: string;
  url: URL;
  authorization: string | null;
  form: URLSearchParams | null;
  body: unknown;
}

/** Evento com'è nel calendario finto (forma della risorsa Event di Google, ridotta ai campi usati). */
export interface FakeCalendarEvent {
  id: string;
  status: 'confirmed' | 'tentative' | 'cancelled';
  summary?: string;
  description?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  transparency?: string;
  reminders?: { useDefault?: boolean; overrides?: { method: string; minutes: number }[] };
  attendees?: { email: string; responseStatus?: string }[];
  extendedProperties?: { private?: Record<string, string>; shared?: Record<string, string> };
  [key: string]: unknown;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const apiError = (status: number, reason: string, message = 'Errore', headers: Record<string, string> = {}) =>
  json(status, { error: { code: status, message, errors: [{ reason, message, domain: 'global' }] } }, headers);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Giorno (o istante) di inizio/fine come istante confrontabile. */
const instant = (value: { date?: string; dateTime?: string } | undefined): number =>
  value?.date ? Date.parse(`${value.date}T00:00:00Z`) : value?.dateTime ? Date.parse(value.dateTime) : Number.NaN;

const addDays = (date: string, days: number): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export class FakeGoogleCalendar {
  readonly requests: FakeCalendarRequest[] = [];
  /** Eventi per identificativo, compresi i cancellati (l'identificativo resta occupato). */
  readonly events = new Map<string, FakeCalendarEvent>();
  /** Calendari esistenti creati dall'app (il configurato c'è già). */
  readonly calendars = new Map<string, { summary: string; description?: string; timeZone?: string }>();
  /** Permessi restituiti dal rinnovo. */
  scope = CALENDAR_APP_CREATED_SCOPE;
  /** Vero dopo la revoca: il rinnovo risponde `invalid_grant`. */
  revoked = false;
  private readonly queue: FakeCalendarBehaviour[] = [];
  private readonly tokens = new Set<string>();
  private issued = 0;
  private createdCalendars = 0;

  constructor(
    readonly credentials: FakeCalendarCredentials,
    readonly apiBaseUrl = 'https://www.googleapis.com/calendar/v3',
    readonly tokenUrl = 'https://oauth2.googleapis.com/token',
  ) {
    this.calendars.set(credentials.calendarId, { summary: 'Scadenze · Iconweave OS' });
  }

  /** Comportamenti delle prossime richieste (per `on`, l'endpoint a cui si applicano); finiti, risponde normalmente. */
  script(...behaviours: FakeCalendarBehaviour[]): this {
    this.queue.push(...behaviours);
    return this;
  }

  /** Comportamenti ancora da consumare. */
  get pendingBehaviours(): number {
    return this.queue.length;
  }

  get accessTokens(): string[] {
    return [...this.tokens];
  }

  expireAccessTokens(): void {
    this.tokens.clear();
  }

  requestsTo(...endpoints: FakeCalendarEndpoint[]): FakeCalendarRequest[] {
    return this.requests.filter((r) => endpoints.includes(r.endpoint));
  }

  /** Richieste che cambiano il calendario (inserimento, aggiornamento, cancellazione). */
  get writeRequests(): FakeCalendarRequest[] {
    return this.requestsTo('insert', 'update', 'delete');
  }

  event(id: string): FakeCalendarEvent | undefined {
    return this.events.get(id);
  }

  /** Eventi attivi (non cancellati). */
  get activeEvents(): FakeCalendarEvent[] {
    return [...this.events.values()].filter((e) => e.status !== 'cancelled');
  }

  // --- modifiche «a mano» sul calendario --------------------------------------------------------------------------

  /** Sposta un evento di un giorno intero a un'altra data (come trascinarlo nel calendario). */
  moveManually(id: string, date: string): void {
    const event = this.require(id);
    event.start = { date };
    event.end = { date: addDays(date, 1) };
  }

  /** Modifica a mano alcuni campi. */
  editManually(id: string, patch: Partial<FakeCalendarEvent>): void {
    Object.assign(this.require(id), patch);
  }

  /** Cancella a mano (l'evento resta come cancellato, come fa Google). */
  deleteManually(id: string): void {
    this.require(id).status = 'cancelled';
  }

  /** Inserisce un evento direttamente (per esempio uno non nostro con un identificativo occupato). */
  put(event: FakeCalendarEvent): void {
    this.events.set(event.id, structuredClone(event));
  }

  private require(id: string): FakeCalendarEvent {
    const event = this.events.get(id);
    if (!event) throw new Error(`Evento finto ${id} inesistente`);
    return event;
  }

  // --- fetch ----------------------------------------------------------------------------------------------------

  readonly fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const method = init.method ?? 'GET';
    const headers = new Headers(init.headers);
    const endpoint = this.endpoint(url, method);
    const form = endpoint === 'token' && typeof init.body === 'string' ? new URLSearchParams(init.body) : null;
    let body: unknown = null;
    if (endpoint !== 'token' && typeof init.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    this.requests.push({ endpoint, method, url, authorization: headers.get('authorization'), form, body });
    const index = this.queue.findIndex((b) => b.on === undefined || b.on === endpoint);
    const behaviour = index >= 0 ? this.queue.splice(index, 1)[0] : undefined;
    const hang = () =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init.signal;
        const abort = () => reject(signal?.reason ?? new DOMException('Interrotta', 'AbortError'));
        if (signal?.aborted) abort();
        else signal?.addEventListener('abort', abort, { once: true });
      });
    if (behaviour?.kind === 'network') throw new TypeError('fetch failed');
    if (behaviour?.kind === 'not_sent') throw neverSentError(behaviour.code);
    if (behaviour?.kind === 'hang') return hang();
    if (behaviour?.kind === 'status') {
      const extra: Record<string, string> = behaviour.retryAfter ? { 'retry-after': behaviour.retryAfter } : {};
      if (behaviour.body !== undefined) return json(behaviour.status, behaviour.body, extra);
      return apiError(behaviour.status, behaviour.reason ?? 'backendError', 'Errore simulato', extra);
    }
    if (behaviour?.kind === 'before') behaviour.before();
    const response = this.respond(endpoint, url, headers, form, body);
    if (behaviour?.kind === 'effect_then_hang') return hang();
    if (behaviour?.kind === 'effect_then_network') throw new TypeError('fetch failed');
    return response;
  };

  private endpoint(url: URL, method: string): FakeCalendarEndpoint {
    if (url.toString().split('?')[0] === this.tokenUrl && method === 'POST') return 'token';
    if (!url.toString().startsWith(this.apiBaseUrl)) return 'other';
    const path = url.pathname.replace(new URL(this.apiBaseUrl).pathname, '');
    if (path === '/calendars' && method === 'POST') return 'calendar_insert';
    if (/^\/calendars\/[^/]+$/.test(path) && method === 'GET') return 'calendar_get';
    if (/^\/calendars\/[^/]+\/events$/.test(path)) return method === 'GET' ? 'list' : method === 'POST' ? 'insert' : 'other';
    if (/^\/calendars\/[^/]+\/events\/[^/]+$/.test(path)) {
      if (method === 'GET') return 'get';
      if (method === 'PUT') return 'update';
      if (method === 'DELETE') return 'delete';
    }
    return 'other';
  }

  private respond(
    endpoint: FakeCalendarEndpoint,
    url: URL,
    headers: Headers,
    form: URLSearchParams | null,
    body: unknown,
  ): Response {
    if (endpoint === 'other') return apiError(405, 'methodNotAllowed', 'Operazione non prevista');
    if (endpoint === 'token') return this.token(form);
    const auth = headers.get('authorization') ?? '';
    if (!auth.startsWith('Bearer ') || !this.tokens.has(auth.slice(7))) return apiError(401, 'authError', 'Invalid Credentials');
    const base = new URL(this.apiBaseUrl).pathname;
    const parts = url.pathname.slice(base.length).split('/');
    if (endpoint === 'calendar_insert') return this.insertCalendar(body);
    const calendarId = decodeURIComponent(parts[2] ?? '');
    if (!this.calendars.has(calendarId)) return apiError(404, 'notFound', 'Not Found');
    if (endpoint === 'calendar_get') return json(200, { id: calendarId, ...this.calendars.get(calendarId) });
    // Nel finto gli eventi stanno tutti sul calendario configurato.
    if (calendarId !== this.credentials.calendarId) return apiError(404, 'notFound', 'Not Found');
    if (endpoint === 'list') return this.list(url);
    if (endpoint === 'insert') return this.insert(url, body);
    const id = parts[4] ?? '';
    const event = this.events.get(id);
    if (endpoint === 'get') return event ? json(200, event) : apiError(404, 'notFound', 'Not Found');
    if (endpoint === 'update') {
      if (!event) return apiError(404, 'notFound', 'Not Found');
      if (!isObject(body)) return apiError(400, 'required', 'Missing body');
      const replaced: FakeCalendarEvent = { ...(body as Partial<FakeCalendarEvent>), id, status: (body.status as FakeCalendarEvent['status']) ?? 'confirmed' };
      this.events.set(id, replaced);
      return json(200, replaced);
    }
    // delete
    if (!event) return apiError(404, 'notFound', 'Not Found');
    if (event.status === 'cancelled') return apiError(410, 'deleted', 'Resource has been deleted');
    event.status = 'cancelled';
    return new Response(null, { status: 204 });
  }

  private token(form: URLSearchParams | null): Response {
    if (!form || form.get('grant_type') !== 'refresh_token') return json(400, { error: 'unsupported_grant_type' });
    if (form.get('client_id') !== this.credentials.clientId || form.get('client_secret') !== this.credentials.clientSecret) {
      return json(401, { error: 'invalid_client', error_description: 'The OAuth client was not found.' });
    }
    if (this.revoked || form.get('refresh_token') !== this.credentials.refreshToken) {
      return json(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
    }
    const token = `ya29.FINTO-calendario-${++this.issued}-NON-DEVE-USCIRE`;
    this.tokens.add(token);
    return json(200, { access_token: token, expires_in: 3599, scope: this.scope, token_type: 'Bearer' });
  }

  private list(url: URL): Response {
    const max = Number(url.searchParams.get('maxResults') ?? '250');
    if (!Number.isInteger(max) || max < 1 || max > 2500) return apiError(400, 'invalid', 'maxResults');
    const timeMin = Date.parse(url.searchParams.get('timeMin') ?? '');
    const timeMax = Date.parse(url.searchParams.get('timeMax') ?? '');
    if (Number.isNaN(timeMin) || Number.isNaN(timeMax)) return apiError(400, 'invalid', 'timeMin/timeMax');
    const showDeleted = url.searchParams.get('showDeleted') === 'true';
    const matching = [...this.events.values()].filter((event) => {
      if (event.status === 'cancelled' && !showDeleted) return false;
      // Come Google: fine dopo timeMin e inizio prima di timeMax.
      return instant(event.end) > timeMin && instant(event.start) < timeMax;
    });
    const offset = Number(url.searchParams.get('pageToken') ?? '0');
    const page = matching.slice(offset, offset + max);
    const next = offset + max < matching.length ? String(offset + max) : undefined;
    return json(200, { kind: 'calendar#events', items: page, ...(next ? { nextPageToken: next } : {}) });
  }

  private insert(url: URL, body: unknown): Response {
    if (!isObject(body)) return apiError(400, 'required', 'Missing body');
    const id = typeof body.id === 'string' ? body.id : `generato${this.events.size + 1}`;
    if (!/^[a-v0-9]{5,1024}$/.test(id)) return apiError(400, 'invalid', 'Invalid resource id value.');
    if (this.events.has(id)) return apiError(409, 'duplicate', 'The requested identifier already exists.');
    void url;
    const event: FakeCalendarEvent = { ...(body as Partial<FakeCalendarEvent>), id, status: (body.status as FakeCalendarEvent['status']) ?? 'confirmed' };
    this.events.set(id, event);
    return json(200, event);
  }

  private insertCalendar(body: unknown): Response {
    if (!isObject(body) || typeof body.summary !== 'string' || body.summary === '') return apiError(400, 'required', 'Missing summary');
    const id = `finto-calendario-${++this.createdCalendars}@group.calendar.google.com`;
    this.calendars.set(id, {
      summary: body.summary,
      ...(typeof body.description === 'string' ? { description: body.description } : {}),
      ...(typeof body.timeZone === 'string' ? { timeZone: body.timeZone } : {}),
    });
    return json(200, { kind: 'calendar#calendar', id, summary: body.summary });
  }
}
