import { MODEL_BASE_URLS } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  LMSTUDIO_PLACEHOLDER_KEY,
  type LLMProviderRequest,
  OPENAI_REASONING_MODEL_PATTERN,
  OpenAICompatibleProvider,
  type OpenAICompatibleProviderOptions,
  openAIUsageOf,
} from '../../src/index.js';

// Adattatore compatibile OpenAI (OpenAI, OpenRouter, LM Studio) contro un servizio HTTP finto (`fetch` passato al
// client): nessuna rete, nessuna chiave vera.

const PROMPT = 'Testo riservato del prompt: IBAN IT60X0542811101000000123456';
const GLOBAL_KEY = 'chiave-finta-globale';
const EU_KEY = 'chiave-finta-europea';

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

const completion = (message: Record<string, unknown> = {}, fields: Record<string, unknown> = {}) => ({
  id: 'chatcmpl-finto',
  object: 'chat.completion',
  created: 1_794_900_000,
  model: 'gpt-5.1-2026-10-01',
  choices: [{ index: 0, finish_reason: 'stop', logprobs: null, message: { role: 'assistant', content: 'Ciao', refusal: null, ...message } }],
  usage: { prompt_tokens: 20, completion_tokens: 7, total_tokens: 27 },
  ...fields,
});

const apiError = (status: number, code: string | null = null) => ({
  error: { message: `Errore che ripete il prompt: ${PROMPT}`, type: 'invalid_request_error', param: null, code },
});

const request = <T>(fields: Partial<LLMProviderRequest<T>> = {}): LLMProviderRequest<T> => ({
  system: 'Sei un assistente.',
  messages: [{ role: 'user', text: PROMPT }],
  maxTokens: 1024,
  timeoutMs: 5_000,
  modelId: 'gpt-5.1',
  routeConfig: { endpoint: 'global' },
  effort: 'high',
  ...fields,
});

function provider(options: OpenAICompatibleProviderOptions, responder: Responder = () => json(200, completion())) {
  const service = fakeFetch(responder);
  return { provider: new OpenAICompatibleProvider({ ...options, fetch: service.fetch }), calls: service.calls };
}

const openai = (responder?: Responder, keys: Partial<Record<'global' | 'eu', string>> = { global: GLOBAL_KEY }) =>
  provider({ route: 'openai', apiKeys: keys }, responder);

