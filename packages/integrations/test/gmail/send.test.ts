import { outboundMailPayload } from '@iconweave/contracts';
import type { JsonObject } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import {
  composeMessage,
  encodeSubject,
  GmailSendProvider,
  idTokenEmail,
  MessageCompositionError,
  GMAIL_SEND_VERIFY_MAX_MESSAGES,
  outboundMarker,
  ProviderError,
  type ProviderRequest,
  rfc5322Date,
  toRaw,
} from '../../src/index.js';
import { FakeGmail, fakeIdToken } from '../../src/testing/index.js';

// Invio di Gmail: composizione RFC 5322 (pura) e fornitore d'invio contro il servizio finto. Nessuna rete.

const KEY = 'a'.repeat(64);
const OTHER_KEY = 'b'.repeat(64);
const MAILBOX = 'casella-finta@ideaware.example';
const CREDENTIALS = {
  clientId: 'client-FINTO-123.apps.googleusercontent.com',
  clientSecret: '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E',
  refreshToken: '1//FINTO-lettura-NON-DEVE-USCIRE',
  mailbox: MAILBOX,
};
const SEND_CREDENTIALS = { ...CREDENTIALS, refreshToken: '1//FINTO-invio-NON-DEVE-USCIRE' };

const base = {
  from: MAILBOX,
  to: 'cliente@rossi.example',
  subject: 'Offerta',
  body: 'Buongiorno,\nin allegato nulla.\n',
  date: new Date('2026-11-15T09:05:03.000Z'),
  marker: outboundMarker(KEY),
};

/** Intestazioni del messaggio composto (ripiegature unite) e testo decodificato. */
function parse(message: string) {
  const [head = '', encoded = ''] = message.split('\r\n\r\n');
  const headers: Record<string, string> = {};
  let current = '';
  for (const line of head.split('\r\n')) {
    if (line.startsWith(' ')) headers[current] += line.slice(1);
    else {
      const colon = line.indexOf(':');
      current = line.slice(0, colon);
      headers[current] = line.slice(colon + 2);
    }
  }
  return { headers, body: Buffer.from(encoded.replace(/\r\n/g, ''), 'base64').toString('utf8'), head };
}

/** Decodifica delle parole RFC 2047 (solo B, UTF-8), come un programma di posta. */
const decodeWords = (value: string) =>
  Buffer.concat([...value.matchAll(/=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/g)].map((m) => Buffer.from(m[1] as string, 'base64'))).toString('utf8');

