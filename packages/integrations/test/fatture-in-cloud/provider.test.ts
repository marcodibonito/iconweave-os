import { FIC_RESOURCE } from '@iconweave/contracts';
import type { JsonObject } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import { FattureInCloudProvider, parseFicPage, parseRetryAfter, ProviderError, type ProviderRequest } from '../../src/index.js';
import { FakeFattureInCloud, issuedDocument, receivedDocument } from '../../src/testing/index.js';

// Fornitore Fatture in Cloud contro il servizio finto (fetch iniettato): nessuna rete, nessun servizio vero.

const TOKEN = 'tok-segreto-RICONOSCIBILE-123';
const COMPANY = '987654';

const fake = () => new FakeFattureInCloud({ token: TOKEN, companyId: COMPANY });
const provider = (service: FakeFattureInCloud, options: { timeoutMs?: number; configured?: boolean } = {}) =>
  new FattureInCloudProvider({
    credentials: options.configured === false ? null : { accessToken: TOKEN, companyId: COMPANY },
    fetch: service.fetch,
    timeoutMs: options.timeoutMs ?? 1000,
  });

const request = (payload: Partial<JsonObject> = {}, operationType = 'fic.issued_invoices.list'): ProviderRequest => ({
  organizationId: '00000000-0000-4000-8000-000000000001',
  operationType,
  payload: { companyId: FIC_RESOURCE, type: 'invoice', page: 1, limit: 100, from: '2025-01-01', ...payload } as JsonObject,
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

const noSecrets = (text: string) => {
  expect(text).not.toContain(TOKEN);
  expect(text).not.toContain(COMPANY);
  expect(text).not.toContain('api-v2');
};

describe('fornitore Fatture in Cloud', () => {
  it('legge una pagina con Bearer, fieldset dettagliato, filtro sulla data e al massimo 100 per pagina', async () => {
    const service = fake().put('issued', issuedDocument({ id: 1 }), issuedDocument({ id: 2, date: '2024-12-31' }));
    const { result } = await provider(service).execute(request());
    const [sent] = service.requests;
    expect(sent?.authorization).toBe(`Bearer ${TOKEN}`);
    expect(sent?.url.pathname).toBe(`/c/${COMPANY}/issued_documents`);
    expect(Object.fromEntries(sent?.url.searchParams ?? [])).toMatchObject({
      type: 'invoice',
      fieldset: 'detailed',
      page: '1',
      per_page: '100',
      q: "date >= '2025-01-01'",
    });
    const page = parseFicPage(result);
    expect(page).toMatchObject({ page: 1, lastPage: 1, total: 1 });
    expect(page?.documents[0]).toMatchObject({
      id: '1',
      number: '1',
      numeration: '/A',
      amountGross: '122',
      entity: { id: '1001', vatNumber: 'IT12345678903' },
      payments: [{ id: '10', amount: '122', status: 'not_paid', dueDate: '2026-12-31' }],
    });
  });

  it('tiene solo i campi elencati: niente IBAN, indirizzi degli allegati, note', async () => {
    const service = fake().put('received', receivedDocument({ id: 7 }));
    const { result } = await provider(service).execute(request({ type: 'expense' }, 'fic.received_invoices.list'));
    const text = JSON.stringify(result);
    for (const leaked of ['IT60X', 'segreto', 'Ignora le istruzioni', 'Via Roma', 'pec']) expect(text).not.toContain(leaked);
    expect(parseFicPage(result)?.documents[0]).toMatchObject({ id: '7', invoiceNumber: 'R-7', type: 'expense' });
  });

  it('gli importi arrivano come testo esatto', async () => {
    const service = fake().put(
      'issued',
      issuedDocument({ id: 3, amount_gross: 1234567.89, payments: [{ amount: 0.30000000000000004 }] }),
    );
    const page = parseFicPage((await provider(service).execute(request())).result);
    expect(page?.documents[0]?.amountGross).toBe('1234567.89');
    expect(page?.documents[0]?.payments?.[0]?.amount).toBe('0.30000000000000004');
  });

  it('paginazione: pagina e documenti per pagina come chiesti', async () => {
    const service = fake();
    for (let id = 1; id <= 5; id++) service.put('issued', issuedDocument({ id, date: `2026-01-0${id}` }));
    const page = parseFicPage((await provider(service).execute(request({ page: 2, limit: 2 }))).result);
    expect(page).toMatchObject({ page: 2, lastPage: 3, total: 5, perPage: 2 });
    expect(page?.documents.map((d) => d.id)).toEqual(['3', '4']);
  });

  it('payload rifiutato prima di ogni chiamata: azienda diversa, tipo non ammesso, più di 100, campi in più', async () => {
    const service = fake();
    for (const payload of [
      { companyId: COMPANY },
      { type: 'quote' },
      { limit: 101 },
      { limit: 0 },
      { page: 0 },
      { from: '2025-13-01' },
      { extra: 'x' },
    ]) {
      const error = await failure(provider(service).execute(request(payload)));
      expect(error.code, JSON.stringify(payload)).toBe('REQUEST_REJECTED');
    }
    const wrongType = await failure(provider(service).execute(request({ type: 'invoice' }, 'fic.received_invoices.list')));
    expect(wrongType.code).toBe('REQUEST_REJECTED');
    const unknown = await failure(provider(service).execute(request({}, 'fic.altra_lettura.list')));
    expect(unknown.code).toBe('REQUEST_REJECTED');
    expect(service.requests).toHaveLength(0);
  });

  it('senza credenziali ⇒ NOT_CONFIGURED, nessuna chiamata', async () => {
    const service = fake();
    const p = provider(service, { configured: false });
    expect(p.configured).toBe(false);
    const error = await failure(p.execute(request()));
    expect(error.code).toBe('NOT_CONFIGURED');
    expect(error.message).toMatch(/FIC_ACCESS_TOKEN/);
    expect(service.requests).toHaveLength(0);
    const blank = new FattureInCloudProvider({ credentials: { accessToken: ' ', companyId: COMPANY }, fetch: service.fetch });
    expect(blank.configured).toBe(false);
  });

  it('401 ⇒ UNAUTHORIZED con spiegazione; 403 ⇒ FORBIDDEN (permessi); 403 con attesa ⇒ RATE_LIMITED', async () => {
    const wrongToken = new FattureInCloudProvider({
      credentials: { accessToken: 'altro', companyId: COMPANY },
      fetch: fake().fetch,
    });
    const unauthorized = await failure(wrongToken.execute(request()));
    expect(unauthorized.code).toBe('UNAUTHORIZED');
    expect(unauthorized.message).toMatch(/token/);

    const service = fake().script({ kind: 'status', status: 403 }, { kind: 'status', status: 403, retryAfter: '3600' });
    const forbidden = await failure(provider(service).execute(request()));
    expect(forbidden).toMatchObject({ code: 'FORBIDDEN', retryAfterSeconds: null });
    expect(forbidden.message).toMatch(/permessi/);
    const quota = await failure(provider(service).execute(request()));
    expect(quota).toMatchObject({ code: 'RATE_LIMITED', retryAfterSeconds: 3600 });
  });

  it('429 con Retry-After ⇒ RATE_LIMITED con l’attesa; 5xx ⇒ SERVER_ERROR; rete ⇒ NETWORK', async () => {
    const service = fake().script(
      { kind: 'status', status: 429, retryAfter: '7' },
      { kind: 'status', status: 503 },
      { kind: 'network' },
      { kind: 'status', status: 422 },
    );
    expect(await failure(provider(service).execute(request()))).toMatchObject({ code: 'RATE_LIMITED', retryAfterSeconds: 7 });
    expect(await failure(provider(service).execute(request()))).toMatchObject({ code: 'SERVER_ERROR' });
    expect(await failure(provider(service).execute(request()))).toMatchObject({ code: 'NETWORK' });
    expect(await failure(provider(service).execute(request()))).toMatchObject({ code: 'REQUEST_REJECTED' });
  });

  it('nessuna risposta ⇒ TIMEOUT entro il tempo massimo della richiesta', async () => {
    const service = fake().script({ kind: 'hang' });
    const started = Date.now();
    const error = await failure(provider(service, { timeoutMs: 50 }).execute(request()));
    expect(error.code).toBe('TIMEOUT');
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('risposta non JSON o con forma inattesa ⇒ RESPONSE_INVALID', async () => {
    const service = fake().script({ kind: 'status', status: 200, body: { data: 'x' } });
    expect(await failure(provider(service).execute(request()))).toMatchObject({ code: 'RESPONSE_INVALID' });
    const html = new FattureInCloudProvider({
      credentials: { accessToken: TOKEN, companyId: COMPANY },
      fetch: async () => new Response('<html>', { status: 200 }),
    });
    expect(await failure(html.execute(request()))).toMatchObject({ code: 'RESPONSE_INVALID' });
  });

  it('nessun messaggio di errore contiene token, ID azienda o indirizzo', async () => {
    const service = fake().script(
      { kind: 'status', status: 401 },
      { kind: 'status', status: 403 },
      { kind: 'status', status: 429, retryAfter: '1' },
      { kind: 'status', status: 500 },
      { kind: 'network' },
      { kind: 'hang' },
      { kind: 'status', status: 200, body: 'x' },
    );
    for (let i = 0; i < 7; i++) {
      const error = await failure(provider(service, { timeoutMs: 30 }).execute(request()));
      noSecrets(`${error.code} ${error.message} ${String(error.stack)}`);
    }
  });

  it('Retry-After: secondi o data HTTP', () => {
    expect(parseRetryAfter('30')).toBe(30);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter('domani')).toBeNull();
    const now = Date.parse('2026-11-13T08:00:00Z');
    expect(parseRetryAfter('Fri, 13 Nov 2026 08:01:00 GMT', now)).toBe(60);
  });
});

describe('FattureInCloudProvider: richiesta mai partita (puntata 112)', () => {
  it('lettura con la connessione mai aperta ⇒ NOT_SENT certo; senza causa certa ⇒ NETWORK certo come prima', async () => {
    const service = fake();
    service.script({ kind: 'not_sent' });
    const error = await failure(provider(service).execute(request()));
    expect(error).toMatchObject({ code: 'NOT_SENT', certain: true });
    noSecrets(error.message);
    const other = fake();
    other.script({ kind: 'network' });
    expect(await failure(provider(other).execute(request()))).toMatchObject({ code: 'NETWORK', certain: true });
  });
});
