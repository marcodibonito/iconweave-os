import { CALENDAR_RESOURCE } from '@iconweave/contracts';
import {
  calendarEventId,
  calendarWritePayload,
  type DesiredCalendarEvent,
  desiredCalendarEvent,
  eventFingerprint,
  type JsonObject,
} from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import {
  CALENDAR_APP_CREATED_SCOPE,
  GoogleCalendarProvider,
  observeCalendarEvent,
  parseCalendarEventLookup,
  parseCalendarEventsPage,
  ProviderError,
  type ProviderRequest,
} from '../../src/index.js';
import { FakeGoogleCalendar } from '../../src/testing/index.js';

// Fornitore Google Calendar contro il servizio finto (fetch iniettato): nessuna rete, nessun servizio vero di Google.

const CREDENTIALS = {
  clientId: 'client-FINTO-cal.apps.googleusercontent.com',
  clientSecret: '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CIRE',
  refreshToken: '1//FINTO-calendario-aggiornamento-NON-DEVE-USCIRE',
  calendarId: 'calendario-VERO-NON-DEVE-USCIRE@group.calendar.google.com',
};
const SECRETS = [CREDENTIALS.clientSecret, CREDENTIALS.refreshToken, CREDENTIALS.calendarId];
const ORG = '00000000-0000-4000-8000-000000000001';
const DEADLINE = '6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b';
const OTHER_DEADLINE = '7a2b3c4d-5e6f-4a1b-9c2d-3e4f5a6b7c8d';

const fake = () => new FakeGoogleCalendar(CREDENTIALS);
const provider = (service: FakeGoogleCalendar, options: { configured?: boolean; requestsPerMinute?: number; now?: () => number } = {}) =>
  new GoogleCalendarProvider({
    credentials: options.configured === false ? null : CREDENTIALS,
    fetch: service.fetch,
    timeoutMs: 200,
    ...(options.requestsPerMinute ? { requestsPerMinute: options.requestsPerMinute } : {}),
    ...(options.now ? { now: options.now } : {}),
  });

const desired = (id = DEADLINE, overrides: Partial<{ title: string; dueOn: string; noticeDays: number }> = {}): DesiredCalendarEvent => {
  const event = desiredCalendarEvent({
    id,
    kind: 'invoice_collection',
    title: overrides.title ?? 'Incasso fattura 12/2026',
    dueOn: overrides.dueOn ?? '2026-12-01',
    noticeDays: overrides.noticeDays ?? 7,
    status: 'open',
  });
  if (!event) throw new Error('evento atteso');
  return event;
};

const request = (operationType: string, payload: JsonObject): ProviderRequest => ({
  organizationId: ORG,
  operationType,
  payload,
  idempotencyKey: operationType.endsWith('.list') || operationType.endsWith('.get') ? null : 'chiave',
  ledgerId: null,
});
const write = (kind: 'create' | 'update' | 'cancel', event = desired()) =>
  request(`calendar.event.${kind}`, calendarWritePayload(kind, CALENDAR_RESOURCE, event));
const list = (fields: Partial<Record<string, unknown>> = {}) =>
  request('calendar.events.list', { calendarId: CALENDAR_RESOURCE, from: '2026-11-01', to: '2027-01-01', pageToken: null, limit: 100, ...fields } as JsonObject);
const get = (eventId: string) => request('calendar.event.get', { calendarId: CALENDAR_RESOURCE, eventId });

const failure = async (promise: Promise<unknown>): Promise<ProviderError> => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ProviderError);
    return error as ProviderError;
  }
  throw new Error('atteso un errore');
};

const noSecrets = (value: unknown) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  for (const secret of SECRETS) expect(text).not.toContain(secret);
};