describe('composizione RFC 5322', () => {
  it('intestazioni nell’ordine, CRLF ovunque, testo in base64 UTF-8 a righe di 76', () => {
    const message = composeMessage(base);
    expect(message).not.toMatch(/[^\r]\n/);
    const { headers, body, head } = parse(message);
    expect(head.split('\r\n').map((l) => l.split(':')[0])).toEqual([
      'From',
      'To',
      'Subject',
      'Date',
      'X-Iconweave-Action',
      'MIME-Version',
      'Content-Type',
      'Content-Transfer-Encoding',
    ]);
    expect(headers).toMatchObject({
      From: MAILBOX,
      To: 'cliente@rossi.example',
      Subject: 'Offerta',
      Date: 'Sun, 15 Nov 2026 09:05:03 +0000',
      'MIME-Version': '1.0',
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Transfer-Encoding': 'base64',
    });
    // nessun Message-ID nostro: Gmail lo assegna comunque (osservato sul vero il 16/11/2026)
    expect(headers['Message-ID']).toBeUndefined();
    expect(headers['X-Iconweave-Action']).toBe(outboundMarker(KEY));
    expect(body).toBe('Buongiorno,\r\nin allegato nulla.\r\n');
    for (const line of message.split('\r\n')) expect(line.length).toBeLessThanOrEqual(78);
    expect(toRaw(message)).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('contrassegno deterministico dalla chiave: stessa azione ⇒ stesso, azione diversa ⇒ diverso', () => {
    expect(outboundMarker(KEY)).toMatch(/^[0-9a-f]{40}$/);
    expect(outboundMarker(KEY)).toBe(outboundMarker(KEY));
    expect(outboundMarker(KEY)).not.toBe(outboundMarker(OTHER_KEY));
    expect(() => outboundMarker('non-una-chiave')).toThrow(MessageCompositionError);
    expect(() => composeMessage({ ...base, marker: 'x' })).toThrow(MessageCompositionError);
  });

  it('oggetto non ASCII: parole RFC 2047 di al più 75 caratteri, mai un carattere spezzato', () => {
    const subject = 'Città, perché il sollecito è arrivato? 😀 Grazie — Ideaware ' + 'àèìòù'.repeat(12);
    const encoded = encodeSubject(subject);
    for (const word of encoded.split('\r\n ')) {
      expect(word).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
      expect(word.length).toBeLessThanOrEqual(75);
      // ogni parola si decodifica da sola in UTF-8 valido
      const bytes = Buffer.from(word.slice(10, -2), 'base64');
      expect(Buffer.from(bytes.toString('utf8'), 'utf8').equals(bytes)).toBe(true);
    }
    expect(decodeWords(encoded)).toBe(subject);
    const { head } = parse(composeMessage({ ...base, subject }));
    for (const line of head.split('\r\n')) expect(line.length).toBeLessThanOrEqual(76);
  });

  it('oggetto ASCII lungo o che sembra già codificato ⇒ codificato e ripiegato', () => {
    const long = 'Promemoria di pagamento '.repeat(6).trim();
    expect(decodeWords(encodeSubject(long))).toBe(long);
    expect(encodeSubject('=?UTF-8?B?ZmFsc28=?=')).toMatch(/^=\?UTF-8\?B\?/);
    expect(decodeWords(encodeSubject('=?UTF-8?B?ZmFsc28=?='))).toBe('=?UTF-8?B?ZmFsc28=?=');
  });

  it('niente iniezione di intestazioni: a capo e caratteri di controllo rifiutati, indirizzi solo semplici', () => {
    expect(() => composeMessage({ ...base, subject: 'Offerta\r\nBcc: spia@altrove.example' })).toThrow(/oggetto/);
    expect(() => composeMessage({ ...base, subject: 'Offerta\nBcc: spia@altrove.example' })).toThrow(/oggetto/);
    expect(() => composeMessage({ ...base, subject: 'Offerta\u2028Bcc' })).toThrow(/oggetto/);
    expect(() => composeMessage({ ...base, to: 'cliente@rossi.example\r\nBcc: spia@altrove.example' })).toThrow(/Destinatario/);
    expect(() => composeMessage({ ...base, to: 'cliente@rossi.example, spia@altrove.example' })).toThrow(/Destinatario/);
    expect(() => composeMessage({ ...base, to: 'Mario <cliente@rossi.example>' })).toThrow(/Destinatario/);
    expect(() => composeMessage({ ...base, body: 'testo\u0000nascosto' })).toThrow(/testo/);
    // nel testo un «Bcc:» o un markup restano dati: sono nel corpo codificato, non nelle intestazioni
    const { headers, body } = parse(composeMessage({ ...base, body: 'riga\r\nBcc: spia@altrove.example\n<script>' }));
    expect(Object.keys(headers)).not.toContain('Bcc');
    expect(body).toBe('riga\r\nBcc: spia@altrove.example\r\n<script>');
  });

  it('righe lunghe e punti a inizio riga nel testo: nessuna riga oltre i 76 caratteri', () => {
    const message = composeMessage({ ...base, body: `${'x'.repeat(5000)}\n.\n..` });
    for (const line of message.split('\r\n')) expect(line.length).toBeLessThanOrEqual(78);
    expect(parse(message).body).toBe(`${'x'.repeat(5000)}\r\n.\r\n..`);
  });

  it('data RFC 5322 in UTC', () => {
    expect(rfc5322Date(new Date('2026-01-04T23:59:59.999Z'))).toBe('Sun, 04 Jan 2026 23:59:59 +0000');
  });
});

const sendRequest = (fields: Partial<Record<string, unknown>> = {}, key: string | null = KEY): ProviderRequest => ({
  organizationId: '00000000-0000-4000-8000-000000000001',
  operationType: 'mail.message.send',
  payload: { ...outboundMailPayload({ to: 'cliente@rossi.example', subject: 'Città', body: 'Testo' }), ...fields } as JsonObject,
  idempotencyKey: key,
  ledgerId: '00000000-0000-4000-8000-000000000002',
});

const NOW = Date.parse('2026-11-15T09:00:00.000Z');
let clock = NOW;
const service = () => new FakeGmail({ ...CREDENTIALS, sendRefreshToken: SEND_CREDENTIALS.refreshToken }, undefined, undefined, () => clock);
const sender = (fake: FakeGmail, options: { read?: boolean; configured?: boolean; unitsPerMinute?: number } = {}) =>
  new GmailSendProvider({
    credentials: options.configured === false ? null : SEND_CREDENTIALS,
    readCredentials: options.read === false ? null : CREDENTIALS,
    fetch: fake.fetch,
    timeoutMs: 200,
    now: () => clock,
    ...(options.unitsPerMinute ? { unitsPerMinute: options.unitsPerMinute } : {}),
  });

async function failure(promise: Promise<unknown>): Promise<ProviderError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProviderError) return error;
    throw error;
  }
  throw new Error('nessun errore');
}

