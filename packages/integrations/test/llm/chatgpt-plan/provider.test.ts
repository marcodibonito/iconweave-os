import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  type AccessTokenResult,
  CHATGPT_ERROR_CODES,
  CHATGPT_FORBIDDEN_FIELDS,
  ChatGptPlanProvider,
  chatGptRequestBody,
  chatGptUsageOf,
  type LLMProviderRequest,
} from '../../../src/index.js';
import { type Captured, fakeFetch, json } from './helpers.js';

// Adattatore di ChatGPT con l'abbonamento contro un servizio finto in streaming (eventi SSE della Responses API):
// nessuna rete, nessun token vero.

const PROMPT = 'Testo riservato del prompt: IBAN IT60X0542811101000000123456';
const TOKEN = 'accesso-finto';

class FakeSession {
  rejected = 0;
  calls = 0;
  constructor(private readonly result: AccessTokenResult = { ok: true, accessToken: TOKEN }) {}
  async accessToken(): Promise<AccessTokenResult> {
    this.calls += 1;
    return this.result;
  }
  markRejected(): void {
    this.rejected += 1;
  }
}

const request = <T>(fields: Partial<LLMProviderRequest<T>> = {}): LLMProviderRequest<T> => ({
  system: 'Sei un assistente.',
  messages: [{ role: 'user', text: PROMPT }],
  maxTokens: 1024,
  timeoutMs: 5_000,
  modelId: 'gpt-6.1-sol',
  routeConfig: {},
  effort: 'high',
  ...fields,
});

const responseObject = (fields: Record<string, unknown> = {}) => ({
  id: 'resp_finto',
  object: 'response',
  created_at: 1_794_900_000,
  model: 'gpt-6.1-sol-2026-11-01',
  status: 'completed',
  output: [],
  usage: { input_tokens: 120, input_tokens_details: { cached_tokens: 20 }, output_tokens: 15, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 135 },
  ...fields,
});

type Event = Record<string, unknown> & { type: string };

const sse = (events: Event[], { withEventLine = true } = {}) =>
  new Response(
    events.map((e, i) => `${withEventLine ? `event: ${e.type}\n` : ''}data: ${JSON.stringify({ sequence_number: i, ...e })}\n\n`).join(''),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );

const deltas = (...parts: string[]): Event[] => parts.map((delta) => ({ type: 'response.output_text.delta', item_id: 'm', output_index: 0, content_index: 0, delta }));

const completed = (fields: Record<string, unknown> = {}): Event => ({ type: 'response.completed', response: responseObject(fields) });

function provider(responder: (captured: Captured) => Response | Promise<Response>, session = new FakeSession()) {
  const service = fakeFetch(responder);
  return { provider: new ChatGptPlanProvider({ session, fetch: service.fetch }), calls: service.calls, session };
}

const apiError = (status: number, code: string | null, param: string | null = null) =>
  json(status, { error: { message: `Errore che ripete il prompt: ${PROMPT}`, type: 'invalid_request_error', param, code } });

