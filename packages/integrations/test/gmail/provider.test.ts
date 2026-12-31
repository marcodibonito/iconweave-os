import { MAIL_RESOURCE, mailListPayload } from '@iconweave/contracts';
import type { JsonObject } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import {
  GMAIL_READONLY_SCOPE,
  GmailProvider,
  gmailQuery,
  parseGmailAttachment,
  parseGmailPage,
  ProviderError,
  type ProviderRequest,
} from '../../src/index.js';
import { f24Pdf, FakeGmail } from '../../src/testing/index.js';

// Fornitore Gmail contro il servizio finto (fetch iniettato): nessuna rete, nessun servizio vero di Google.

const CREDENTIALS = {
  clientId: 'client-FINTO-123.apps.googleusercontent.com',
  clientSecret: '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E',
  refreshToken: '1//FINTO-aggiornamento-NON-DEVE-USCIRE',
  mailbox: 'casella-finta@ideaware.example',
};

const AFTER = Date.parse('2026-11-01T00:00:00Z') / 1000;
const BEFORE = Date.parse('2026-11-13T08:00:00Z') / 1000;

const fake = () => new FakeGmail(CREDENTIALS);
const provider = (service: FakeGmail, options: { configured?: boolean; unitsPerMinute?: number; now?: () => number } = {}) =>
  new GmailProvider({
    credentials: options.configured === false ? null : CREDENTIALS,
    fetch: service.fetch,
    timeoutMs: 300,
    ...(options.unitsPerMinute ? { unitsPerMinute: options.unitsPerMinute } : {}),
    ...(options.now ? { now: options.now } : {}),
  });

const list = (fields: Partial<Record<string, unknown>> = {}): ProviderRequest => ({
  organizationId: '00000000-0000-4000-8000-000000000001',
  operationType: 'mail.messages.list',
  payload: { ...mailListPayload({ purpose: 'leads', after: AFTER, before: BEFORE, pageToken: null, limit: 50 }), ...fields } as JsonObject,
  idempotencyKey: null,
  ledgerId: null,
});

const attachment = (messageId: string, attachmentId: string): ProviderRequest => ({
  organizationId: '00000000-0000-4000-8000-000000000001',
  operationType: 'mail.attachment.get',
  payload: { mailbox: MAIL_RESOURCE, messageId, attachmentId },
  idempotencyKey: null,
  ledgerId: null,
});

async function failure(promise: Promise<unknown>): Promise<ProviderError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProviderError) return error;
    throw error;
  }
  throw new Error('Doveva fallire');
}

function noSecrets(text: string, service?: FakeGmail) {
  for (const value of [CREDENTIALS.clientSecret, CREDENTIALS.refreshToken, CREDENTIALS.mailbox, ...(service?.accessTokens ?? [])]) {
    expect(text).not.toContain(value);
  }
}

const message = (id: string, fields: Partial<Parameters<FakeGmail['put']>[0]> = {}) => ({
  id,
  receivedAt: '2026-11-10T09:00:00Z',
  from: 'Mario Rossi <mario@cliente.example>',
  subject: 'Richiesta di preventivo',
  snippet: 'Buongiorno, vorrei un preventivo per il sito',
  body: 'CORPO COMPLETO CHE NON DEVE ARRIVARE',
  ...fields,
});