describe('fornitore d’invio', () => {
  it('invia una volta con il token gmail.send: Gmail assegna il Message-ID, il risultato non ne riporta uno falso', async () => {
    const fake = service();
    const result = await sender(fake).execute(sendRequest());
    expect(fake.sent).toHaveLength(1);
    const sent = fake.sent[0];
    // come sul vero: Message-ID di Gmail, nessuna traccia di un identificativo nostro, contrassegno conservato
    expect(sent?.headers['message-id']).toMatch(/^<CA[^@]+@mail\.gmail\.com>$/);
    expect(sent?.headers['x-google-original-message-id']).toBeUndefined();
    expect(sent?.headers['x-iconweave-action']).toBe(outboundMarker(KEY));
    expect(sent?.headers.to).toBe('cliente@rossi.example');
    expect(sent?.headers.from).toBe(MAILBOX);
    expect(decodeWords(sent?.headers.subject ?? '')).toBe('Città');
    expect(result).toEqual({
      remoteOperationId: sent?.id,
      result: { gmailId: sent?.id, threadId: sent?.id, labelIds: ['SENT'], marker: outboundMarker(KEY), assignedMessageId: null },
      costCents: 0,
    });
    // il token di lettura non serve all'invio e quello d'invio non legge
    expect(fake.requestsTo('token').map((r) => r.form?.get('refresh_token'))).toEqual([SEND_CREDENTIALS.refreshToken]);
    expect(JSON.stringify(result)).not.toContain('FINTO');
    expect(Object.keys(result.result as object)).not.toContain('messageId');
  });

  it('payload diverso dal previsto ⇒ errore certo, nessuna richiesta a Gmail', async () => {
    const fake = service();
    const provider = sender(fake);
    for (const fields of [
      { to: ['a@b.example', 'c@d.example'] },
      { to: 'a@b.example' },
      { to: ['A@B.example'] },
      { cc: ['c@d.example'] },
      { mailbox: 'altra@casella.example' },
      { subject: 'Riga\r\nBcc: spia@altrove.example' },
      { body: '' },
    ]) {
      const error = await failure(provider.execute(sendRequest(fields)));
      expect(error).toMatchObject({ code: 'REQUEST_REJECTED', certain: true });
    }
    expect((await failure(provider.execute(sendRequest({}, null)))).code).toBe('REQUEST_REJECTED');
    expect((await failure(provider.execute({ ...sendRequest(), operationType: 'mail.messages.list' }))).code).toBe('REQUEST_REJECTED');
    expect(fake.requests).toHaveLength(0);
  });

  it('senza credenziali d’invio ⇒ NOT_CONFIGURED certo', async () => {
    const fake = service();
    const provider = sender(fake, { configured: false });
    expect(provider.configured).toBe(false);
    expect(await failure(provider.execute(sendRequest()))).toMatchObject({ code: 'NOT_CONFIGURED', certain: true });
    expect(fake.requests).toHaveLength(0);
  });

  it('permessi diversi da gmail.send (per esempio lettura) o casella diversa ⇒ errore certo prima dell’invio', async () => {
    const wide = service();
    wide.sendScope = 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly';
    expect(await failure(sender(wide).execute(sendRequest()))).toMatchObject({ code: 'FORBIDDEN', certain: true });
    const other = service();
    other.sendIdentity = 'altra@ideaware.example';
    expect(await failure(sender(other).execute(sendRequest()))).toMatchObject({ code: 'MAILBOX_MISMATCH', certain: true });
    expect([...wide.sent, ...other.sent]).toHaveLength(0);
    expect(idTokenEmail(fakeIdToken('Casella@Esempio.example'))).toBe('casella@esempio.example');
    expect(idTokenEmail('non.un.token')).toBeNull();
  });

  it('token di aggiornamento revocato ⇒ errore certo che rimanda a pnpm mail:send-setup', async () => {
    const fake = service();
    fake.revoked = true;
    const error = await failure(sender(fake).execute(sendRequest()));
    expect(error).toMatchObject({ code: 'UNAUTHORIZED', certain: true });
    expect(error.message).toContain('pnpm mail:send-setup');
  });

  it('limite di Gmail (429 o 403 rateLimitExceeded) ⇒ RATE_LIMITED certo con l’attesa; quota locale ⇒ nessuna richiesta', async () => {
    const fake = service().script({ on: 'send', kind: 'status', status: 429, retryAfter: '120', body: { error: { code: 429, status: 'RESOURCE_EXHAUSTED' } } });
    expect(await failure(sender(fake).execute(sendRequest()))).toMatchObject({ code: 'RATE_LIMITED', certain: true, retryAfterSeconds: 120 });
    const daily = service().script({
      on: 'send',
      kind: 'status',
      status: 403,
      body: { error: { code: 403, errors: [{ reason: 'dailyLimitExceeded' }] } },
    });
    expect(await failure(sender(daily).execute(sendRequest()))).toMatchObject({ code: 'RATE_LIMITED', certain: true });
    const local = service();
    const tight = sender(local, { unitsPerMinute: 150 });
    await tight.execute(sendRequest());
    expect(await failure(tight.execute(sendRequest({}, OTHER_KEY)))).toMatchObject({ code: 'RATE_LIMITED', certain: true });
    expect(local.sent).toHaveLength(1);
  });

  it('401 sull’invio ⇒ rinnovo del token e un solo nuovo tentativo (Gmail non ha inviato nulla)', async () => {
    const fake = service();
    const provider = sender(fake);
    await provider.execute(sendRequest());
    fake.expireAccessTokens();
    await provider.execute(sendRequest({}, OTHER_KEY));
    expect(fake.sent).toHaveLength(2);
    expect(fake.requestsTo('send')).toHaveLength(3);
  });

  it('rifiuto 400 ⇒ certo; 500, rete, timeout o risposta illeggibile dopo l’invio ⇒ incerto', async () => {
    const rejected = service().script({ on: 'send', kind: 'status', status: 400, body: { error: { code: 400, errors: [{ reason: 'invalidArgument' }] } } });
    expect(await failure(sender(rejected).execute(sendRequest()))).toMatchObject({ code: 'REQUEST_REJECTED', certain: true });
    for (const after of ['server_error', 'network', 'hang', 'garbage'] as const) {
      const fake = service().script({ on: 'send', kind: 'lost', after });
      const error = await failure(sender(fake).execute(sendRequest()));
      expect(error.certain).toBe(false);
      expect(fake.sent).toHaveLength(1);
    }
    const down = service().script({ on: 'send', kind: 'status', status: 503 });
    expect(await failure(sender(down).execute(sendRequest()))).toMatchObject({ code: 'SERVER_ERROR', certain: false });
    // il rinnovo del token non invia nulla: un suo timeout è certo
    const slowToken = service().script({ on: 'token', kind: 'hang' });
    expect(await failure(sender(slowToken).execute(sendRequest()))).toMatchObject({ code: 'TIMEOUT', certain: true });
  });
});

