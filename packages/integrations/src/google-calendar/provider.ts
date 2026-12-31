import { CALENDAR_LIST_PAGE_SIZE, CALENDAR_RESOURCE } from '@iconweave/contracts';
import {
  CALENDAR_DEADLINE_PROPERTY,
  type CalendarObservedEvent,
  calendarEventId,
  contentFromWritePayload,
  eventFingerprint,
  isCalendarEventId,
  type JsonObject,
  observedEventFingerprint,
} from '@iconweave/core';
import { GOOGLE_TOKEN_URL } from '../gmail/provider.js';
import {
  ProviderError,
  type ProviderRequest,
  type ProviderSuccess,
  type ToolProvider,
  type VerificationResult,
} from '../tool-provider.js';
import { requestNeverSent } from '../network-failure.js';

// Fornitore Google Calendar (API v3), solo sul calendario dedicato alle scadenze. Verificato sulla documentazione
// ufficiale il 14/11/2026 (non sul calendario vero):
// - `events.list` (`GET /calendars/{id}/events`: `timeMin`/`timeMax` RFC3339, `showDeleted` mostra gli annullati con
//   `status: cancelled`, `singleEvents`, `maxResults` fino a 2500, `pageToken`), `events.get`
//   (`GET …/events/{eventId}`), `events.insert` (`POST …/events`, `id` scelto dal client in base32hex, 5–1024
//   caratteri, unico per calendario), `events.update` (`PUT …/events/{eventId}`, sostituisce l'intero evento),
//   `events.delete` (`DELETE …/events/{eventId}`, risposta vuota); `sendUpdates=none` non manda notifiche. Tutte
//   accettano il permesso `calendar.app.created`, valido solo per i calendari creati dall'app.
// - Errori (guida «Handle API errors»): 401 `authError`; 403 `rateLimitExceeded`/`userRateLimitExceeded`/
//   `quotaExceeded` e 429 `rateLimitExceeded` ⇒ attesa; 404 `notFound`; 409 `duplicate` (identificativo già usato:
//   «usare update»); 410 `deleted` (già cancellato, nessuna azione); 5xx `backendError`.
// - Limiti: 600 richieste al minuto per utente, 10.000 per progetto: il fornitore se ne concede 300 al minuto e, se
//   non bastano, risponde «limite» con l'attesa necessaria invece di chiamare il servizio.
// Assunzioni da provare sul calendario vero: un identificativo resta occupato anche dopo la cancellazione (insert ⇒
// 409) e l'evento cancellato si ripristina con `update` e `status: confirmed`; `get` di un evento cancellato risponde
// con `status: cancelled` (oppure 404/410); la descrizione torna com'è stata scritta.
//
// Lo chiama solo il Tool Gateway. Credenziali e identificativo vero del calendario li riceve dal worker e non escono
// mai (né in errori, risultati, prove o log): nel payload il calendario è l'alias `calendar:scadenze`. Nessun invitato,
// nessuna notifica, nessun calendario diverso da quello configurato, nessuna operazione generica.

export const GOOGLE_CALENDAR_PROVIDER_NAME = 'google-calendar';
export const GOOGLE_CALENDAR_API_BASE_URL = 'https://www.googleapis.com/calendar/v3';
/** L'unico permesso ammesso: i soli calendari creati dall'app (e i loro eventi). */
export const CALENDAR_APP_CREATED_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';

export interface GoogleCalendarCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  /** Identificativo vero del calendario dedicato: resta nel worker. */
  calendarId: string;
}

export interface GoogleCalendarProviderOptions {
  /** Null se il worker non ha tutte le variabili GCAL_*: ogni operazione chiude con `NOT_CONFIGURED`. */
  credentials: GoogleCalendarCredentials | null;
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  apiBaseUrl?: string;
  tokenUrl?: string;
  /** Tempo massimo di ogni richiesta (predefinito 10 s). */
  timeoutMs?: number;
  /** Richieste al minuto che il fornitore si concede (predefinito 300, sotto le 600 per utente del servizio). */
  requestsPerMinute?: number;
  /** Orologio in millisecondi, per il conto delle richieste e la scadenza del token. */
  now?: () => number;
}