describe('indirizzi: solo quelli fissi del codice', () => {
  it('openai: endpoint globale e europeo con la propria chiave', async () => {
    const { provider: p, calls } = openai(undefined, { global: GLOBAL_KEY, eu: EU_KEY });
    expect((await p.complete(request())).status).toBe('completed');
    expect((await p.complete(request({ routeConfig: { endpoint: 'eu' } }))).status).toBe('completed');
    expect(calls[0]?.url).toBe(`${MODEL_BASE_URLS.openai.global}/chat/completions`);
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${GLOBAL_KEY}`);
    expect(calls[1]?.url).toBe('https://eu.api.openai.com/v1/chat/completions');
    expect(calls[1]?.headers.authorization).toBe(`Bearer ${EU_KEY}`);
  });

  it('openai eu senza la chiave europea: non servibile e nessuna chiamata, mai con la chiave globale', async () => {
    const { provider: p, calls } = openai();
    expect(p.supportsRouteConfig({ endpoint: 'global' })).toBe(true);
    expect(p.supportsRouteConfig({ endpoint: 'eu' })).toBe(false);
    expect(await p.complete(request({ routeConfig: { endpoint: 'eu' } }))).toEqual({ status: 'failed', code: 'AUTH' });
    expect(calls).toHaveLength(0);
  });

  it('solo la chiave europea: il globale non è servibile', () => {
    const { provider: p } = openai(undefined, { eu: EU_KEY });
    expect(p.supportsRouteConfig({ endpoint: 'global' })).toBe(false);
    expect(p.supportsRouteConfig({ endpoint: 'eu' })).toBe(true);
  });

  it('openrouter: una chiave per entrambi gli endpoint', async () => {
    const { provider: p, calls } = provider({ route: 'openrouter', apiKey: GLOBAL_KEY });
    await p.complete(request({ modelId: 'openai/gpt-5.1' }));
    await p.complete(request({ modelId: 'openai/gpt-5.1', routeConfig: { endpoint: 'eu' } }));
    expect(calls.map((c) => c.url)).toEqual([
      'https://openrouter.ai/api/v1/chat/completions',
      'https://eu.openrouter.ai/api/v1/chat/completions',
    ]);
    // niente intestazioni con dati dell'azienda
    for (const call of calls) {
      expect(call.headers['http-referer']).toBeUndefined();
      expect(call.headers['x-title']).toBeUndefined();
    }
  });

  it('un indirizzo nella configurazione non si usa mai: richiesta non valida, nessuna chiamata', async () => {
    const { provider: p, calls } = openai();
    const routeConfig = { endpoint: 'global', baseURL: 'http://169.254.169.254/' } as unknown as LLMProviderRequest['routeConfig'];
    expect(p.supportsRouteConfig(routeConfig)).toBe(false);
    expect(await p.complete(request({ routeConfig }))).toEqual({ status: 'failed', code: 'INVALID_REQUEST' });
    const asEndpoint = { endpoint: 'https://attaccante.example/v1' } as unknown as LLMProviderRequest['routeConfig'];
    expect(await p.complete(request({ routeConfig: asEndpoint }))).toEqual({ status: 'failed', code: 'INVALID_REQUEST' });
    expect(calls).toHaveLength(0);
  });

  it('lmstudio: indirizzo loopback del worker, chiave facoltativa con segnaposto', async () => {
    const { provider: p, calls } = provider({ route: 'lmstudio', baseURL: 'http://127.0.0.1:1234/v1/' });
    expect(p.supportsRouteConfig({})).toBe(true);
    await p.complete(request({ modelId: 'qwen3-32b@q4_k_m', routeConfig: {} }));
    expect(calls[0]?.url).toBe('http://127.0.0.1:1234/v1/chat/completions');
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${LMSTUDIO_PLACEHOLDER_KEY}`);
    // nessun campo di ragionamento né di instradamento
    expect(calls[0]?.body.reasoning_effort).toBeUndefined();
    expect(calls[0]?.body.reasoning).toBeUndefined();
    expect(calls[0]?.body.provider).toBeUndefined();
    expect(calls[0]?.body.max_tokens).toBe(1024);
    // una configurazione con campi non è servibile
    expect(p.supportsRouteConfig({ endpoint: 'eu' } as unknown as LLMProviderRequest['routeConfig'])).toBe(false);
  });

  it('lmstudio: host non locale rifiutato alla creazione, senza ripetere l’indirizzo', () => {
    for (const baseURL of ['http://192.168.1.20:1234/v1', 'http://localhost.attaccante.example/v1', 'ftp://127.0.0.1/v1']) {
      expect(() => new OpenAICompatibleProvider({ route: 'lmstudio', baseURL })).toThrow(/non ammesso/);
      try {
        new OpenAICompatibleProvider({ route: 'lmstudio', baseURL });
      } catch (error) {
        expect(String(error)).not.toContain(baseURL);
      }
    }
  });

  it('chiavi mancanti: errore alla creazione, senza valori', () => {
    expect(() => new OpenAICompatibleProvider({ route: 'openai', apiKeys: {} })).toThrow(/OpenAI/);
    expect(() => new OpenAICompatibleProvider({ route: 'openai', apiKeys: { global: '  ' } })).toThrow(/OpenAI/);
    expect(() => new OpenAICompatibleProvider({ route: 'openrouter', apiKey: '' })).toThrow(/OpenRouter/);
  });
});