describe('GoogleCalendarProvider: scritture', () => {
  it('crea l\'evento di giornata intera, senza invitati né notifiche, con l\'identificativo derivato', async () => {
    const service = fake();
    const result = await provider(service).execute(write('create'));
    const eventId = calendarEventId(DEADLINE);
    expect(result).toEqual({ remoteOperationId: eventId, result: { eventId, state: 'present' }, costCents: 0 });
    const [insert] = service.requestsTo('insert');
    expect(insert?.method).toBe('POST');
    expect(insert?.url.searchParams.get('sendUpdates')).toBe('none');
    expect(insert?.url.pathname).toContain(encodeURIComponent(CREDENTIALS.calendarId));
    expect(insert?.body).toEqual({
      id: eventId,
      summary: 'Incasso fattura 12/2026',
      description: desired().description,
      start: { date: '2026-12-01' },
      end: { date: '2026-12-02' },
      transparency: 'transparent',
      status: 'confirmed',
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 7 * 1440 - 540 }] },
      extendedProperties: { private: { iconweaveDeadline: DEADLINE } },
    });
    expect(JSON.stringify(insert?.body)).not.toContain('attendees');
    // Il token rinnovato ha solo il permesso calendar.app.created.
    expect(service.requestsTo('token')[0]?.form?.get('grant_type')).toBe('refresh_token');
  });

  it('aggiorna con sostituzione completa (PUT), ripristinando un evento cancellato a mano', async () => {
    const service = fake();
    const p = provider(service);
    await p.execute(write('create'));
    const eventId = calendarEventId(DEADLINE);
    service.deleteManually(eventId);
    await p.execute(write('update', desired(DEADLINE, { dueOn: '2026-12-05' })));
    const [update] = service.requestsTo('update');
    expect(update?.method).toBe('PUT');
    expect(update?.url.searchParams.get('sendUpdates')).toBe('none');
    expect(service.event(eventId)).toMatchObject({ status: 'confirmed', start: { date: '2026-12-05' } });
    const observed = observeCalendarEvent(service.event(eventId));
    expect(observed).not.toBeNull();
  });

  it('annulla (DELETE); già cancellato o inesistente ⇒ riuscito senza effetto', async () => {
    const service = fake();
    const p = provider(service);
    await p.execute(write('create'));
    const eventId = calendarEventId(DEADLINE);
    expect((await p.execute(write('cancel'))).result).toEqual({ eventId, state: 'absent', alreadyAbsent: false });
    expect(service.event(eventId)?.status).toBe('cancelled');
    expect((await p.execute(write('cancel'))).result).toEqual({ eventId, state: 'absent', alreadyAbsent: true });
    const other = desired(OTHER_DEADLINE);
    expect((await p.execute(write('cancel', other))).result).toMatchObject({ alreadyAbsent: true });
  });

  it('identificativo già usato ⇒ EVENT_EXISTS certo, nessun nuovo evento', async () => {
    const service = fake();
    const p = provider(service);
    await p.execute(write('create'));
    const error = await failure(p.execute(write('create')));
    expect(error).toMatchObject({ code: 'EVENT_EXISTS', certain: true });
    expect(service.activeEvents).toHaveLength(1);
  });

  it('aggiornamento di un evento inesistente ⇒ EVENT_NOT_FOUND certo', async () => {
    const error = await failure(provider(fake()).execute(write('update')));
    expect(error).toMatchObject({ code: 'EVENT_NOT_FOUND', certain: true });
  });

  it('invitati, calendario diverso, identificativo non derivato, campi in più: rifiutati prima di qualsiasi richiesta', async () => {
    const service = fake();
    const p = provider(service);
    const base = calendarWritePayload('create', CALENDAR_RESOURCE, desired());
    const cases: JsonObject[] = [
      { ...base, attendees: ['cliente@example.com'] },
      { ...base, calendarId: 'primary' },
      { ...base, eventId: calendarEventId(OTHER_DEADLINE) },
      { ...base, sendUpdates: 'all' },
      { ...base, start: '2026-12-03', end: '2026-12-02' },
    ];
    for (const payload of cases) {
      expect(await failure(p.execute(request('calendar.event.create', payload)))).toMatchObject({ code: 'REQUEST_REJECTED', certain: true });
    }
    expect(await failure(p.execute(request('calendar.event.cancel', { ...calendarWritePayload('cancel', CALENDAR_RESOURCE, desired()), attendees: ['a@b.it'] })))).toMatchObject({ code: 'REQUEST_REJECTED' });
    expect(await failure(p.execute(request('calendar.calendars.delete', {})))).toMatchObject({ code: 'REQUEST_REJECTED' });
    expect(service.requests).toHaveLength(0);
  });

  it('timeout dopo l\'effetto ⇒ TIMEOUT incerto (l\'evento c\'è); rete caduta dopo l\'effetto ⇒ NETWORK incerto', async () => {
    const service = fake();
    const p = provider(service);
    service.script({ on: 'insert', kind: 'effect_then_hang' });
    expect(await failure(p.execute(write('create')))).toMatchObject({ code: 'TIMEOUT', certain: false });
    expect(service.activeEvents).toHaveLength(1);
    service.script({ on: 'update', kind: 'effect_then_network' });
    expect(await failure(p.execute(write('update', desired(DEADLINE, { title: 'Nuovo' }))))).toMatchObject({ code: 'NETWORK', certain: false });
    expect(service.event(calendarEventId(DEADLINE))?.summary).toBe('Nuovo');
  });

  it('5xx su una scrittura ⇒ incerto; su una lettura ⇒ certo', async () => {
    const service = fake();
    const p = provider(service);
    service.script({ on: 'insert', kind: 'status', status: 503 });
    expect(await failure(p.execute(write('create')))).toMatchObject({ code: 'SERVER_ERROR', certain: false });
    service.script({ on: 'list', kind: 'status', status: 500 });
    expect(await failure(p.execute(list()))).toMatchObject({ code: 'SERVER_ERROR', certain: true });
  });

  it('limiti: 429 e 403 rateLimitExceeded ⇒ RATE_LIMITED certo con l\'attesa chiesta', async () => {
    const service = fake();
    const p = provider(service);
    service.script({ on: 'insert', kind: 'status', status: 429, retryAfter: '12', reason: 'rateLimitExceeded' });
    expect(await failure(p.execute(write('create')))).toMatchObject({ code: 'RATE_LIMITED', certain: true, retryAfterSeconds: 12 });
    service.script({ on: 'insert', kind: 'status', status: 403, reason: 'userRateLimitExceeded' });
    expect(await failure(p.execute(write('create')))).toMatchObject({ code: 'RATE_LIMITED', certain: true, retryAfterSeconds: null });
    service.script({ on: 'insert', kind: 'status', status: 403, reason: 'forbiddenForNonOrganizer' });
    expect(await failure(p.execute(write('create')))).toMatchObject({ code: 'FORBIDDEN', certain: true });
    expect(service.activeEvents).toHaveLength(0);
  });

  it('conto delle richieste: oltre il tetto risponde RATE_LIMITED senza chiamare il servizio', async () => {
    const service = fake();
    let now = Date.parse('2026-11-14T08:00:00Z');
    const p = provider(service, { requestsPerMinute: 2, now: () => now });
    await p.execute(list());
    await p.execute(list());
    const before = service.requests.length;
    const error = await failure(p.execute(list()));
    expect(error).toMatchObject({ code: 'RATE_LIMITED', certain: true });
    expect(error.retryAfterSeconds).toBeGreaterThan(0);
    expect(service.requests).toHaveLength(before);
    now += 60_000;
    await expect(p.execute(list())).resolves.toBeDefined();
  });
});

