import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  AnthropicProvider,
  type AnthropicProviderOptions,
  type LLMProviderRequest,
  retryAfterMs,
} from '../../src/index.js';

// Adattatore Anthropic contro un servizio HTTP finto (`fetch` passato al client): nessuna rete, nessuna chiave vera.

const PROMPT = 'Testo riservato del prompt: IBAN IT60X0542811101000000123456';
const FAKE_KEY = 'chiave-finta-solo-per-le-prove';

interface Captured {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

type Responder = (captured: Captured, init: RequestInit | undefined) => Response | Promise<Response>;

function fakeFetch(responder: Responder) {
  const calls: Captured[] = [];
  const fetchFn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    const captured = { url, headers, body };
    calls.push(captured);
    return responder(captured, init);
  };
  return { calls, fetch: fetchFn as typeof fetch };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const message = (fields: Record<string, unknown> = {}) => ({
  id: 'msg_finto',
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-5',
  content: [{ type: 'text', text: 'Ciao' }],
  stop_reason: 'end_turn',
  stop_sequence: null,
  stop_details: null,
  usage: { input_tokens: 12, output_tokens: 7, cache_read_input_tokens: 3, cache_creation_input_tokens: 2 },
  ...fields,
});

const apiError = (status: number, type: string) => ({
  type: 'error',
  error: { type, message: `Errore che ripete il prompt: ${PROMPT}` },
  request_id: 'req_finto',
});

const request = <T>(fields: Partial<LLMProviderRequest<T>> = {}): LLMProviderRequest<T> => ({
  system: 'Sei un assistente.',
  messages: [{ role: 'user', text: PROMPT }],
  maxTokens: 1024,
  timeoutMs: 5_000,
  modelId: 'claude-opus-5-5',
  routeConfig: {},
  effort: 'high',
  ...fields,
});

function apiProvider(responder: Responder, options: Partial<AnthropicProviderOptions> = {}) {
  const service = fakeFetch(responder);
  const provider = new AnthropicProvider({
    route: 'anthropic_api',
    apiKey: FAKE_KEY,
    fetch: service.fetch,
    baseURL: 'https://api.finto.test',
    ...options,
  } as AnthropicProviderOptions);
  return { provider, service };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('AnthropicProvider: richiesta', () => {
  it('manda solo i campi ammessi: modello, tetto, system, messaggi, effort; niente campionamento, budget o riserve', async () => {
    const { provider, service } = apiProvider(() => json(200, message()));
    const result = await provider.complete(request());
    expect(result).toEqual({
      status: 'completed',
      text: 'Ciao',
      parsed: null,
      usage: { input: 12, output: 7, cacheRead: 3, cacheWrite: 2 },
      modelId: 'claude-opus-5-5',
      stopReason: 'end_turn',
    });
    const [call] = service.calls;
    expect(call?.url).toBe('https://api.finto.test/v1/messages');
    expect(call?.headers.authorization).toBe(`Bearer ${FAKE_KEY}`);
    expect(call?.body).toEqual({
      model: 'claude-opus-5-5',
      max_tokens: 1024,
      system: 'Sei un assistente.',
      messages: [{ role: 'user', content: PROMPT }],
      output_config: { effort: 'high' },
    });
    for (const forbidden of ['temperature', 'top_p', 'top_k', 'thinking', 'fallbacks', 'stream']) {
      expect(call?.body).not.toHaveProperty(forbidden);
    }
    // nessun tentativo automatico del client
    expect(call?.headers['x-stainless-retry-count']).toBe('0');
  });

  it('risposta strutturata: schema JSON in output_config.format e validazione Zod all’arrivo', async () => {
    const schema = z.object({ categoria: z.enum(['lead', 'altro']), punteggio: z.number().int() });
    const { provider, service } = apiProvider(() =>
      json(200, message({ content: [{ type: 'text', text: '{"categoria":"lead","punteggio":4}' }] })),
    );
    const result = await provider.complete(request({ outputSchema: schema }));
    expect(result).toMatchObject({ status: 'completed', parsed: { categoria: 'lead', punteggio: 4 } });
    const format = (service.calls[0]?.body.output_config as { format?: { type: string; schema: Record<string, unknown> } }).format;
    expect(format?.type).toBe('json_schema');
    expect(format?.schema).toMatchObject({ type: 'object', properties: { categoria: { enum: ['lead', 'altro'] } } });
    expect((service.calls[0]?.body.output_config as { effort: string }).effort).toBe('high');
  });

  it('risposta fuori schema o non JSON ⇒ OUTPUT_INVALID, con i token consumati', async () => {
    const schema = z.object({ categoria: z.string() });
    for (const text of ['{"altro":1}', 'non è JSON']) {
      const { provider } = apiProvider(() => json(200, message({ content: [{ type: 'text', text }] })));
      expect(await provider.complete(request({ outputSchema: schema }))).toEqual({
        status: 'failed',
        code: 'OUTPUT_INVALID',
        usage: { input: 12, output: 7, cacheRead: 3, cacheWrite: 2 },
      });
    }
  });

  it('messaggi non validi o risposta precompilata ⇒ INVALID_REQUEST senza chiamare il servizio', async () => {
    const { provider, service } = apiProvider(() => json(200, message()));
    const prefilled = request({ messages: [{ role: 'user', text: 'Domanda' }, { role: 'assistant', text: 'Risposta: ' }] });
    expect(await provider.complete(prefilled)).toEqual({ status: 'failed', code: 'INVALID_REQUEST' });
    expect(await provider.complete(request({ messages: [] }))).toEqual({ status: 'failed', code: 'INVALID_REQUEST' });
    expect(await provider.complete(request({ maxTokens: 0 }))).toEqual({ status: 'failed', code: 'INVALID_REQUEST' });
    expect(service.calls).toHaveLength(0);
  });

  it('conversazione a più turni: ruoli conservati, ultimo messaggio dell’utente', async () => {
    const { provider, service } = apiProvider(() => json(200, message()));
    await provider.complete(
      request({
        messages: [
          { role: 'user', text: 'Uno' },
          { role: 'assistant', text: 'Due' },
          { role: 'user', text: 'Tre' },
        ],
      }),
    );
    expect(service.calls[0]?.body.messages).toEqual([
      { role: 'user', content: 'Uno' },
      { role: 'assistant', content: 'Due' },
      { role: 'user', content: 'Tre' },
    ]);
  });

  it('tetto grande ⇒ streaming con finalMessage()', async () => {
    const events = [
      ['message_start', { type: 'message_start', message: { ...message({ content: [], stop_reason: null }), usage: { input_tokens: 20, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }],
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Ciao ' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'mondo' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 9 } }],
      ['message_stop', { type: 'message_stop' }],
    ] as const;
    const sse = events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
    const { provider, service } = apiProvider(
      () => new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    );
    const result = await provider.complete(request({ maxTokens: 64_000 }));
    expect(result).toMatchObject({ status: 'completed', text: 'Ciao mondo', stopReason: 'end_turn', usage: { input: 20, output: 9 } });
    expect(service.calls[0]?.body.stream).toBe(true);
    expect(service.calls[0]?.body).not.toHaveProperty('temperature');
  });
});

describe('AnthropicProvider: rifiuti ed errori', () => {
  it('stop_reason refusal ⇒ refused con la categoria', async () => {
    const { provider } = apiProvider(() =>
      json(200, message({ content: [], stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber', explanation: 'x' } })),
    );
    expect(await provider.complete(request())).toEqual({
      status: 'refused',
      category: 'cyber',
      usage: { input: 12, output: 7, cacheRead: 3, cacheWrite: 2 },
    });
  });

  it('contesto del modello superato ⇒ CONTEXT_TOO_LONG', async () => {
    const { provider } = apiProvider(() => json(200, message({ stop_reason: 'model_context_window_exceeded' })));
    expect(await provider.complete(request())).toMatchObject({ status: 'failed', code: 'CONTEXT_TOO_LONG' });
  });

  const cases: Array<[number, string, string, Record<string, string>?, number?]> = [
    [429, 'rate_limit_error', 'RATE_LIMITED', { 'retry-after': '30' }, 30_000],
    [429, 'rate_limit_error', 'RATE_LIMITED'],
    [529, 'overloaded_error', 'OVERLOADED'],
    [503, 'api_error', 'OVERLOADED'],
    [504, 'timeout_error', 'TIMEOUT'],
    [408, 'timeout_error', 'TIMEOUT'],
    [500, 'api_error', 'UNKNOWN'],
    [401, 'authentication_error', 'AUTH'],
    [403, 'permission_error', 'AUTH'],
    [402, 'billing_error', 'AUTH'],
    [400, 'invalid_request_error', 'INVALID_REQUEST'],
    [404, 'not_found_error', 'INVALID_REQUEST'],
    [422, 'invalid_request_error', 'INVALID_REQUEST'],
    [413, 'request_too_large', 'CONTEXT_TOO_LONG'],
  ];
  for (const [status, type, code, headers, wait] of cases) {
    it(`HTTP ${status} ⇒ ${code}${wait ? ` con attesa ${wait} ms` : ''}, senza il testo del fornitore`, async () => {
      const { provider, service } = apiProvider(() => json(status, apiError(status, type), headers));
      const result = await provider.complete(request());
      expect(result).toEqual(wait === undefined ? { status: 'failed', code } : { status: 'failed', code, retryAfterMs: wait });
      expect(JSON.stringify(result)).not.toContain('IBAN');
      expect(service.calls).toHaveLength(1);
    });
  }

  it('rete giù ⇒ NETWORK', async () => {
    const { provider } = apiProvider(() => {
      throw new TypeError(`fetch failed: ${PROMPT}`);
    });
    const result = await provider.complete(request());
    expect(result).toEqual({ status: 'failed', code: 'NETWORK' });
  });

  it('nessuna risposta entro il tetto ⇒ TIMEOUT', async () => {
    const { provider } = apiProvider(
      (_captured, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Interrotta', 'AbortError')));
        }),
    );
    expect(await provider.complete(request({ timeoutMs: 30 }))).toEqual({ status: 'failed', code: 'TIMEOUT' });
  });

  it('annullata da chi chiama ⇒ UNKNOWN (mai una riserva dopo un annullamento)', async () => {
    const controller = new AbortController();
    const { provider } = apiProvider(
      (_captured, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Interrotta', 'AbortError')));
          setTimeout(() => controller.abort(), 5);
        }),
    );
    expect(await provider.complete(request({ signal: controller.signal }))).toEqual({ status: 'failed', code: 'UNKNOWN' });
    expect(await provider.complete(request({ signal: controller.signal }))).toEqual({ status: 'failed', code: 'UNKNOWN' });
  });

  it('schema non traducibile ⇒ INVALID_REQUEST prima di partire', async () => {
    const { provider, service } = apiProvider(() => json(200, message()));
    const schema = z.object({ quando: z.date() });
    expect(await provider.complete(request({ outputSchema: schema }))).toEqual({ status: 'failed', code: 'INVALID_REQUEST' });
    expect(service.calls).toHaveLength(0);
  });

  it('attesa suggerita: millisecondi, secondi, data HTTP, valori illeggibili e tetto', () => {
    const now = Date.parse('2026-11-17T10:00:00Z');
    expect(retryAfterMs(new Headers({ 'retry-after-ms': '1500' }), now)).toBe(1500);
    expect(retryAfterMs(new Headers({ 'retry-after': '2' }), now)).toBe(2000);
    expect(retryAfterMs(new Headers({ 'retry-after': 'Tue, 17 Nov 2026 10:00:10 GMT' }), now)).toBe(10_000);
    expect(retryAfterMs(new Headers({ 'retry-after': 'domani' }), now)).toBeUndefined();
    expect(retryAfterMs(new Headers({ 'retry-after': '999999' }), now)).toBe(60 * 60 * 1000);
    expect(retryAfterMs(undefined, now)).toBeUndefined();
  });

  it('la chiave non compare nel provider né nei suoi campi enumerabili', () => {
    const { provider } = apiProvider(() => json(200, message()));
    expect(JSON.stringify(provider)).not.toContain(FAKE_KEY);
    expect(Object.keys(provider)).toEqual(['route']);
  });

  it('chiave vuota ⇒ errore di configurazione', () => {
    expect(() => new AnthropicProvider({ route: 'anthropic_api', apiKey: ' ' })).toThrow(/Manca la chiave/);
  });
});

describe('AnthropicProvider su Bedrock', () => {
  const credentials = { accessKeyId: 'AKIDFINTOSOLOPROVE', secretAccessKey: 'segreto-finto-solo-prove' };

  function bedrock(responder: Responder) {
    const service = fakeFetch(responder);
    const provider = new AnthropicProvider({ route: 'anthropic_bedrock', awsCredentials: credentials, fetch: service.fetch });
    return { provider, service };
  }

  it('endpoint della regione della voce, identificativo anthropic., firma AWS; nessuna chiave Anthropic', async () => {
    const { provider, service } = bedrock(() => json(200, message({ model: 'anthropic.claude-opus-5-5' })));
    const result = await provider.complete(
      request({ modelId: 'anthropic.claude-opus-5-5', routeConfig: { awsRegion: 'eu-central-1' }, effort: 'low' }),
    );
    expect(result).toMatchObject({ status: 'completed', modelId: 'anthropic.claude-opus-5-5' });
    const [call] = service.calls;
    expect(call?.url).toBe('https://bedrock-mantle.eu-central-1.api.aws/anthropic/v1/messages');
    expect(call?.body).toMatchObject({ model: 'anthropic.claude-opus-5-5', output_config: { effort: 'low' } });
    expect(call?.body).not.toHaveProperty('fallbacks');
    expect(call?.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDFINTOSOLOPROVE\/\d{8}\/eu-central-1\/bedrock-mantle\//);
    expect(call?.headers).not.toHaveProperty('x-api-key');
    expect(JSON.stringify(call?.headers)).not.toContain(credentials.secretAccessKey);
  });

  it('un client per regione: due voci in regioni diverse vanno ai loro endpoint', async () => {
    const { provider, service } = bedrock(() => json(200, message()));
    await provider.complete(request({ modelId: 'anthropic.x', routeConfig: { awsRegion: 'eu-west-1' } }));
    await provider.complete(request({ modelId: 'anthropic.x', routeConfig: { awsRegion: 'eu-central-1' } }));
    expect(service.calls.map((c) => new URL(c.url).host)).toEqual([
      'bedrock-mantle.eu-west-1.api.aws',
      'bedrock-mantle.eu-central-1.api.aws',
    ]);
  });

  it('configurazione mancante o non valida ⇒ INVALID_REQUEST senza chiamare', async () => {
    const { provider, service } = bedrock(() => json(200, message()));
    expect(await provider.complete(request({ routeConfig: {} }))).toEqual({ status: 'failed', code: 'INVALID_REQUEST' });
    expect(service.calls).toHaveLength(0);
  });

  it('errori tradotti come per l’API diretta', async () => {
    const { provider } = bedrock(() => json(429, apiError(429, 'rate_limit_error'), { 'retry-after': '5' }));
    expect(await provider.complete(request({ modelId: 'anthropic.x', routeConfig: { awsRegion: 'eu-west-1' } }))).toEqual({
      status: 'failed',
      code: 'RATE_LIMITED',
      retryAfterMs: 5000,
    });
  });
});