describe('fornitore Gmail: lettura dei messaggi', () => {
  it('rinnova il token, verifica la casella, elenca la posta in arrivo con la finestra in secondi e legge le intestazioni', async () => {
    const service = fake().put(
      message('m1', { headers: { 'List-Unsubscribe': '<mailto:x@y.it>', 'X-Altro': 'non usato' } }),
      message('m2', { receivedAt: '2026-10-01T00:00:00Z' }),
      message('m3', { labelIds: ['SENT'] }),
    );
    const { result, costCents } = await provider(service).execute(list());
    expect(costCents).toBe(0);
    const [token, profile, listed, got] = service.requests;
    expect(token?.form?.get('grant_type')).toBe('refresh_token');
    expect(token?.form?.get('refresh_token')).toBe(CREDENTIALS.refreshToken);
    expect(profile?.endpoint).toBe('profile');
    expect(listed?.url.searchParams.get('labelIds')).toBe('INBOX');
    expect(listed?.url.searchParams.get('q')).toBe(`after:${AFTER} before:${BEFORE}`);
    expect(listed?.url.searchParams.get('maxResults')).toBe('50');
    expect(listed?.url.searchParams.get('includeSpamTrash')).toBe('false');
    expect(got?.url.searchParams.get('format')).toBe('metadata');
    expect(got?.url.searchParams.getAll('metadataHeaders')).toEqual([
      'From',
      'Subject',
      'Date',
      'List-Unsubscribe',
      'List-Id',
      'Precedence',
      'Auto-Submitted',
    ]);
    expect(service.requests.every((r) => r.method === 'GET' || r.endpoint === 'token')).toBe(true);

    const page = parseGmailPage(result);
    expect(page).toMatchObject({ nextPageToken: null, vanished: 0 });
    expect(page?.messages).toEqual([
      {
        id: 'm1',
        threadId: 'm1',
        internalDate: String(Date.parse('2026-11-10T09:00:00Z')),
        labelIds: ['INBOX', 'UNREAD'],
        headers: {
          from: 'Mario Rossi <mario@cliente.example>',
          subject: 'Richiesta di preventivo',
          date: 'Tue, 10 Nov 2026 09:00:00 GMT',
          listUnsubscribe: '<mailto:x@y.it>',
          listId: null,
          precedence: null,
          autoSubmitted: null,
        },
        snippet: 'Buongiorno, vorrei un preventivo per il sito',
        attachments: [],
      },
    ]);
    // nessun corpo: solo i campi usati
    expect(JSON.stringify(result)).not.toContain('CORPO COMPLETO');
    noSecrets(JSON.stringify(result), service);
  });

  it('pagine: il token della pagina successiva passa avanti; il token d\'accesso si riusa', async () => {
    const service = fake();
    for (let i = 0; i < 5; i++) service.put(message(`p${i}`, { receivedAt: `2026-11-0${i + 2}T09:00:00Z` }));
    const gmail = provider(service);
    const first = parseGmailPage((await gmail.execute(list({ limit: 2 }))).result);
    expect(first?.messages.map((m) => m.id)).toEqual(['p4', 'p3']);
    expect(first?.nextPageToken).toBe('2');
    const second = parseGmailPage((await gmail.execute(list({ limit: 2, pageToken: '2' }))).result);
    expect(second?.messages.map((m) => m.id)).toEqual(['p2', 'p1']);
    expect(service.requestsTo('token')).toHaveLength(1);
    expect(service.requestsTo('profile')).toHaveLength(1);
  });

  it('F24: ricerca stretta (allegato PDF, «f24» nell\'oggetto o nel nome), formato completo senza contenuto, allegati elencati', async () => {
    const pdf = f24Pdf({ amount: '10,00' });
    const service = fake().put(
      message('f1', { subject: 'Modello F24 novembre', attachments: [{ filename: 'modello.pdf', mimeType: 'application/pdf', data: pdf }] }),
      message('f2', { subject: 'Fattura', attachments: [{ filename: 'fattura.pdf', mimeType: 'application/pdf', data: pdf }] }),
    );
    const { result } = await provider(service).execute(list({ purpose: 'f24' }));
    const listed = service.requestsTo('list')[0];
    expect(listed?.url.searchParams.get('q')).toBe(
      `after:${AFTER} before:${BEFORE} has:attachment filename:pdf {subject:f24 filename:f24}`,
    );
    const got = service.requestsTo('get')[0];
    expect(got?.url.searchParams.get('format')).toBe('full');
    expect(got?.url.searchParams.get('fields')).not.toContain('body/data');
    const page = parseGmailPage(result);
    expect(page?.messages.map((m) => m.id)).toEqual(['f1']);
    expect(page?.messages[0]?.attachments).toEqual([
      { partId: '1', filename: 'modello.pdf', mimeType: 'application/pdf', size: pdf.length, attachmentId: 'ANGjdJ_f1_0' },
    ]);
    expect(page?.messages[0]?.snippet).toBeNull();
  });

  it('messaggio sparito tra elenco e lettura: contato, non un errore', async () => {
    const service = fake().put(message('v1'), message('v2'));
    service.script({ on: 'get', kind: 'before', before: () => service.remove('v1') });
    service.script({ on: 'get', kind: 'status', status: 404, body: { error: { code: 404, errors: [{ reason: 'notFound' }] } } });
    const page = parseGmailPage((await provider(service).execute(list())).result);
    expect(page?.vanished).toBe(1);
  });
});

