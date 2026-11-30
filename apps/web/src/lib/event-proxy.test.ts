import { describe, expect, it, vi } from 'vitest';
import { EVENT_STREAM_API_PATH, eventProxyResponse, eventStreamHeaders, openEventStream } from './event-proxy';

// Tramite del flusso degli eventi (puntata 63): quali intestazioni all'API, apertura con il segnale del browser e il
// tempo massimo, risposta per il browser in streaming, senza cache e senza rinvii. Nessuna logica di dominio.

const sse = (chunks: string[]) =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } },
  );

describe('intestazioni per l’API', () => {
  it('solo Last-Event-ID valido e il tipo atteso; mai il cookie del browser né altro', () => {
    const headers = eventStreamHeaders(new Headers({ 'last-event-id': ' 42 ', cookie: 'altro=1', 'x-forwarded-for': '1.2.3.4' }));
    expect([...headers.entries()].sort()).toEqual([
      ['accept', 'text/event-stream'],
      ['last-event-id', '42'],
    ]);
    expect(eventStreamHeaders(new Headers({ 'last-event-id': 'a'.repeat(41) })).has('last-event-id')).toBe(false);
    expect(eventStreamHeaders(new Headers({ 'last-event-id': 'uno due' })).has('last-event-id')).toBe(false);
    // un valore strano ma breve passa: lo giudica l'API (reset)
    expect(eventStreamHeaders(new Headers({ 'last-event-id': 'abc' })).get('last-event-id')).toBe('abc');
  });
});

describe('apertura', () => {
  it('chiama l’indirizzo del flusso con GET e le intestazioni', async () => {
    const fetcher = vi.fn(async () => sse([]));
    const request = new Request('http://localhost:3000/eventi', { headers: { 'last-event-id': '7' } });
    expect(await openEventStream(request, fetcher)).not.toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [path, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe(EVENT_STREAM_API_PATH);
    expect(init.method).toBe('GET');
    expect(new Headers(init.headers).get('last-event-id')).toBe('7');
  });

  it('il browser che chiude interrompe la richiesta all’API', async () => {
    const browser = new AbortController();
    let upstreamSignal: AbortSignal | undefined;
    const fetcher = async (_path: string, init: RequestInit) => {
      upstreamSignal = init.signal ?? undefined;
      return sse([]);
    };
    await openEventStream({ headers: new Headers(), signal: browser.signal }, fetcher);
    expect(upstreamSignal?.aborted).toBe(false);
    browser.abort();
    expect(upstreamSignal?.aborted).toBe(true);
  });

  it('intestazioni che non arrivano entro il tempo massimo ⇒ null; il tempo non vale dopo l’apertura', async () => {
    const never = (_path: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('interrotta'))));
    expect(await openEventStream({ headers: new Headers(), signal: new AbortController().signal }, never, 20)).toBeNull();

    let upstreamSignal: AbortSignal | undefined;
    await openEventStream(
      { headers: new Headers(), signal: new AbortController().signal },
      async (_path, init) => {
        upstreamSignal = init.signal ?? undefined;
        return sse([]);
      },
      20,
    );
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(upstreamSignal?.aborted).toBe(false);
  });

  it('errore di rete ⇒ null; browser già chiuso ⇒ nessuna richiesta', async () => {
    expect(await openEventStream(new Request('http://localhost/eventi'), async () => Promise.reject(new Error('rete')))).toBeNull();
    const closed = new AbortController();
    closed.abort();
    const fetcher = vi.fn(async () => sse([]));
    expect(await openEventStream({ headers: new Headers(), signal: closed.signal }, fetcher)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('risposta per il browser', () => {
  it('200 SSE ⇒ il corpo così com’è, in streaming, senza cache né trasformazioni', async () => {
    const response = eventProxyResponse(sse(['retry: 5000\n\n', 'id: 3\nevent: domain\ndata: {}\n\n']));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(response.headers.get('x-accel-buffering')).toBe('no');
    expect(await response.text()).toBe('retry: 5000\n\nid: 3\nevent: domain\ndata: {}\n\n');
  });

  it('il primo pezzo arriva prima della fine del flusso (nessun buffer)', async () => {
    let push: ((chunk: string) => void) | undefined;
    const upstream = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          push = (chunk) => controller.enqueue(new TextEncoder().encode(chunk));
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    );
    const reader = eventProxyResponse(upstream).body!.getReader();
    push?.(': keepalive\n\n');
    const { value } = await reader.read();
    expect(new TextDecoder().decode(value)).toBe(': keepalive\n\n');
    await reader.cancel();
  });

  it('401 ⇒ 401 senza rinvio; 429 ⇒ 429; altro, tipo sbagliato o API assente ⇒ 503', async () => {
    const json = (status: number) => new Response('{"code":"X"}', { status, headers: { 'content-type': 'application/json' } });
    const unauthorized = eventProxyResponse(json(401));
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.headers.get('location')).toBeNull();
    expect(eventProxyResponse(json(429)).status).toBe(429);
    expect(eventProxyResponse(json(503)).status).toBe(503);
    expect(eventProxyResponse(json(500)).status).toBe(503);
    expect(eventProxyResponse(new Response('x', { status: 200, headers: { 'content-type': 'text/html' } })).status).toBe(503);
    const none = eventProxyResponse(null);
    expect(none.status).toBe(503);
    expect(none.headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(await none.text()).not.toContain('{');
  });
});