describe('corpo della richiesta', () => {
  it('openai: messaggi, max_completion_tokens, reasoning_effort per i modelli di ragionamento', async () => {
    const { provider: p, calls } = openai();
    await p.complete(request());
    expect(calls[0]?.body).toEqual({
      model: 'gpt-5.1',
      max_completion_tokens: 1024,
      messages: [
        { role: 'system', content: 'Sei un assistente.' },
        { role: 'user', content: PROMPT },
      ],
      reasoning_effort: 'high',
    });
  });

  it('openai: niente reasoning_effort per i modelli senza ragionamento', async () => {
    const { provider: p, calls } = openai();
    await p.complete(request({ modelId: 'gpt-4.1' }));
    expect(calls[0]?.body.reasoning_effort).toBeUndefined();
    expect(OPENAI_REASONING_MODEL_PATTERN.test('o3-mini')).toBe(true);
    expect(OPENAI_REASONING_MODEL_PATTERN.test('gpt-5')).toBe(true);
    expect(OPENAI_REASONING_MODEL_PATTERN.test('gpt-5-mini')).toBe(true);
    expect(OPENAI_REASONING_MODEL_PATTERN.test('gpt-4o')).toBe(false);
    expect(OPENAI_REASONING_MODEL_PATTERN.test('openai/gpt-5.1')).toBe(false);
  });

  it('openrouter: provider con data_collection deny, allow_fallbacks false, zdr; ragionamento in reasoning.effort', async () => {
    const { provider: p, calls } = provider({ route: 'openrouter', apiKey: GLOBAL_KEY });
    await p.complete(request({ modelId: 'anthropic/claude-opus-5-5', effort: 'medium' }));
    expect(calls[0]?.body.provider).toEqual({ data_collection: 'deny', allow_fallbacks: false, zdr: true });
    expect(calls[0]?.body.reasoning).toEqual({ effort: 'medium' });
    expect(calls[0]?.body.reasoning_effort).toBeUndefined();
    expect(calls[0]?.body.max_tokens).toBe(1024);
  });

  it('risposta strutturata: response_format json_schema strict e ricontrollo con Zod', async () => {
    const schema = z.object({ categoria: z.enum(['lead', 'altro']), punteggio: z.number() });
    const { provider: p, calls } = openai(() => json(200, completion({ content: '{"categoria":"lead","punteggio":3}' })));
    const result = await p.complete(request({ outputSchema: schema }));
    expect(result).toMatchObject({ status: 'completed', parsed: { categoria: 'lead', punteggio: 3 } });
    const format = calls[0]?.body.response_format as { type: string; json_schema: Record<string, unknown> };
    expect(format.type).toBe('json_schema');
    expect(format.json_schema.name).toBe('risposta');
    expect(format.json_schema.strict).toBe(true);
    expect(format.json_schema.schema).toMatchObject({ type: 'object', properties: { categoria: {}, punteggio: {} } });
  });

  it('risposta fuori schema o non JSON ⇒ OUTPUT_INVALID con i token consumati', async () => {
    const schema = z.object({ categoria: z.enum(['lead', 'altro']) });
    const bad = openai(() => json(200, completion({ content: '{"categoria":"spam"}' })));
    expect(await bad.provider.complete(request({ outputSchema: schema }))).toMatchObject({
      status: 'failed',
      code: 'OUTPUT_INVALID',
      usage: { input: 20, output: 7 },
    });
    const notJson = openai(() => json(200, completion({ content: 'non è JSON' })));
    expect(await notJson.provider.complete(request({ outputSchema: schema }))).toMatchObject({ code: 'OUTPUT_INVALID' });
  });

  it('richiesta malformata ⇒ INVALID_REQUEST senza chiamare', async () => {
    const { provider: p, calls } = openai();
    expect(await p.complete(request({ messages: [] }))).toEqual({ status: 'failed', code: 'INVALID_REQUEST' });
    expect(await p.complete(request({ maxTokens: 0 }))).toEqual({ status: 'failed', code: 'INVALID_REQUEST' });
    expect(calls).toHaveLength(0);
  });

  it('nessun tentativo automatico: un 500 produce una sola chiamata', async () => {
    const { provider: p, calls } = openai(() => json(500, apiError(500)));
    expect(await p.complete(request())).toMatchObject({ status: 'failed', code: 'OVERLOADED' });
    expect(calls).toHaveLength(1);
  });
});

describe('risposta', () => {
  it('testo, modello restituito e motivo di fine', async () => {
    const { provider: p } = openai();
    expect(await p.complete(request())).toEqual({
      status: 'completed',
      text: 'Ciao',
      parsed: null,
      usage: { input: 20, output: 7, cacheRead: 0, cacheWrite: 0 },
      modelId: 'gpt-5.1-2026-10-01',
      stopReason: 'stop',
    });
  });

  it('token in cache tolti dall’ingresso: nessun token contato due volte', async () => {
    const usage = { prompt_tokens: 1000, completion_tokens: 50, total_tokens: 1050, prompt_tokens_details: { cached_tokens: 600, cache_write_tokens: 100 } };
    const { provider: p } = openai(() => json(200, completion({}, { usage })));
    expect(await p.complete(request())).toMatchObject({ usage: { input: 300, output: 50, cacheRead: 600, cacheWrite: 100 } });
    expect(openAIUsageOf(undefined)).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    // valori incoerenti: mai negativi
    expect(openAIUsageOf({ prompt_tokens: 10, completion_tokens: -3, total_tokens: 7, prompt_tokens_details: { cached_tokens: 50 } })).toEqual({
      input: 0,
      output: 0,
      cacheRead: 10,
      cacheWrite: 0,
    });
  });

  it('rifiuto: message.refusal o finish_reason content_filter ⇒ refused', async () => {
    const refusal = openai(() => json(200, completion({ content: null, refusal: 'Non posso aiutarti.' })));
    expect(await refusal.provider.complete(request())).toMatchObject({ status: 'refused', category: null, usage: { input: 20 } });
    const filtered = openai(() =>
      json(200, { ...completion(), choices: [{ index: 0, finish_reason: 'content_filter', logprobs: null, message: { role: 'assistant', content: '', refusal: null } }] }),
    );
    expect(await filtered.provider.complete(request())).toMatchObject({ status: 'refused', category: 'content_filter' });
  });

  it('nessuna scelta nella risposta ⇒ UNKNOWN', async () => {
    const { provider: p } = openai(() => json(200, completion({}, { choices: [] })));
    expect(await p.complete(request())).toMatchObject({ status: 'failed', code: 'UNKNOWN' });
  });
});