describe('fornitore Gmail: allegati', () => {
  it('scarica un allegato in base64url; nessun altro campo', async () => {
    const pdf = f24Pdf({ amount: '10,00' });
    const service = fake().put(message('a1', { attachments: [{ filename: 'F24.pdf', mimeType: 'application/pdf', data: pdf }] }));
    const { result } = await provider(service).execute(attachment('a1', 'ANGjdJ_a1_0'));
    expect(parseGmailAttachment(result)?.equals(pdf)).toBe(true);
    expect(service.requestsTo('attachment')[0]?.url.searchParams.get('fields')).toBe('size,data');
  });

  it('identificativi controllati prima di ogni richiesta', async () => {
    const service = fake();
    expect((await failure(provider(service).execute(attachment('../profile', 'x')))).code).toBe('REQUEST_REJECTED');
    expect((await failure(provider(service).execute(attachment('a1', 'x/../y')))).code).toBe('REQUEST_REJECTED');
    expect(service.requests).toHaveLength(0);
  });
});

describe('fornitore Gmail: richieste rifiutate prima della rete', () => {
  it('payload: casella vera, campi in più, ricerca libera, scopo inventato, finestra rovesciata, oltre 100', async () => {
    const service = fake();
    const gmail = provider(service);
    for (const fields of [
      { mailbox: CREDENTIALS.mailbox },
      { q: 'in:sent' },
      { purpose: 'tutto' },
      { after: BEFORE, before: AFTER },
      { limit: 101 },
      { pageToken: 'a b' },
    ]) {
      expect((await failure(gmail.execute(list(fields)))).code, JSON.stringify(fields)).toBe('REQUEST_REJECTED');
    }
    expect((await failure(gmail.execute({ ...list(), operationType: 'mail.message.send' }))).code).toBe('REQUEST_REJECTED');
    expect(service.requests).toHaveLength(0);
  });

  it('non configurato: nessuna richiesta', async () => {
    const service = fake();
    const error = await failure(provider(service, { configured: false }).execute(list()));
    expect(error.code).toBe('NOT_CONFIGURED');
    expect(error.certain).toBe(true);
    expect(service.requests).toHaveLength(0);
    expect(new GmailProvider({ credentials: { ...CREDENTIALS, refreshToken: ' ' } }).configured).toBe(false);
  });

  it('sa solo leggere: nessuna operazione di invio, modifica o cancellazione', () => {
    expect(provider(fake()).operations).toEqual(['mail.messages.list', 'mail.attachment.get']);
  });

  it('limite di utilizzo: senza unità sufficienti nessuna richiesta parte e si indica l\'attesa', async () => {
    let now = 0;
    const service = fake().put(message('l1'));
    const gmail = provider(service, { unitsPerMinute: 1100, now: () => now });
    await gmail.execute(list({ limit: 50 })); // 5 + 50×20 + 1 = 1006 unità
    const before = service.requests.length;
    const limited = await failure(gmail.execute(list({ limit: 50 })));
    expect(limited).toMatchObject({ code: 'RATE_LIMITED', certain: true });
    expect(limited.retryAfterSeconds).toBeGreaterThan(40);
    expect(service.requests).toHaveLength(before);
    now += 60_000;
    await expect(gmail.execute(list({ limit: 50 }))).resolves.toBeDefined();
  });
});