/** Risultato di una pagina di `calendar.events.list`. */
export type CalendarEventsPage = { events: CalendarObservedEvent[]; nextPageToken: string | null };
/** Risultato di `calendar.event.get`. */
export type CalendarEventLookup = { found: boolean; event: CalendarObservedEvent | null };

const OPERATIONS = [
  'calendar.events.list',
  'calendar.event.get',
  'calendar.event.create',
  'calendar.event.update',
  'calendar.event.cancel',
] as const;
type Operation = (typeof OPERATIONS)[number];

const WRITE_KEYS = ['calendarId', 'eventId', 'deadlineRef', 'title', 'description', 'start', 'end', 'transparency', 'reminderMinutes', 'attendees'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PAGE_TOKEN = /^[A-Za-z0-9._~=-]{1,1024}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EVENT_FIELDS =
  'id,status,summary,description,start,end,transparency,reminders,attendees(responseStatus),extendedProperties(private)';
const MAX_RESPONSE_BYTES = 2_000_000;
const RATE_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded', 'RESOURCE_EXHAUSTED']);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number): string | null => (typeof value === 'string' ? value.slice(0, max) : null);

/** Attesa chiesta dal servizio (`Retry-After`): secondi interi o data HTTP. */
function retryAfter(header: string | null, now: number): number | null {
  if (header === null) return null;
  const trimmed = header.trim();
  if (/^\d{1,9}$/.test(trimmed)) return Number(trimmed);
  const at = Date.parse(trimmed);
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - now) / 1000));
}

/** Motivo dell'errore (`error.errors[0].reason` o `error.status`): mai il messaggio, che può contenere dati. */
function errorReason(body: string): string | null {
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

const reject = (detail: string) => new ProviderError('REQUEST_REJECTED', `Richiesta non valida: ${detail}.`, true);

function checkKeys(payload: Record<string, unknown>, allowed: readonly string[]): void {
  for (const key of Object.keys(payload)) if (!allowed.includes(key)) throw reject(`campo ${key.slice(0, 40)} non previsto`);
  if (payload.calendarId !== CALENDAR_RESOURCE) throw reject('calendario diverso da quello dedicato alle scadenze');
}

const isDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

/** Evento di questa scadenza: l'identificativo deve essere quello derivato dal riferimento. */
function checkEventIdentity(payload: Record<string, unknown>): { eventId: string; deadlineRef: string } {
  const { eventId, deadlineRef } = payload;
  if (typeof eventId !== 'string' || !isCalendarEventId(eventId)) throw reject('identificativo dell\'evento non valido');
  if (typeof deadlineRef !== 'string' || !UUID.test(deadlineRef)) throw reject('riferimento alla scadenza non valido');
  if (calendarEventId(deadlineRef) !== eventId) throw reject('identificativo dell\'evento non derivato dalla scadenza');
  return { eventId, deadlineRef };
}

/** Evento letto, ridotto ai campi confrontati. Null se la forma non torna. */
export function observeCalendarEvent(raw: unknown): CalendarObservedEvent | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || !/^[A-Za-z0-9_-]{1,1024}$/.test(raw.id)) return null;
  const status = raw.status === 'cancelled' ? 'cancelled' : raw.status === 'tentative' ? 'tentative' : 'confirmed';
  const day = (value: unknown): string | null => {
    if (!isObject(value)) return null;
    if (typeof value.date === 'string') return value.date.slice(0, 10);
    return typeof value.dateTime === 'string' ? value.dateTime.slice(0, 40) : null;
  };
  let reminderMinutes: CalendarObservedEvent['reminderMinutes'] = 'default';
  if (isObject(raw.reminders) && raw.reminders.useDefault !== true) {
    const overrides = Array.isArray(raw.reminders.overrides) ? raw.reminders.overrides : [];
    const [first] = overrides;
    reminderMinutes =
      overrides.length === 0
        ? null
        : overrides.length === 1 && isObject(first) && first.method === 'popup' && typeof first.minutes === 'number' && Number.isSafeInteger(first.minutes)
          ? first.minutes
          : 'other';
  }
  const privateProps = isObject(raw.extendedProperties) && isObject(raw.extendedProperties.private) ? raw.extendedProperties.private : {};
  const ref = privateProps[CALENDAR_DEADLINE_PROPERTY];
  return {
    eventId: raw.id,
    status,
    title: text(raw.summary, 1000),
    description: text(raw.description, 8000),
    start: day(raw.start),
    end: day(raw.end),
    transparency: raw.transparency === 'transparent' ? 'transparent' : 'opaque',
    reminderMinutes,
    attendeeCount: Array.isArray(raw.attendees) ? raw.attendees.length : 0,
    deadlineRef: typeof ref === 'string' ? ref.slice(0, 64) : null,
  };
}