describe('richiesta', () => {
  it('solo POST https://api.openai.com/v1/responses con Bearer, store false e stream true', async () => {
    const { provider: p, calls } = provider(() => sse([...deltas('Ciao'), completed()]));
    const result = await p.complete(request());
    expect(result).toMatchObject({ status: 'completed', text: 'Ciao' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/responses');
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(calls[0]?.headers['openai-organization']).toBeUndefined();
    expect(calls[0]?.headers['openai-project']).toBeUndefined();
    const body = calls[0]?.body ?? {};
    expect(body.store).toBe(false);
    expect(body.stream).toBe(true);
    expect(body.model).toBe('gpt-6.1-sol');
    expect(body.instructions).toBe('Sei un assistente.');
    expect(body.input).toEqual([{ role: 'user', content: PROMPT }]);
  });

  it('nessun campo vietato dall’anteprima, nemmeno con schema, conversazione e ragionamento richiesto', async () => {
    const { provider: p, calls } = provider(() => sse([...deltas('{"ok":true}'), completed()]));
    await p.complete(
      request({
        outputSchema: z.object({ ok: z.boolean() }),
        messages: [
          { role: 'user', text: 'uno' },
          { role: 'assistant', text: 'due' },
          { role: 'user', text: 'tre' },
        ],
        effort: 'max',
        maxTokens: 99,
      }),
    );
    const body = calls[0]?.body ?? {};
    for (const field of CHATGPT_FORBIDDEN_FIELDS) expect(body).not.toHaveProperty(field);
    for (const field of ['background', 'conversation', 'metadata', 'prompt', 'temperature', 'top_p', 'truncation', 'user', 'previous_response_id', 'max_output_tokens']) {
      expect(CHATGPT_FORBIDDEN_FIELDS).toContain(field);
    }
    expect(Object.keys(body).sort()).toEqual(['input', 'instructions', 'model', 'store', 'stream', 'text']);
    // mai un elemento di sistema esplicito: le istruzioni stanno in `instructions`
    expect((body.input as Array<{ role: string }>).map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(body.text).toEqual({
      format: { type: 'json_schema', name: 'risposta', strict: true, schema: expect.objectContaining({ type: 'object' }) },
    });
  });

  it('corpo puro: sempre store false e stream true; niente istruzioni vuote', () => {
    const body = chatGptRequestBody(request({ system: '' }));
    expect(body).toEqual({ model: 'gpt-6.1-sol', input: [{ role: 'user', content: PROMPT }], store: false, stream: true });
  });

  it('configurazione non vuota o richiesta malformata: rifiutata prima di chiedere il token', async () => {
    const session = new FakeSession();
    const { provider: p, calls } = provider(() => sse([completed()]), session);
    expect(await p.complete(request({ routeConfig: { endpoint: 'eu' } as never }))).toEqual({ status: 'failed', code: 'INVALID_REQUEST' });
    expect(await p.complete(request({ messages: [] }))).toEqual({ status: 'failed', code: 'INVALID_REQUEST' });
    expect(p.supportsRouteConfig({})).toBe(true);
    expect(p.supportsRouteConfig({ endpoint: 'global' } as never)).toBe(false);
    expect(calls).toHaveLength(0);
    expect(session.calls).toBe(0);
  });

  it('da riautorizzare (o file non valido): AUTH senza contattare OpenAI', async () => {
    const { provider: p, calls } = provider(() => sse([completed()]), new FakeSession({ ok: false, code: 'AUTH' }));
    expect(await p.complete(request())).toEqual({ status: 'failed', code: 'AUTH' });
    expect(calls).toHaveLength(0);
  });

  it('rinnovo transitorio non riuscito: il codice della sessione, nessuna chiamata', async () => {
    const { provider: p, calls } = provider(() => sse([completed()]), new FakeSession({ ok: false, code: 'NETWORK' }));
    expect(await p.complete(request())).toEqual({ status: 'failed', code: 'NETWORK' });
    expect(calls).toHaveLength(0);
  });
});

describe('flusso di eventi', () => {
  it('testo raccolto dai delta, uso dei token da response.completed', async () => {
    const { provider: p } = provider(() => sse([{ type: 'response.created', response: responseObject({ status: 'in_progress' }) }, ...deltas('Buon', 'giorno'), completed()]));
    expect(await p.complete(request())).toEqual({
      status: 'completed',
      text: 'Buongiorno',
      parsed: null,
      usage: { input: 100, output: 15, cacheRead: 20, cacheWrite: 0 },
      modelId: 'gpt-6.1-sol-2026-11-01',
      stopReason: 'completed',
    });
  });

  it('eventi senza la riga event: (solo data) funzionano lo stesso', async () => {
    const { provider: p } = provider(() => sse([...deltas('ok'), completed()], { withEventLine: false }));
    expect(await p.complete(request())).toMatchObject({ status: 'completed', text: 'ok' });
  });

  it('testo nella risposta completata se i delta mancano', async () => {
    const output = [{ type: 'message', id: 'm', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'dal finale', annotations: [] }] }];
    const { provider: p } = provider(() => sse([completed({ output })]));
    expect(await p.complete(request())).toMatchObject({ status: 'completed', text: 'dal finale' });
  });

  it('flusso finito senza response.completed: mai un successo', async () => {
    const { provider: p } = provider(() => sse(deltas('a metà')));
    expect(await p.complete(request())).toEqual({ status: 'failed', code: 'UNKNOWN' });
  });

  it('response.incomplete: fallito (o rifiuto per content_filter)', async () => {
    const incomplete = (reason: string) => ({ type: 'response.incomplete', response: responseObject({ status: 'incomplete', incomplete_details: { reason } }) });
    expect(await provider(() => sse([...deltas('x'), incomplete('max_output_tokens')])).provider.complete(request())).toMatchObject({
      status: 'failed',
      code: 'UNKNOWN',
    });
    expect(await provider(() => sse([incomplete('content_filter')])).provider.complete(request())).toMatchObject({
      status: 'refused',
      category: 'content_filter',
    });
  });

  it('rifiuto del modello riconosciuto (evento o contenuto refusal)', async () => {
    const byEvent = provider(() => sse([{ type: 'response.refusal.delta', item_id: 'm', output_index: 0, content_index: 0, delta: 'No' }, completed()]));
    expect(await byEvent.provider.complete(request())).toEqual({ status: 'refused', category: null, usage: { input: 100, output: 15, cacheRead: 20, cacheWrite: 0 } });
    const output = [{ type: 'message', id: 'm', role: 'assistant', status: 'completed', content: [{ type: 'refusal', refusal: 'No' }] }];
    expect(await provider(() => sse([completed({ output })])).provider.complete(request())).toMatchObject({ status: 'refused' });
  });

  it('risposta strutturata: ricontrollata con lo schema Zod', async () => {
    const schema = z.object({ voto: z.number().int() });
    expect(await provider(() => sse([...deltas('{"voto":', '7}'), completed()])).provider.complete(request({ outputSchema: schema }))).toMatchObject({
      status: 'completed',
      parsed: { voto: 7 },
    });
    expect(await provider(() => sse([...deltas('{"voto":"sette"}'), completed()])).provider.complete(request({ outputSchema: schema }))).toMatchObject({
      status: 'failed',
      code: 'OUTPUT_INVALID',
    });
    expect(await provider(() => sse([...deltas('non json'), completed()])).provider.complete(request({ outputSchema: schema }))).toMatchObject({
      status: 'failed',
      code: 'OUTPUT_INVALID',
    });
  });

  it('uso dei token: cached tolti dall’ingresso, valori strani a zero', () => {
    expect(chatGptUsageOf({ input_tokens: 10, input_tokens_details: { cached_tokens: 50 }, output_tokens: 3 } as never)).toEqual({
      input: 0,
      output: 3,
      cacheRead: 10,
      cacheWrite: 0,
    });
    expect(chatGptUsageOf(null)).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  });
});

describe('errori documentati', () => {
  const cases: Array<[string, number, string]> = [
    ['subscription_sharing_usage_limit_exceeded', 429, 'RATE_LIMITED'],
    ['subscription_sharing_usage_unavailable', 503, 'OVERLOADED'],
    ['subscription_sharing_user_unavailable', 503, 'OVERLOADED'],
    ['subscription_sharing_user_not_eligible', 403, 'AUTH'],
    ['subscription_sharing_unsupported_capability', 400, 'INVALID_REQUEST'],
    ['subscription_sharing_route_not_supported', 403, 'INVALID_REQUEST'],
    ['subscription_sharing_invalid_user', 401, 'AUTH'],
    ['chatpass_v2_scope_not_authorized', 403, 'AUTH'],
    ['chatpass_v2_invalid_authorization_context', 403, 'AUTH'],
  ];

  it('tabella dei codici: copre ogni codice della guida', () => {
    for (const [code, , ours] of cases) expect(CHATGPT_ERROR_CODES[code]).toBe(ours);
  });

  it.each(cases)('HTTP %s (%i) ⇒ %s, una sola richiesta, mai un’attesa inventata, mai il testo', async (code, status, ours) => {
    const { provider: p, calls } = provider(() => apiError(status, code, code.endsWith('capability') ? 'text.format' : null), new FakeSession());
    const result = await p.complete(request({ outputSchema: z.object({ a: z.string() }) }));
    expect(result).toEqual({ status: 'failed', code: ours });
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain('IBAN');
  });

  it('limite d’uso anche con Retry-After: nessuna ora di ripresa riportata', async () => {
    const { provider: p } = provider(() =>
      json(429, { error: { message: 'limite', type: 'x', param: null, code: 'subscription_sharing_usage_limit_exceeded' } }, { 'retry-after': '3600' }),
    );
    expect(await p.complete(request())).toEqual({ status: 'failed', code: 'RATE_LIMITED' });
  });

  it.each(cases)('response.failed %s durante il flusso ⇒ %s', async (code, _status, ours) => {
    const { provider: p, calls } = provider(() =>
      sse([...deltas('inizio'), { type: 'response.failed', response: responseObject({ status: 'failed', error: { code, message: PROMPT } }) }]),
    );
    expect(await p.complete(request())).toMatchObject({ status: 'failed', code: ours });
    expect(calls).toHaveLength(1);
  });

  it('evento error nel flusso con un codice del piano ⇒ tradotto', async () => {
    const { provider: p } = provider(() =>
      sse([...deltas('inizio'), { type: 'error', code: 'subscription_sharing_usage_limit_exceeded', message: PROMPT, param: null }]),
    );
    expect(await p.complete(request())).toMatchObject({ status: 'failed', code: 'RATE_LIMITED' });
  });

  it('401 ⇒ la sessione rinnoverà alla prossima richiesta; nessuna cancellazione qui', async () => {
    const session = new FakeSession();
    const { provider: p } = provider(() => apiError(401, 'subscription_sharing_invalid_user'), session);
    await p.complete(request());
    expect(session.rejected).toBe(1);
  });

  it('ammissione diretta senza codice strutturato ({"detail": …}): dallo stato HTTP', async () => {
    const detail = (status: number) => () => json(status, { detail: `messaggio ${PROMPT}` });
    expect(await provider(detail(401)).provider.complete(request())).toEqual({ status: 'failed', code: 'AUTH' });
    expect(await provider(detail(403)).provider.complete(request())).toEqual({ status: 'failed', code: 'AUTH' });
    expect(await provider(detail(503)).provider.complete(request())).toEqual({ status: 'failed', code: 'OVERLOADED' });
  });

  it('rete giù ⇒ NETWORK; attesa oltre il tetto ⇒ TIMEOUT', async () => {
    const down = provider(() => {
      throw new TypeError('fetch failed');
    });
    expect(await down.provider.complete(request())).toEqual({ status: 'failed', code: 'NETWORK' });
    // non risponde mai: si ferma solo con l'annullamento, come il fetch vero
    const slow = provider(
      (captured) =>
        new Promise<Response>((_, fail) => {
          captured.signal?.addEventListener('abort', () => fail(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        }),
    );
    expect(await slow.provider.complete(request({ timeoutMs: 30 }))).toEqual({ status: 'failed', code: 'TIMEOUT' });
  });

  it('annullamento di chi chiama prima di partire: nessuna richiesta', async () => {
    const controller = new AbortController();
    controller.abort();
    const { provider: p, calls } = provider(() => sse([completed()]));
    expect(await p.complete(request({ signal: controller.signal }))).toEqual({ status: 'failed', code: 'UNKNOWN' });
    expect(calls).toHaveLength(0);
  });
});