describe('fornitore Gmail: errori del servizio', () => {
  it('token di aggiornamento rifiutato (scaduto, revocato): UNAUTHORIZED con un messaggio chiaro e senza segreti', async () => {
    const service = fake();
    service.revoked = true;
    const error = await failure(provider(service).execute(list()));
    expect(error.code).toBe('UNAUTHORIZED');
    expect(error.message).toMatch(/pnpm mail:setup/);
    noSecrets(error.message, service);
    expect(service.requestsTo('list')).toHaveLength(0);
  });

  it('client errato: UNAUTHORIZED che indica le variabili da controllare', async () => {
    const service = new FakeGmail({ ...CREDENTIALS, clientSecret: 'altro' });
    const error = await failure(provider(service).execute(list()));
    expect(error).toMatchObject({ code: 'UNAUTHORIZED' });
    expect(error.message).toMatch(/GMAIL_CLIENT_ID e GMAIL_CLIENT_SECRET/);
    noSecrets(error.message, service);
  });

  it('consenso più largo della sola lettura: rifiutato', async () => {
    const service = fake();
    service.scope = `${GMAIL_READONLY_SCOPE} https://www.googleapis.com/auth/gmail.send`;
    expect((await failure(provider(service).execute(list()))).code).toBe('FORBIDDEN');
    expect(service.requestsTo('list')).toHaveLength(0);
  });

  it('casella diversa da quella configurata: nessun messaggio letto', async () => {
    const service = fake().put(message('x1'));
    service.profileAddress = 'altra@ideaware.example';
    const error = await failure(provider(service).execute(list()));
    expect(error.code).toBe('MAILBOX_MISMATCH');
    noSecrets(error.message, service);
    expect(service.requestsTo('list')).toHaveLength(0);
  });

  it("token d'accesso scaduto lato servizio: rinnovo e un solo nuovo tentativo", async () => {
    const service = fake().put(message('r1'));
    const gmail = provider(service);
    await gmail.execute(list());
    service.expireAccessTokens();
    await gmail.execute(list());
    expect(service.requestsTo('token')).toHaveLength(2);
  });

  it('limiti: 429 e 403 con motivo di quota ⇒ RATE_LIMITED con l\'attesa chiesta; 403 di dominio ⇒ FORBIDDEN', async () => {
    const quota = (reason: string) => ({ error: { code: 403, errors: [{ reason }] } });
    const cases: [Parameters<FakeGmail['script']>[0], string, number | null][] = [
      { on: 'list', kind: 'status', status: 429, retryAfter: '7' },
      { on: 'list', kind: 'status', status: 403, body: quota('userRateLimitExceeded') },
      { on: 'list', kind: 'status', status: 403, body: quota('domainPolicy') },
      { on: 'list', kind: 'status', status: 503 },
      { on: 'list', kind: 'status', status: 400 },
    ].map((behaviour, i) => [behaviour as Parameters<FakeGmail['script']>[0], ['RATE_LIMITED', 'RATE_LIMITED', 'FORBIDDEN', 'SERVER_ERROR', 'REQUEST_REJECTED'][i] as string, i === 0 ? 7 : null]);
    for (const [behaviour, code, wait] of cases) {
      const service = fake().script(behaviour);
      const error = await failure(provider(service).execute(list()));
      expect(error.code, code).toBe(code);
      expect(error.retryAfterSeconds).toBe(wait);
      expect(error.certain).toBe(true);
    }
  });

  it('rete e tempo massimo', async () => {
    expect((await failure(provider(fake().script({ on: 'list', kind: 'network' })).execute(list()))).code).toBe('NETWORK');
    expect((await failure(provider(fake().script({ on: 'list', kind: 'hang' })).execute(list()))).code).toBe('TIMEOUT');
  });

  it('risposte con forma inattesa', async () => {
    const service = fake().script({ on: 'list', kind: 'status', status: 200, body: { messages: [{ id: '../x' }] } });
    expect((await failure(provider(service).execute(list()))).code).toBe('RESPONSE_INVALID');
  });

  it('elenco: chiede anche la stima dei risultati, così la risposta non resta vuota', async () => {
    const service = fake();
    await provider(service).execute(list());
    expect(service.requestsTo('list')[0]?.url.searchParams.get('fields')).toBe('messages(id),nextPageToken,resultSizeEstimate');
  });

  it('elenco con corpo vuoto o di soli spazi alla prima pagina: pagina senza messaggi e senza successiva, non un errore', async () => {
    for (const body of ['', '  \n\t ']) {
      const service = fake().put(message('e1')).script({ on: 'list', kind: 'raw', status: 200, body });
      const page = parseGmailPage((await provider(service).execute(list())).result);
      expect(page, JSON.stringify(body)).toEqual({ messages: [], nextPageToken: null, vanished: 0 });
      expect(service.requestsTo('get')).toHaveLength(0);
    }
    // Il Gmail finto può rispondere così da sé a ogni ricerca senza risultati.
    const service = fake();
    service.emptyListBody = true;
    expect(parseGmailPage((await provider(service).execute(list({ purpose: 'f24' }))).result)).toEqual({
      messages: [],
      nextPageToken: null,
      vanished: 0,
    });
  });

  it('corpo vuoto su messaggio, allegato, profilo o rinnovo del token: resta RESPONSE_INVALID, con la sola lunghezza', async () => {
    const cases: Parameters<FakeGmail['script']>[0][] = [
      { on: 'get', kind: 'raw', status: 200, body: '' },
      { on: 'profile', kind: 'raw', status: 200, body: '' },
      { on: 'token', kind: 'raw', status: 200, body: '' },
    ];
    for (const behaviour of cases) {
      const service = fake().put(message('b1')).script(behaviour);
      const error = await failure(provider(service).execute(list()));
      expect(error.code, behaviour.on).toBe('RESPONSE_INVALID');
      expect(error.message, behaviour.on).toBe('Risposta di Gmail non leggibile (0 caratteri).');
    }
    const pdf = f24Pdf({ amount: '10,00' });
    const service = fake()
      .put(message('a1', { attachments: [{ filename: 'F24.pdf', mimeType: 'application/pdf', data: pdf }] }))
      .script({ on: 'attachment', kind: 'raw', status: 200, body: '' });
    const error = await failure(provider(service).execute(attachment('a1', 'ANGjdJ_a1_0')));
    expect(error).toMatchObject({ code: 'RESPONSE_INVALID', message: 'Risposta di Gmail non leggibile (0 caratteri).' });
  });

  it('corpo non leggibile: il messaggio riporta la lunghezza, mai il contenuto', async () => {
    const service = fake().script({ on: 'list', kind: 'raw', status: 200, body: '<html>SEGRETO-pagina</html>' });
    const error = await failure(provider(service).execute(list()));
    expect(error.code).toBe('RESPONSE_INVALID');
    expect(error.message).toBe('Risposta di Gmail non leggibile (27 caratteri).');
    expect(error.message).not.toContain('SEGRETO');
  });
});

describe('ricerca', () => {
  it('costruita dal fornitore, mai dal payload', () => {
    expect(gmailQuery({ purpose: 'leads', after: 1, before: 2 })).toBe('after:1 before:2');
    expect(gmailQuery({ purpose: 'f24', after: 1, before: 2 })).toBe('after:1 before:2 has:attachment filename:pdf {subject:f24 filename:f24}');
  });
});

describe('GmailProvider: richiesta mai partita (puntata 112)', () => {
  it('lettura con la connessione mai aperta ⇒ NOT_SENT certo; senza causa certa ⇒ NETWORK certo come prima', async () => {
    const error = await failure(provider(fake().script({ on: 'list', kind: 'not_sent' })).execute(list()));
    expect(error).toMatchObject({ code: 'NOT_SENT', certain: true });
    noSecrets(error.message);
    expect(await failure(provider(fake().script({ on: 'list', kind: 'network' })).execute(list()))).toMatchObject({ code: 'NETWORK', certain: true });
  });
});
