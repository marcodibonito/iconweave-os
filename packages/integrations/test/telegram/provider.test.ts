import { describe, expect, it } from 'vitest';
import { ProviderError, type ProviderRequest, TelegramProvider, type ToolProvider } from '../../src/index.js';
import { aggregateOf, FAKE_TELEGRAM_CHAT_ID, FAKE_TELEGRAM_TOKEN, FakeTelegram, fetchFailed, systemError } from '../../src/testing/index.js';

// Fornitore Telegram contro il servizio finto: nessuna rete.

const credentials = { botToken: FAKE_TELEGRAM_TOKEN, chatId: FAKE_TELEGRAM_CHAT_ID };
const request = (payload: Record<string, unknown> = { chat: 'telegram:proprietario', text: 'Iconweave OS\nArresto di emergenza attivato.' }): ProviderRequest => ({
  organizationId: '00000000-0000-4000-8000-000000000001',
  operationType: 'telegram.notification.send',
  payload: payload as ProviderRequest['payload'],
  idempotencyKey: 'a'.repeat(64),
  ledgerId: '00000000-0000-4000-8000-000000000002',
});

function setup(options: { now?: () => number; timeoutMs?: number; messagesPerMinute?: number } = {}) {
  const service = new FakeTelegram();
  const provider = new TelegramProvider({ credentials, fetch: service.fetch, ...options });
  return { service, provider };
}

async function failure(promise: Promise<unknown>): Promise<ProviderError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProviderError) return error;
    throw error;
  }
  throw new Error('nessun errore');
}

describe('TelegramProvider', () => {
  it('invia testo semplice alla conversazione configurata, senza markup e con l\'anteprima dei link spenta', async () => {
    const { service, provider } = setup();
    const result = await provider.execute(request());
    expect(result).toEqual({ remoteOperationId: '1', result: { messageId: 1, sentAt: expect.any(String) }, costCents: 0 });
    expect(service.messages).toEqual([
      { chatId: FAKE_TELEGRAM_CHAT_ID, text: 'Iconweave OS\nArresto di emergenza attivato.', parseMode: undefined, linkPreviewDisabled: true, messageId: 1 },
    ]);
    expect(service.requests.map((r) => r.method)).toEqual(['sendMessage']);
  });

  it('T10 / regola 3: espone solo l\'invio, nessuna lettura, nessuna verifica', () => {
    const { provider } = setup();
    expect(provider.operations).toEqual(['telegram.notification.send']);
    expect((provider as ToolProvider).verify).toBeUndefined();
    const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(provider));
    expect(methods.filter((m) => /update|webhook|getme|read|listen|poll/i.test(m))).toEqual([]);
  });

  it('payload: solo { chat, text }, conversazione = alias, testo non vuoto, entro 4096 caratteri, niente caratteri di controllo', async () => {
    const { service, provider } = setup();
    for (const payload of [
      { chat: 'telegram:proprietario', text: 'x', parse_mode: 'HTML' },
      { chat: '424242', text: 'x' },
      { chat: 'telegram:proprietario', text: '' },
      { chat: 'telegram:proprietario', text: 'x'.repeat(4097) },
      { chat: 'telegram:proprietario', text: 'a\u0000b' },
    ]) {
      const error = await failure(provider.execute(request(payload)));
      expect(error).toMatchObject({ code: 'REQUEST_REJECTED', certain: true });
    }
    expect(service.requests).toHaveLength(0);
  });

  it('senza credenziali valide: non configurato, nessuna richiesta', async () => {
    for (const c of [null, { botToken: 'non-un-token', chatId: FAKE_TELEGRAM_CHAT_ID }, { botToken: FAKE_TELEGRAM_TOKEN, chatId: '-100123' }]) {
      const service = new FakeTelegram();
      const provider = new TelegramProvider({ credentials: c, fetch: service.fetch });
      expect(provider.configured).toBe(false);
      expect(await failure(provider.execute(request()))).toMatchObject({ code: 'NOT_CONFIGURED', certain: true });
      expect(service.requests).toHaveLength(0);
    }
  });

  it('errori certi: bot bloccato, conversazione inesistente, token non valido, limite con retry_after', async () => {
    const { service, provider } = setup();
    service.failNext({ kind: 'blocked' });
    expect(await failure(provider.execute(request()))).toMatchObject({ code: 'BOT_BLOCKED', certain: true });
    service.failNext({ kind: 'chat_not_found' });
    expect(await failure(provider.execute(request()))).toMatchObject({ code: 'CHAT_NOT_FOUND', certain: true });
    service.failNext({ kind: 'unauthorized' });
    expect(await failure(provider.execute(request()))).toMatchObject({ code: 'UNAUTHORIZED', certain: true });
    service.failNext({ kind: 'rate_limited', retryAfter: 37 });
    expect(await failure(provider.execute(request()))).toMatchObject({ code: 'RATE_LIMITED', certain: true, retryAfterSeconds: 37 });
    expect(service.messages).toHaveLength(0);
  });

  it('esito incerto: errore del servizio, risposta persa dopo l\'invio, timeout', async () => {
    const { service, provider } = setup({ timeoutMs: 50 });
    service.failNext({ kind: 'server_error' });
    expect(await failure(provider.execute(request()))).toMatchObject({ code: 'SERVER_ERROR', certain: false });
    service.failNext({ kind: 'effect_then_network' });
    expect(await failure(provider.execute(request()))).toMatchObject({ code: 'NETWORK', certain: false });
    service.failNext({ kind: 'effect_then_hang' });
    expect(await failure(provider.execute(request()))).toMatchObject({ code: 'TIMEOUT', certain: false });
    expect(service.messages).toHaveLength(2);
  });

  it('conto dei messaggi: oltre il tetto al minuto risponde con un limite certo e l\'attesa, senza richieste', async () => {
    let now = 1_000_000;
    const { service, provider } = setup({ now: () => now, messagesPerMinute: 2 });
    await provider.execute(request());
    await provider.execute(request());
    const error = await failure(provider.execute(request()));
    expect(error).toMatchObject({ code: 'RATE_LIMITED', certain: true });
    expect(error.retryAfterSeconds).toBeGreaterThan(0);
    expect(service.requests).toHaveLength(2);
    now += 60_001;
    await expect(provider.execute(request())).resolves.toMatchObject({ remoteOperationId: '3' });
  });

  it('il token non compare mai in un errore, in un risultato o in un messaggio', async () => {
    const { service, provider } = setup({ timeoutMs: 50 });
    const seen: string[] = [];
    const record = (value: unknown) => seen.push(value instanceof Error ? `${value.name} ${value.message} ${String(value.stack)}` : JSON.stringify(value));
    record(await provider.execute(request()));
    for (const kind of ['network', 'effect_then_network', 'effect_then_hang', 'server_error', 'blocked', 'unauthorized', 'chat_not_found'] as const) {
      service.failNext({ kind });
      record(await failure(provider.execute(request())));
    }
    service.failNext({ kind: 'rate_limited', retryAfter: 1 });
    record(await failure(provider.execute(request())));
    record(provider);
    const all = seen.join('\n');
    expect(all).not.toContain(FAKE_TELEGRAM_TOKEN);
    expect(all).not.toContain(FAKE_TELEGRAM_TOKEN.split(':')[1]);
    expect(all).not.toMatch(/\/bot\d+:/);
    expect(all).not.toContain(FAKE_TELEGRAM_CHAT_ID);
  });
});