/** Richiesta di verifica come la passa il Gateway: con l'istante della prenotazione nel registro. */
const verifyRequest = (key = KEY, to = 'cliente@rossi.example', reservedAt: string | null = new Date(NOW - 60_000).toISOString()): ProviderRequest => ({
  ...sendRequest({ to: [to] }, key),
  reservedAt,
});

describe('verifica di un invio incerto (contrassegno)', () => {
  it('Message-ID sostituito da Gmail: ritrovata per contrassegno tra gli inviati al destinatario, con il Message-ID vero come prova', async () => {
    const fake = service().script({ on: 'send', kind: 'lost', after: 'network' });
    const provider = sender(fake);
    await failure(provider.execute(sendRequest()));
    const sent = fake.sent[0];
    const verification = await provider.verify?.(verifyRequest());
    expect(verification).toMatchObject({
      status: 'found',
      remoteOperationId: sent?.id,
      result: { gmailId: sent?.id, marker: outboundMarker(KEY), assignedMessageId: sent?.headers['message-id'] },
      evidence: { method: 'recipient_scan', gmailId: sent?.id, messageId: sent?.headers['message-id'], headerSearch: 'rejected', examined: 1 },
    });
    expect(Object.keys((verification as { result: object }).result)).not.toContain('messageId');
    // nessuna ricerca per l'identificativo proposto; la ricerca per destinatario ha finestra e virgolette
    const queries = fake.requestsTo('list').map((r) => r.url.searchParams.get('q') ?? '');
    expect(queries.some((q) => q.startsWith('rfc822msgid:'))).toBe(false);
    expect(queries).toContain(`header:X-Iconweave-Action:${outboundMarker(KEY)}`);
    expect(queries).toContain(`to:"cliente@rossi.example" after:${Math.floor((NOW - 60_000 - 3_600_000) / 1000)}`);
    for (const r of fake.requestsTo('list')) expect(r.url.searchParams.get('labelIds')).toBe('SENT');
    // e la ricerca per l'identificativo proposto, se qualcuno la facesse, non troverebbe nulla (come sul vero)
    expect(fake.sent.filter((m) => (m.headers['message-id'] ?? '').startsWith('<iw-'))).toHaveLength(0);
  });

  it('ricerca per intestazione accettata da Gmail ⇒ trovata al primo colpo; vuota ⇒ si passa al destinatario', async () => {
    const supported = service().script({ on: 'send', kind: 'lost', after: 'hang' });
    supported.headerSearch = 'supported';
    const provider = sender(supported);
    await failure(provider.execute(sendRequest()));
    expect(await provider.verify?.(verifyRequest())).toMatchObject({ status: 'found', evidence: { method: 'header_search', headerSearch: 'found' } });
    const empty = service().script({ on: 'send', kind: 'lost', after: 'server_error' });
    empty.headerSearch = 'empty';
    const other = sender(empty);
    await failure(other.execute(sendRequest()));
    expect(await other.verify?.(verifyRequest())).toMatchObject({ status: 'found', evidence: { method: 'recipient_scan', headerSearch: 'empty' } });
  });

  it('due email allo stesso destinatario nello stesso periodo: il contrassegno le distingue', async () => {
    const fake = service().script({ on: 'send', kind: 'lost', after: 'network' });
    const provider = sender(fake, { unitsPerMinute: 5000 });
    await failure(provider.execute(sendRequest()));
    clock = NOW + 60_000;
    await provider.execute(sendRequest({}, OTHER_KEY));
    clock = NOW + 120_000;
    const first = await provider.verify?.(verifyRequest(KEY));
    const second = await provider.verify?.(verifyRequest(OTHER_KEY));
    clock = NOW;
    expect(first).toMatchObject({ status: 'found', remoteOperationId: fake.sent[0]?.id, evidence: { examined: 2 } });
    expect(second).toMatchObject({ status: 'found', remoteOperationId: fake.sent[1]?.id, evidence: { examined: 1 } });
  });

  it('indirizzo con caratteri particolari e maiuscole nella casella inviata: la ricerca resta tra virgolette e trova', async () => {
    const address = "o'brien+fatture-2026{x}@studio-rossi.example";
    const fake = service().script({ on: 'send', kind: 'lost', after: 'network' });
    const provider = sender(fake);
    await failure(provider.execute(sendRequest({ to: [address] })));
    const sent = fake.sent[0] as NonNullable<(typeof fake.sent)[0]>;
    sent.headers.to = address.toUpperCase();
    const verification = await provider.verify?.(verifyRequest(KEY, address));
    expect(verification).toMatchObject({ status: 'found', remoteOperationId: sent.id });
    expect(fake.requestsTo('list').map((r) => r.url.searchParams.get('q'))).toContain(`to:"${address}" after:${Math.floor((NOW - 3_660_000) / 1000)}`);
  });

  it('nessun messaggio ⇒ inconclusive (mai absent) con il conteggio e la finestra; anche con un elenco dal corpo vuoto', async () => {
    const fake = service().script({ on: 'send', kind: 'status', status: 503 });
    const provider = sender(fake, { unitsPerMinute: 5000 });
    await failure(provider.execute(sendRequest()));
    const verification = await provider.verify?.(verifyRequest());
    expect(verification).toMatchObject({
      status: 'inconclusive',
      evidence: {
        method: 'sent_search',
        examined: 0,
        capReached: false,
        headerSearch: 'rejected',
        window: { from: new Date(NOW - 60_000 - 3_600_000).toISOString(), until: new Date(NOW).toISOString(), reservedAtKnown: true },
      },
    });
    fake.emptyListBody = true;
    expect((await provider.verify?.(verifyRequest()))?.status).toBe('inconclusive');
    // messaggio inviato prima della finestra: non guardato
    const old = service();
    clock = NOW - 3 * 3_600_000;
    await sender(old).execute(sendRequest());
    clock = NOW;
    const early = sender(old, { unitsPerMinute: 5000 });
    expect(await early.verify?.(verifyRequest())).toMatchObject({ status: 'inconclusive', evidence: { examined: 0 } });
    // prenotazione non nota: finestra degli ultimi sette giorni, detto nella prova
    expect(await early.verify?.(verifyRequest(KEY, 'cliente@rossi.example', null))).toMatchObject({
      status: 'found',
      evidence: { window: { reservedAtKnown: false, from: new Date(NOW - 7 * 86_400_000).toISOString() } },
    });
  });

  it('tetto raggiunto senza trovare ⇒ inconclusive con il motivo; pagine lette fino al tetto', async () => {
    const fake = service().script({ on: 'send', kind: 'lost', after: 'network' });
    const provider = sender(fake, { unitsPerMinute: 100_000 });
    await failure(provider.execute(sendRequest()));
    for (let i = 0; i < GMAIL_SEND_VERIFY_MAX_MESSAGES + 5; i++) {
      clock = NOW + (i + 1) * 1000;
      await provider.execute(sendRequest({}, i.toString(16).padStart(64, 'c')));
    }
    clock = NOW + 3_600_000;
    const verification = await provider.verify?.(verifyRequest());
    clock = NOW;
    expect(verification).toMatchObject({ status: 'inconclusive', evidence: { examined: GMAIL_SEND_VERIFY_MAX_MESSAGES, capReached: true } });
    expect(JSON.stringify(verification)).toContain('tetto raggiunto');
    expect(fake.requestsTo('list').filter((r) => (r.url.searchParams.get('q') ?? '').startsWith('to:'))).toHaveLength(2);
  });

  it('senza credenziali di lettura nessuna verifica (unsupported nel Gateway)', () => {
    const unverifiable = sender(service(), { read: false });
    expect(unverifiable.verify).toBeUndefined();
    expect(unverifiable.verifiable).toBe(false);
  });
});

