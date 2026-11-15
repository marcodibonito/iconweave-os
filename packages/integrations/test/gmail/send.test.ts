import { outboundMailPayload } from '@iconweave/contracts';
import type { JsonObject } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import {
  composeMessage,
  encodeSubject,
  GmailSendProvider,
  idTokenEmail,
  MessageCompositionError,
  outboundMarker,
  outboundMessageId,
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
  messageId: outboundMessageId(KEY, MAILBOX),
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
      'Message-ID',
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
    expect(headers['Message-ID']).toMatch(/^<iw-[0-9a-f]{32}@ideaware\.example>$/);
    expect(body).toBe('Buongiorno,\r\nin allegato nulla.\r\n');
    for (const line of message.split('\r\n')) expect(line.length).toBeLessThanOrEqual(78);
    expect(toRaw(message)).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('Message-ID e contrassegno deterministici dalla chiave: stessa azione ⇒ stessi, azione diversa ⇒ diversi', () => {
    expect(outboundMessageId(KEY, MAILBOX)).toBe(outboundMessageId(KEY, 'Casella-Finta@IDEAWARE.example'));
    expect(outboundMessageId(KEY, MAILBOX)).not.toBe(outboundMessageId(OTHER_KEY, MAILBOX));
    expect(outboundMarker(KEY)).toMatch(/^[0-9a-f]{40}$/);
    expect(outboundMarker(KEY)).not.toBe(outboundMarker(OTHER_KEY));
    expect(() => outboundMessageId('non-una-chiave', MAILBOX)).toThrow(MessageCompositionError);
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

const service = () => new FakeGmail({ ...CREDENTIALS, sendRefreshToken: SEND_CREDENTIALS.refreshToken });
const sender = (fake: FakeGmail, options: { read?: boolean; configured?: boolean; unitsPerMinute?: number } = {}) =>
  new GmailSendProvider({
    credentials: options.configured === false ? null : SEND_CREDENTIALS,
    readCredentials: options.read === false ? null : CREDENTIALS,
    fetch: fake.fetch,
    timeoutMs: 200,
    now: () => Date.parse('2026-11-15T09:00:00.000Z'),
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
  it('invia una volta con il token gmail.send: Message-ID deterministico, id di Gmail come riferimento', async () => {
    const fake = service();
    const result = await sender(fake).execute(sendRequest());
    expect(fake.sent).toHaveLength(1);
    const sent = fake.sent[0];
    expect(sent?.headers['message-id']).toBe(outboundMessageId(KEY, MAILBOX));
    expect(sent?.headers.to).toBe('cliente@rossi.example');
    expect(sent?.headers.from).toBe(MAILBOX);
    expect(decodeWords(sent?.headers.subject ?? '')).toBe('Città');
    expect(result).toEqual({
      remoteOperationId: sent?.id,
      result: { messageId: outboundMessageId(KEY, MAILBOX), gmailId: sent?.id, threadId: sent?.id, labelIds: ['SENT'] },
      costCents: 0,
    });
    // il token di lettura non serve all'invio e quello d'invio non legge
    expect(fake.requestsTo('token').map((r) => r.form?.get('refresh_token'))).toEqual([SEND_CREDENTIALS.refreshToken]);
    expect(JSON.stringify(result)).not.toContain('FINTO');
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

describe('verifica di un invio incerto', () => {
  it('trovato in Posta inviata con il Message-ID ⇒ found con l’id di Gmail', async () => {
    const fake = service().script({ on: 'send', kind: 'lost', after: 'hang' });
    const provider = sender(fake);
    await failure(provider.execute(sendRequest()));
    const verification = await provider.verify?.(sendRequest());
    expect(verification).toMatchObject({
      status: 'found',
      remoteOperationId: fake.sent[0]?.id,
      evidence: { method: 'rfc822msgid', messageIdReplaced: false },
    });
    const list = fake.requestsTo('list')[0];
    expect(list?.url.searchParams.get('labelIds')).toBe('SENT');
    expect(list?.url.searchParams.get('q')).toBe(`rfc822msgid:${outboundMessageId(KEY, MAILBOX).slice(1, -1)}`);
  });

  it('Message-ID sostituito da Gmail ⇒ ritrovato con il contrassegno tra gli inviati al destinatario', async () => {
    const fake = service().script({ on: 'send', kind: 'lost', after: 'network' });
    fake.replaceMessageId = true;
    const provider = sender(fake);
    await failure(provider.execute(sendRequest()));
    // un altro invio allo stesso destinatario non si confonde
    await provider.execute(sendRequest({}, OTHER_KEY));
    const verification = await provider.verify?.(sendRequest());
    expect(verification).toMatchObject({ status: 'found', remoteOperationId: fake.sent[0]?.id, evidence: { method: 'marker', messageIdReplaced: true } });
  });

  it('non trovato ⇒ inconclusive, mai absent; senza credenziali di lettura nessuna verifica', async () => {
    const fake = service().script({ on: 'send', kind: 'status', status: 503 });
    const provider = sender(fake, { unitsPerMinute: 5000 });
    await failure(provider.execute(sendRequest()));
    expect(await provider.verify?.(sendRequest())).toMatchObject({ status: 'inconclusive', evidence: { method: 'sent_search' } });
    fake.emptyListBody = true;
    expect((await provider.verify?.(sendRequest()))?.status).toBe('inconclusive');
    const unverifiable = sender(service(), { read: false });
    expect(unverifiable.verify).toBeUndefined();
    expect(unverifiable.verifiable).toBe(false);
  });
});