describe('TelegramProvider: richiesta mai partita (puntata 112)', () => {
  /** `fetch` che fallisce come Node, con l'indirizzo (e quindi il token) nel messaggio della causa. */
  const throwing = (make: (url: string) => unknown) => async (input: string) => {
    throw make(input);
  };
  const withFetch = (fetch: (input: string, init: RequestInit) => Promise<Response>, timeoutMs = 50) =>
    new TelegramProvider({ credentials, fetch, timeoutMs });

  it('nome non trovato, connessione rifiutata (anche IPv6 e IPv4), host irraggiungibile, connessione non aperta in tempo ⇒ NOT_SENT certo', async () => {
    for (const make of [
      (url: string) => fetchFailed(systemError('ENOTFOUND', `getaddrinfo ENOTFOUND ${url}`)),
      (url: string) => fetchFailed(systemError('EAI_AGAIN', `getaddrinfo EAI_AGAIN ${url}`)),
      () => fetchFailed(aggregateOf(['ECONNREFUSED', 'ECONNREFUSED'])),
      () => fetchFailed(systemError('EHOSTUNREACH')),
      () => fetchFailed(systemError('ENETUNREACH')),
      () => fetchFailed(Object.assign(new Error('Connect Timeout Error'), { code: 'UND_ERR_CONNECT_TIMEOUT' })),
    ]) {
      const error = await failure(withFetch(throwing(make)).execute(request()));
      expect(error).toMatchObject({ code: 'NOT_SENT', certain: true });
      expect(error.message).toBe('Telegram non raggiunto: la richiesta non è partita (nessun invio).');
      expect(`${error.message} ${String(error.stack)}`).not.toContain(FAKE_TELEGRAM_TOKEN);
    }
  });

  it('il servizio finto: `not_sent` non invia nulla', async () => {
    const { service, provider } = setup();
    service.failNext({ kind: 'not_sent' });
    expect(await failure(provider.execute(request()))).toMatchObject({ code: 'NOT_SENT', certain: true });
    service.failNext({ kind: 'not_sent', code: 'ECONNREFUSED' });
    expect(await failure(provider.execute(request()))).toMatchObject({ code: 'NOT_SENT', certain: true });
    expect(service.messages).toHaveLength(0);
  });

  it('connessione chiusa a metà, AggregateError misto, codice sconosciuto o senza causa ⇒ NETWORK incerto, come prima', async () => {
    for (const make of [
      () => fetchFailed(systemError('ECONNRESET')),
      () => fetchFailed(systemError('EPIPE')),
      () => fetchFailed(Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' })),
      () => fetchFailed(aggregateOf(['ECONNREFUSED', 'ECONNRESET'])),
      () => fetchFailed(systemError('E_NUOVO')),
      () => new TypeError('fetch failed'),
    ]) {
      expect(await failure(withFetch(throwing(make)).execute(request()))).toMatchObject({ code: 'NETWORK', certain: false });
    }
  });

  it('il nostro timeout: senza causa TIMEOUT incerto; con una causa certa NOT_SENT', async () => {
    const hanging = (cause?: unknown) => (_input: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const error = new DOMException('This operation was aborted', 'AbortError');
          if (cause !== undefined) Object.defineProperty(error, 'cause', { value: cause });
          reject(error);
        });
      });
    expect(await failure(withFetch(hanging()).execute(request()))).toMatchObject({ code: 'TIMEOUT', certain: false });
    expect(await failure(withFetch(hanging(systemError('ECONNRESET'))).execute(request()))).toMatchObject({ code: 'TIMEOUT', certain: false });
    expect(await failure(withFetch(hanging(systemError('ENOTFOUND'))).execute(request()))).toMatchObject({ code: 'NOT_SENT', certain: true });
  });
});