describe('GoogleCalendarProvider: letture', () => {
  it('elenco con eventi cancellati, finestra, pagine e soli campi usati', async () => {
    const service = fake();
    const p = provider(service);
    await p.execute(write('create'));
    await p.execute(write('create', desired(OTHER_DEADLINE, { dueOn: '2026-11-20' })));
    service.deleteManually(calendarEventId(OTHER_DEADLINE));
    const first = parseCalendarEventsPage((await p.execute(list({ limit: 1 }))).result);
    expect(first?.events).toHaveLength(1);
    expect(first?.nextPageToken).toBe('1');
    const second = parseCalendarEventsPage((await p.execute(list({ limit: 1, pageToken: '1' }))).result);
    expect(second?.events[0]).toMatchObject({ status: 'cancelled' });
    const [request0] = service.requestsTo('list');
    expect(request0?.url.searchParams.get('showDeleted')).toBe('true');
    expect(request0?.url.searchParams.get('singleEvents')).toBe('true');
    expect(request0?.url.searchParams.get('timeMin')).toBe('2026-11-01T00:00:00Z');
    expect(request0?.url.searchParams.get('fields')).toContain('extendedProperties(private)');
    const created = first?.events[0];
    expect(created).toMatchObject({ eventId: calendarEventId(DEADLINE), deadlineRef: DEADLINE, transparency: 'transparent', attendeeCount: 0 });
    // fuori finestra: nessun evento
    const empty = parseCalendarEventsPage((await p.execute(list({ from: '2027-02-01', to: '2027-03-01' }))).result);
    expect(empty?.events).toEqual([]);
  });

  it('lettura per identificativo: trovato, cancellato, inesistente', async () => {
    const service = fake();
    const p = provider(service);
    const eventId = calendarEventId(DEADLINE);
    expect(parseCalendarEventLookup((await p.execute(get(eventId))).result)).toEqual({ found: false, event: null });
    await p.execute(write('create'));
    const found = parseCalendarEventLookup((await p.execute(get(eventId))).result);
    expect(found?.found).toBe(true);
    expect(found?.event && eventFingerprint(desired())).toBeTruthy();
    service.deleteManually(eventId);
    expect(parseCalendarEventLookup((await p.execute(get(eventId))).result)?.event?.status).toBe('cancelled');
  });

  it('calendario sparito ⇒ CALENDAR_NOT_FOUND; finestra o pagina non valide ⇒ rifiuto prima della richiesta', async () => {
    const service = fake();
    const p = provider(service);
    service.calendars.delete(CREDENTIALS.calendarId);
    expect(await failure(p.execute(list()))).toMatchObject({ code: 'CALENDAR_NOT_FOUND', certain: true });
    const before = service.requests.length;
    expect(await failure(p.execute(list({ from: '2026-12-01', to: '2026-11-01' })))).toMatchObject({ code: 'REQUEST_REJECTED' });
    expect(await failure(p.execute(list({ limit: 101 })))).toMatchObject({ code: 'REQUEST_REJECTED' });
    expect(await failure(p.execute(list({ pageToken: 'a b' })))).toMatchObject({ code: 'REQUEST_REJECTED' });
    expect(service.requests).toHaveLength(before);
  });

  it('risposta con forma inattesa ⇒ RESPONSE_INVALID', async () => {
    const service = fake();
    service.script({ on: 'list', kind: 'status', status: 200, body: { items: 'non un elenco' } });
    expect(await failure(provider(service).execute(list()))).toMatchObject({ code: 'RESPONSE_INVALID' });
  });
});