/** Conto delle richieste: secchio che si riempie in un minuto. */
class RequestBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly capacity: number,
    private readonly now: () => number,
  ) {
    this.tokens = capacity;
    this.last = now();
  }

  take(units: number): number | null {
    const now = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((now - this.last) * this.capacity) / 60_000);
    this.last = now;
    if (this.tokens >= units) {
      this.tokens -= units;
      return null;
    }
    return Math.max(1, Math.ceil(((units - this.tokens) * 60_000) / this.capacity / 1000));
  }
}

interface SendOptions {
  /** Scrittura: dopo l'invio, rete o tempo scaduti lasciano l'esito incerto. */
  write: boolean;
}

export class GoogleCalendarProvider implements ToolProvider {
  readonly name = GOOGLE_CALENDAR_PROVIDER_NAME;
  readonly operations: readonly string[] = OPERATIONS;
  private readonly credentials: GoogleCalendarCredentials | null;
  private readonly fetchFn: (input: string, init: RequestInit) => Promise<Response>;
  private readonly apiBaseUrl: string;
  private readonly tokenUrl: string;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private readonly bucket: RequestBucket;
  private accessToken: { value: string; expiresAt: number } | null = null;

  constructor(options: GoogleCalendarProviderOptions) {
    const c = options.credentials;
    const complete = c && [c.clientId, c.clientSecret, c.refreshToken, c.calendarId].every((v) => v.trim() !== '');
    this.credentials = complete ? c : null;
    this.fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
    this.apiBaseUrl = (options.apiBaseUrl ?? GOOGLE_CALENDAR_API_BASE_URL).replace(/\/+$/, '');
    this.tokenUrl = options.tokenUrl ?? GOOGLE_TOKEN_URL;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.now = options.now ?? (() => Date.now());
    this.bucket = new RequestBucket(options.requestsPerMinute ?? 300, this.now);
  }

  /** Vero se il worker ha tutte le credenziali. Non dice quali sono. */
  get configured(): boolean {
    return this.credentials !== null;
  }