describe('GmailSendProvider: richiesta mai partita (puntata 112)', () => {
  it('invio con la connessione mai aperta ⇒ NOT_SENT certo, nessuna email, si può riprovare', async () => {
    for (const code of ['ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']) {
      const fake = service().script({ on: 'send', kind: 'not_sent', code });
      const error = await failure(sender(fake).execute(sendRequest()));
      expect(error, code).toMatchObject({ code: 'NOT_SENT', certain: true });
      expect(error.message).toBe('Gmail non raggiunto: la richiesta non è partita (nessun invio): si può riprovare con una nuova email.');
      for (const secret of [SEND_CREDENTIALS.refreshToken, CREDENTIALS.clientSecret, MAILBOX]) expect(error.message).not.toContain(secret);
      expect(fake.sent).toHaveLength(0);
    }
  });

  it('rinnovo del token mai partito ⇒ NOT_SENT certo', async () => {
    const fake = service().script({ on: 'token', kind: 'not_sent' });
    expect(await failure(sender(fake).execute(sendRequest()))).toMatchObject({ code: 'NOT_SENT', certain: true });
    expect(fake.sent).toHaveLength(0);
  });

  it('rete senza una causa certa ⇒ NETWORK incerto, come prima', async () => {
    const fake = service().script({ on: 'send', kind: 'network' });
    expect(await failure(sender(fake).execute(sendRequest()))).toMatchObject({ code: 'NETWORK', certain: false });
  });
});