describe('errori tradotti, mai il testo del fornitore', () => {
  const cases: Array<[number, string | null, Record<string, string>, Record<string, unknown>]> = [
    [429, null, { 'retry-after': '7' }, { code: 'RATE_LIMITED', retryAfterMs: 7000 }],
    [500, null, {}, { code: 'OVERLOADED' }],
    [502, null, {}, { code: 'OVERLOADED' }],
    [503, null, { 'retry-after': '2' }, { code: 'OVERLOADED', retryAfterMs: 2000 }],
    [529, null, {}, { code: 'OVERLOADED' }],
    [504, null, {}, { code: 'TIMEOUT' }],
    [408, null, {}, { code: 'TIMEOUT' }],
    [401, null, {}, { code: 'AUTH' }],
    [403, null, {}, { code: 'AUTH' }],
    [402, null, {}, { code: 'AUTH' }],
    [400, null, {}, { code: 'INVALID_REQUEST' }],
    [400, 'context_length_exceeded', {}, { code: 'CONTEXT_TOO_LONG' }],
    [413, null, {}, { code: 'CONTEXT_TOO_LONG' }],
    [404, null, {}, { code: 'INVALID_REQUEST' }],
    [422, null, {}, { code: 'INVALID_REQUEST' }],
    [409, null, {}, { code: 'UNKNOWN' }],
  ];
  for (const [status, code, headers, expected] of cases) {
    it(`HTTP ${status}${code ? ` (${code})` : ''} ⇒ ${String(expected.code)}`, async () => {
      const { provider: p } = openai(() => json(status, apiError(status, code), headers));
      const result = await p.complete(request());
      expect(result).toEqual({ status: 'failed', ...expected });
      expect(JSON.stringify(result)).not.toContain('IBAN');
    });
  }

  it('rete ⇒ NETWORK', async () => {
    const { provider: p } = openai(() => {
      throw new TypeError('fetch failed');
    });
    expect(await p.complete(request())).toEqual({ status: 'failed', code: 'NETWORK' });
  });

  it('timeout della richiesta ⇒ TIMEOUT', async () => {
    const { provider: p } = openai(
      (_captured, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Interrotta', 'AbortError')));
        }),
    );
    expect(await p.complete(request({ timeoutMs: 20 }))).toEqual({ status: 'failed', code: 'TIMEOUT' });
  });

  it('annullamento di chi chiama ⇒ UNKNOWN; già annullata ⇒ nessuna chiamata', async () => {
    const controller = new AbortController();
    const { provider: p, calls } = openai(
      (_captured, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Interrotta', 'AbortError')));
          controller.abort();
        }),
    );
    expect(await p.complete(request({ signal: controller.signal }))).toEqual({ status: 'failed', code: 'UNKNOWN' });
    expect(calls).toHaveLength(1);
    expect(await p.complete(request({ signal: controller.signal }))).toEqual({ status: 'failed', code: 'UNKNOWN' });
    expect(calls).toHaveLength(1);
  });

  it('le chiavi non compaiono nel fornitore serializzato', () => {
    const { provider: p } = openai(undefined, { global: GLOBAL_KEY, eu: EU_KEY });
    expect(JSON.stringify(p)).not.toContain(GLOBAL_KEY);
    expect(JSON.stringify(p)).not.toContain(EU_KEY);
  });
});