describe('GoogleCalendarProvider: credenziali e segreti', () => {
  it('non configurato ⇒ NOT_CONFIGURED senza richieste', async () => {
    const service = fake();
    const p = provider(service, { configured: false });
    expect(p.configured).toBe(false);
    expect(await failure(p.execute(write('create')))).toMatchObject({ code: 'NOT_CONFIGURED', certain: true });
    expect(service.requests).toHaveLength(0);
  });

  it('token revocato ⇒ UNAUTHORIZED certo, nessuna scrittura; client errato ⇒ UNAUTHORIZED', async () => {
    const service = fake();
    service.revoked = true;
    const error = await failure(provider(service).execute(write('create')));
    expect(error).toMatchObject({ code: 'UNAUTHORIZED', certain: true });
    expect(error.message).toContain('pnpm calendar:setup');
    expect(service.writeRequests).toHaveLength(0);
    const wrong = new GoogleCalendarProvider({ credentials: { ...CREDENTIALS, clientSecret: 'altro' }, fetch: service.fetch });
    expect(await failure(wrong.execute(list()))).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('token d\'accesso scaduto lato servizio ⇒ rinnovo e un solo nuovo tentativo', async () => {
    const service = fake();
    const p = provider(service);
    await p.execute(list());
    service.expireAccessTokens();
    await p.execute(write('create'));
    expect(service.requestsTo('token')).toHaveLength(2);
    expect(service.requestsTo('insert')).toHaveLength(2);
    expect(service.activeEvents).toHaveLength(1);
  });

  it('consenso più largo di calendar.app.created ⇒ FORBIDDEN, nessuna richiesta al calendario', async () => {
    const service = fake();
    service.scope = `${CALENDAR_APP_CREATED_SCOPE} https://www.googleapis.com/auth/calendar`;
    expect(await failure(provider(service).execute(list()))).toMatchObject({ code: 'FORBIDDEN' });
    expect(service.requestsTo('list')).toHaveLength(0);
  });

  it('nessun segreto né identificativo vero del calendario in errori, risultati e prove', async () => {
    const service = fake();
    const p = provider(service);
    const outputs: unknown[] = [];
    outputs.push(await p.execute(write('create')));
    outputs.push(await p.execute(list()));
    outputs.push(await p.verify(write('create')));
    for (const behaviour of [
      { on: 'insert' as const, kind: 'status' as const, status: 400, body: { error: { message: `bad ${CREDENTIALS.calendarId}` } } },
      { on: 'insert' as const, kind: 'network' as const },
      { on: 'insert' as const, kind: 'status' as const, status: 500 },
    ]) {
      service.script(behaviour);
      outputs.push((await failure(p.execute(write('create', desired(OTHER_DEADLINE))))).message);
    }
    service.revoked = true;
    service.expireAccessTokens();
    outputs.push((await failure(p.execute(list()))).message);
    for (const output of outputs) noSecrets(output);
    for (const token of service.accessTokens) for (const output of outputs) expect(JSON.stringify(output)).not.toContain(token);
  });
});

describe('GoogleCalendarProvider: verifica con prova (riconciliazione)', () => {
  it('creazione: evento presente ⇒ found; assente ⇒ absent; di un\'altra scadenza ⇒ inconclusive', async () => {
    const service = fake();
    const p = provider(service);
    expect(await p.verify(write('create'))).toMatchObject({ status: 'absent', evidence: { eventFound: false } });
    await p.execute(write('create'));
    const found = await p.verify(write('create'));
    expect(found).toMatchObject({ status: 'found', remoteOperationId: calendarEventId(DEADLINE), evidence: { eventFound: true, deadlineRefMatches: true } });
    expect(JSON.stringify(found.evidence)).not.toContain('Incasso');
    const foreign = desired(OTHER_DEADLINE);
    service.put({ id: foreign.eventId, status: 'confirmed', summary: 'Mio', start: { date: '2026-12-01' }, end: { date: '2026-12-02' } });
    expect(await p.verify(write('create', foreign))).toMatchObject({ status: 'inconclusive' });
  });

  it('aggiornamento: contenuto uguale al payload ⇒ found, diverso ⇒ absent', async () => {
    const service = fake();
    const p = provider(service);
    await p.execute(write('create'));
    const changed = desired(DEADLINE, { title: 'Titolo nuovo' });
    expect(await p.verify(write('update', changed))).toMatchObject({ status: 'absent' });
    await p.execute(write('update', changed));
    expect(await p.verify(write('update', changed))).toMatchObject({ status: 'found' });
  });

  it('annullamento: cancellato o inesistente ⇒ found; ancora attivo ⇒ absent', async () => {
    const service = fake();
    const p = provider(service);
    expect(await p.verify(write('cancel'))).toMatchObject({ status: 'found' });
    await p.execute(write('create'));
    expect(await p.verify(write('cancel'))).toMatchObject({ status: 'absent' });
    await p.execute(write('cancel'));
    expect(await p.verify(write('cancel'))).toMatchObject({ status: 'found' });
  });

  it('lettura non riuscita durante la verifica ⇒ errore (il Gateway la tratta come inconcludente)', async () => {
    const service = fake();
    service.script({ on: 'get', kind: 'network' });
    await expect(provider(service).verify(write('create'))).rejects.toBeInstanceOf(ProviderError);
  });
});

describe('GoogleCalendarProvider: richiesta mai partita (puntata 112)', () => {
  it('scrittura con la connessione mai aperta ⇒ NOT_SENT certo, nessun evento; lettura ⇒ NOT_SENT certo', async () => {
    const service = fake();
    const p = provider(service);
    service.script({ on: 'insert', kind: 'not_sent' });
    const error = await failure(p.execute(write('create')));
    expect(error).toMatchObject({ code: 'NOT_SENT', certain: true });
    expect(error.message).toBe('Calendario non raggiunto: la richiesta non è partita (nessuna modifica).');
    noSecrets(error.message);
    expect(service.activeEvents).toHaveLength(0);
    service.script({ on: 'list', kind: 'not_sent', code: 'ECONNREFUSED' });
    expect(await failure(p.execute(list()))).toMatchObject({ code: 'NOT_SENT', certain: true });
  });

  it('rete senza una causa certa sulla scrittura ⇒ NETWORK incerto, come prima', async () => {
    const service = fake();
    service.script({ on: 'insert', kind: 'network' });
    expect(await failure(provider(service).execute(write('create')))).toMatchObject({ code: 'NETWORK', certain: false });
  });
});