  async execute(request: ProviderRequest): Promise<ProviderSuccess> {
    const operation = request.operationType as Operation;
    if (!(OPERATIONS as readonly string[]).includes(operation)) {
      throw new ProviderError('REQUEST_REJECTED', 'Operazione non eseguita da questo fornitore.', true);
    }
    const payload = request.payload as Record<string, unknown>;
    switch (operation) {
      case 'calendar.events.list': {
        checkKeys(payload, ['calendarId', 'from', 'to', 'pageToken', 'limit']);
        const { from, to, pageToken, limit } = payload;
        if (!isDate(from) || !isDate(to) || from >= to) throw reject('finestra non valida');
        if (pageToken !== null && (typeof pageToken !== 'string' || !PAGE_TOKEN.test(pageToken))) throw reject('pagina non valida');
        if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > CALENDAR_LIST_PAGE_SIZE) {
          throw reject(`eventi per pagina tra 1 e ${CALENDAR_LIST_PAGE_SIZE}`);
        }
        this.prepare();
        return { remoteOperationId: null, result: (await this.list(from, to, pageToken as string | null, limit)) as unknown as JsonObject, costCents: 0 };
      }
      case 'calendar.event.get': {
        checkKeys(payload, ['calendarId', 'eventId']);
        if (typeof payload.eventId !== 'string' || !isCalendarEventId(payload.eventId)) throw reject('identificativo dell\'evento non valido');
        this.prepare();
        return { remoteOperationId: null, result: (await this.lookup(payload.eventId)) as unknown as JsonObject, costCents: 0 };
      }
      case 'calendar.event.create':
      case 'calendar.event.update': {
        checkKeys(payload, WRITE_KEYS);
        const identity = checkEventIdentity(payload);
        const content = contentFromWritePayload(payload);
        // Invitati, date incoerenti, promemoria fuori dai limiti: rifiutati qui, prima di qualsiasi invio.
        if (!content) throw reject('contenuto dell\'evento non valido (o con invitati)');
        this.prepare();
        const body = {
          summary: content.title,
          description: content.description,
          start: { date: content.start },
          end: { date: content.end },
          transparency: content.transparency,
          status: 'confirmed',
          reminders: {
            useDefault: false,
            overrides: content.reminderMinutes === null ? [] : [{ method: 'popup', minutes: content.reminderMinutes }],
          },
          extendedProperties: { private: { [CALENDAR_DEADLINE_PROPERTY]: identity.deadlineRef } },
        };
        if (operation === 'calendar.event.create') await this.insert({ id: identity.eventId, ...body });
        else await this.update(identity.eventId, body);
        return { remoteOperationId: identity.eventId, result: { eventId: identity.eventId, state: 'present' }, costCents: 0 };
      }
      case 'calendar.event.cancel': {
        checkKeys(payload, ['calendarId', 'eventId', 'deadlineRef', 'attendees']);
        const identity = checkEventIdentity(payload);
        if (!Array.isArray(payload.attendees) || payload.attendees.length !== 0) throw reject('invitati non ammessi');
        this.prepare();
        const alreadyAbsent = await this.remove(identity.eventId);
        return { remoteOperationId: identity.eventId, result: { eventId: identity.eventId, state: 'absent', alreadyAbsent }, costCents: 0 };
      }
    }
  }

  /**
   * Verifica di un esito incerto: si legge l'evento per identificativo (la prova). Creazione: l'evento di questa
   * scadenza c'è (anche se poi è stato cancellato) ⇒ trovato; non c'è ⇒ assente. Aggiornamento: l'evento è com'è nel
   * payload ⇒ trovato, altrimenti assente (nessun effetto in vigore). Annullamento: annullato o inesistente ⇒ trovato.
   * Nella prova solo identificativo, stato e impronte: mai titolo o descrizione.
   */
  async verify(request: ProviderRequest): Promise<VerificationResult> {
    const payload = request.payload as Record<string, unknown>;
    const identity = checkEventIdentity(payload);
    this.prepare();
    const lookup = await this.lookup(identity.eventId);
    const event = lookup.event;
    const observedFingerprint = event ? observedEventFingerprint(event) : null;
    const evidence: JsonObject = {
      method: 'events.get',
      eventId: identity.eventId,
      eventFound: lookup.found,
      eventStatus: event?.status ?? null,
      deadlineRefMatches: event ? event.deadlineRef === identity.deadlineRef : null,
      observedFingerprint,
    };
    const remote = identity.eventId;
    if (event && event.status !== 'cancelled' && event.deadlineRef !== identity.deadlineRef) {
      return { status: 'inconclusive', evidence: { ...evidence, note: 'Evento con lo stesso identificativo ma di un\'altra scadenza' } };
    }
    switch (request.operationType) {
      case 'calendar.event.create':
        return lookup.found
          ? { status: 'found', remoteOperationId: remote, result: { eventId: remote, state: 'present' }, evidence }
          : { status: 'absent', evidence };
      case 'calendar.event.update': {
        const content = contentFromWritePayload(payload);
        if (!content) return { status: 'inconclusive', evidence };
        const expectedFingerprint = eventFingerprint(content);
        const matches = observedFingerprint === expectedFingerprint;
        return matches
          ? { status: 'found', remoteOperationId: remote, result: { eventId: remote, state: 'present' }, evidence: { ...evidence, expectedFingerprint } }
          : { status: 'absent', evidence: { ...evidence, expectedFingerprint } };
      }
      case 'calendar.event.cancel':
        return !lookup.found || event?.status === 'cancelled'
          ? { status: 'found', remoteOperationId: remote, result: { eventId: remote, state: 'absent', alreadyAbsent: false }, evidence }
          : { status: 'absent', evidence };
      default:
        return { status: 'inconclusive', evidence };
    }
  }

  // --- chiamate ---------------------------------------------------------------------------------------------------

  private calendarPath(): string {
    return `/calendars/${encodeURIComponent(this.requireCredentials().calendarId)}`;
  }

  private async list(from: string, to: string, pageToken: string | null, limit: number): Promise<CalendarEventsPage> {
    const params = new URLSearchParams({
      timeMin: `${from}T00:00:00Z`,
      timeMax: `${to}T00:00:00Z`,
      showDeleted: 'true',
      singleEvents: 'true',
      maxResults: String(limit),
      fields: `items(${EVENT_FIELDS}),nextPageToken`,
    });
    if (pageToken) params.set('pageToken', pageToken);
    const response = await this.api('GET', `${this.calendarPath()}/events?${params.toString()}`, null, { write: false });
    if (response.status === 404) throw this.calendarNotFound();
    if (!response.ok) throw await this.errorOf(response, false);
    const parsed = this.json(await this.read(response));
    const invalid = () => new ProviderError('RESPONSE_INVALID', 'Elenco degli eventi con una forma inattesa.', true);
    if (!isObject(parsed)) throw invalid();
    const items = parsed.items ?? [];
    if (!Array.isArray(items) || items.length > limit) throw invalid();
    const events = items.map(observeCalendarEvent);
    if (events.some((event) => event === null)) throw invalid();
    const next = parsed.nextPageToken;
    if (next !== undefined && (typeof next !== 'string' || !PAGE_TOKEN.test(next))) throw invalid();
    return { events: events as CalendarObservedEvent[], nextPageToken: typeof next === 'string' ? next : null };
  }

  /** Un evento per identificativo: 404 o 410 ⇒ non trovato. */
  private async lookup(eventId: string): Promise<CalendarEventLookup> {
    const params = new URLSearchParams({ fields: EVENT_FIELDS });
    const response = await this.api('GET', `${this.calendarPath()}/events/${eventId}?${params.toString()}`, null, { write: false });
    if (response.status === 404 || response.status === 410) {
      await response.body?.cancel().catch(() => undefined);
      return { found: false, event: null };
    }
    if (!response.ok) throw await this.errorOf(response, false);
    const event = observeCalendarEvent(this.json(await this.read(response)));
    if (!event || event.eventId !== eventId) throw new ProviderError('RESPONSE_INVALID', 'Evento con una forma inattesa.', true);
    return { found: true, event };
  }

  private async insert(body: Record<string, unknown>): Promise<void> {
    const response = await this.api('POST', `${this.calendarPath()}/events?sendUpdates=none`, body, { write: true });
    if (response.ok) return this.drain(response);
    if (response.status === 409) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProviderError('EVENT_EXISTS', 'Un evento con questo identificativo esiste già nel calendario (409): nessun nuovo evento.', true);
    }
    if (response.status === 404) throw this.calendarNotFound();
    throw await this.errorOf(response, true);
  }

  private async update(eventId: string, body: Record<string, unknown>): Promise<void> {
    const response = await this.api('PUT', `${this.calendarPath()}/events/${eventId}?sendUpdates=none`, body, { write: true });
    if (response.ok) return this.drain(response);
    if (response.status === 404 || response.status === 410) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProviderError('EVENT_NOT_FOUND', `Evento non presente nel calendario (${response.status}): nessun aggiornamento.`, true);
    }
    throw await this.errorOf(response, true);
  }

  /** Annullamento; vero se l'evento era già cancellato o inesistente (410/404: stato già quello voluto). */
  private async remove(eventId: string): Promise<boolean> {
    const response = await this.api('DELETE', `${this.calendarPath()}/events/${eventId}?sendUpdates=none`, null, { write: true });
    if (response.ok) {
      await this.drain(response);
      return false;
    }
    if (response.status === 404 || response.status === 410) {
      await response.body?.cancel().catch(() => undefined);
      return true;
    }
    throw await this.errorOf(response, true);
  }

  // --- infrastruttura -------------------------------------------------------------------------------------------

  private requireCredentials(): GoogleCalendarCredentials {
    if (!this.credentials) {
      throw new ProviderError(
        'NOT_CONFIGURED',
        'Calendario non configurato: nel file .env del worker manca una tra GCAL_CLIENT_ID, GCAL_CLIENT_SECRET, ' +
          'GCAL_REFRESH_TOKEN e GCAL_CALENDAR_ID.',
        true,
      );
    }
    return this.credentials;
  }

  /** Credenziali presenti e una richiesta disponibile nel conto: altrimenti nessuna richiesta parte. */
  private prepare(): void {
    this.requireCredentials();
    const wait = this.bucket.take(1);
    if (wait !== null) {
      throw new ProviderError('RATE_LIMITED', 'Limite di utilizzo del calendario: attesa prima della prossima richiesta.', true, {
        retryAfterSeconds: wait,
      });
    }
  }

  private calendarNotFound(): ProviderError {
    return new ProviderError(
      'CALENDAR_NOT_FOUND',
      'Il calendario dedicato non è raggiungibile (404): cancellato, oppure non creato da questa app. Ripeti pnpm calendar:setup.',
      true,
    );
  }

  /** Errore di una risposta non riuscita. Per le scritture un 5xx lascia l'esito incerto. */
  private async errorOf(response: Response, write: boolean): Promise<ProviderError> {
    const body = await this.read(response, 100_000).catch(() => '');
    const reason = errorReason(body);
    const status = response.status;
    if (status === 401) {
      return new ProviderError('UNAUTHORIZED', "Google ha rifiutato il token d'accesso del calendario (401) anche dopo il rinnovo: ripeti pnpm calendar:setup.", true);
    }
    if (status === 429 || (status === 403 && reason !== null && RATE_REASONS.has(reason))) {
      return new ProviderError('RATE_LIMITED', `Il calendario chiede di rallentare (${status}).`, true, {
        retryAfterSeconds: retryAfter(response.headers.get('retry-after'), this.now()),
      });
    }
    if (status === 403) {
      return new ProviderError(
        'FORBIDDEN',
        "Il calendario ha negato l'operazione (403): il permesso non è calendar.app.created o il calendario non è stato creato da questa app.",
        true,
      );
    }
    if (status >= 500) return new ProviderError('SERVER_ERROR', `Il calendario non è disponibile (${status}).`, !write);
    return new ProviderError('REQUEST_REJECTED', `Il calendario ha rifiutato la richiesta (${status}).`, true);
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
    // Il rinnovo precede la scrittura: un suo errore è sempre certo (nulla è stato inviato al calendario).
    const response = await this.send(this.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: form.toString(),
    }, { write: false });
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
          'Google ha rifiutato il token di aggiornamento del calendario (scaduto, revocato o limitato da un amministratore): ' +
            'ripeti il consenso con pnpm calendar:setup.',
          true,
        );
      }
      throw new ProviderError(
        'UNAUTHORIZED',
        `Google ha rifiutato le credenziali dell'app (${code === 'invalid_client' || code === 'unauthorized_client' ? code : response.status}): ` +
          'controlla GCAL_CLIENT_ID e GCAL_CLIENT_SECRET nel file .env del worker.',
        true,
      );
    }
    const parsed = this.json(body);
    if (!isObject(parsed) || typeof parsed.access_token !== 'string' || parsed.access_token === '') {
      throw new ProviderError('RESPONSE_INVALID', 'Risposta di Google al rinnovo del token con una forma inattesa.', true);
    }
    if (typeof parsed.scope === 'string') {
      const scopes = parsed.scope.split(/\s+/).filter(Boolean);
      if (scopes.length !== 1 || scopes[0] !== CALENDAR_APP_CREATED_SCOPE) {
        throw new ProviderError(
          'FORBIDDEN',
          'Il consenso del calendario non è limitato a calendar.app.created: ripeti pnpm calendar:setup concedendo solo quello.',
          true,
        );
      }
    }
    const seconds = typeof parsed.expires_in === 'number' && parsed.expires_in > 0 ? parsed.expires_in : 3600;
    this.accessToken = { value: parsed.access_token, expiresAt: this.now() + seconds * 1000 };
    return this.accessToken.value;
  }

  /** Richiesta all'API con il token; un 401 rinnova il token e riprova una volta (il 401 non ha effetti). */
  private async api(method: string, path: string, body: Record<string, unknown> | null, options: SendOptions): Promise<Response> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.token(attempt > 0);
      const response = await this.send(
        `${this.apiBaseUrl}${path}`,
        {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            accept: 'application/json',
            ...(body ? { 'content-type': 'application/json' } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        },
        options,
      );
      if (response.status === 401 && attempt === 0) {
        await response.body?.cancel().catch(() => undefined);
        this.accessToken = null;
        continue;
      }
      return response;
    }
    throw new ProviderError('UNAUTHORIZED', "Google ha rifiutato il token d'accesso del calendario.", true);
  }

  /**
   * Una richiesta con tempo massimo. Gli errori di rete non riportano il testo originale. Per una scrittura, rete o
   * tempo scaduti dopo l'invio lasciano l'esito incerto (`certain: false`): il Gateway la segna UNKNOWN.
   */
  private async send(url: string, init: RequestInit, options: SendOptions): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();
    try {
      return await this.fetchFn(url, { ...init, signal: controller.signal, redirect: 'error' });
    } catch (error) {
      // Richiesta mai partita: certo anche per una scrittura (nessuna modifica sul calendario).
      if (requestNeverSent(error)) {
        throw new ProviderError(
          'NOT_SENT',
          options.write ? 'Calendario non raggiunto: la richiesta non è partita (nessuna modifica).' : 'Calendario non raggiunto: la richiesta non è partita.',
          true,
        );
      }
      if (controller.signal.aborted) {
        throw new ProviderError('TIMEOUT', `Il calendario non ha risposto entro ${this.timeoutMs} ms.`, !options.write);
      }
      throw new ProviderError('NETWORK', 'Calendario non raggiungibile (errore di rete).', !options.write);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Corpo della risposta con un tetto di dimensione. */
  private async read(response: Response, maxBytes = MAX_RESPONSE_BYTES): Promise<string> {
    const declared = Number(response.headers.get('content-length') ?? '0');
    if (declared > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProviderError('RESPONSE_INVALID', 'Risposta del calendario oltre la dimensione ammessa.', true);
    }
    let body: string;
    try {
      body = await response.text();
    } catch {
      throw new ProviderError('NETWORK', 'Risposta del calendario interrotta.', true);
    }
    if (body.length > maxBytes) throw new ProviderError('RESPONSE_INVALID', 'Risposta del calendario oltre la dimensione ammessa.', true);
    return body;
  }

  /** Dopo una scrittura riuscita il corpo non serve: l'effetto c'è, qualunque cosa contenga. */
  private async drain(response: Response): Promise<void> {
    await response.text().catch(() => '');
  }

  private json(body: string): unknown {
    try {
      return JSON.parse(body);
    } catch {
      throw new ProviderError('RESPONSE_INVALID', 'Risposta del calendario non leggibile.', true);
    }
  }
}

/** Lettura tipizzata del risultato di una pagina (dal Gateway): null se la forma non torna. */
export function parseCalendarEventsPage(value: unknown): CalendarEventsPage | null {
  if (!isObject(value) || !Array.isArray(value.events)) return null;
  if (value.nextPageToken !== null && typeof value.nextPageToken !== 'string') return null;
  return value as unknown as CalendarEventsPage;
}

/** Lettura tipizzata del risultato di `calendar.event.get`: null se la forma non torna. */
export function parseCalendarEventLookup(value: unknown): CalendarEventLookup | null {
  if (!isObject(value) || typeof value.found !== 'boolean') return null;
  if (value.found && !isObject(value.event)) return null;
  return value as unknown as CalendarEventLookup;
}
