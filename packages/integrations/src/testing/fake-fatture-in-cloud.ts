import type { FicRawDocument } from './fic-fixtures.js';
import { neverSentError } from './network-errors.js';

// Fatture in Cloud finto, per le prove: risponde come descrive la documentazione (API v2) a
// `GET /c/{company_id}/issued_documents` e `GET /c/{company_id}/received_documents`, con autenticazione Bearer,
// paginazione (`page`, `per_page` al massimo 100, `current_page`, `last_page`, `total`, `next_page_url`), filtro
// `q` sulla data (`date >= 'AAAA-MM-GG'`) e ordinamento per data. Si usa come funzione `fetch` iniettata nel
// fornitore: nessuna rete. Può rispondere 429/403 con `Retry-After`, 401, 5xx, non rispondere (timeout) o cadere.

export type FakeFicBehaviour =
  /** Risposta con questo stato (e `Retry-After`, se indicato), al posto di quella normale. */
  | { kind: 'status'; status: number; retryAfter?: string; body?: unknown }
  /** Errore di rete prima della risposta. */
  | { kind: 'network' }
  /** La connessione non si apre mai (puntata 112): nessun effetto. */
  | { kind: 'not_sent'; code?: string }
  /** Nessuna risposta finché la richiesta non viene interrotta (timeout del chiamante). */
  | { kind: 'hang' }
  /** Prima di rispondere normalmente, esegue `before` (per cambiare i dati a metà lettura). */
  | { kind: 'before'; before: () => void }
  /** Esegue normalmente (una scrittura viene applicata) ma risponde con questo stato, o cade la connessione. */
  | { kind: 'applied-then'; status: number | 'network' };

export interface FakeFicRequest {
  url: URL;
  method: string;
  authorization: string | null;
}

export type FakeFicCollection = 'issued' | 'received';
export type FakeFicEntityKind = 'clients' | 'suppliers';

/** Campi dell'elenco predefinito (`basic`): l'email e la PEC non ci sono, vanno chieste con `fields`. */
const ENTITY_BASIC_FIELDS = ['id', 'code', 'name', 'type', 'vat_number', 'tax_code'];

const ISSUED_TYPES = ['invoice', 'quote', 'proforma', 'receipt', 'delivery_note', 'credit_note', 'order', 'work_report',
  'supplier_order', 'self_own_invoice', 'self_supplier_invoice'];
const RECEIVED_TYPES = ['expense', 'passive_credit_note', 'passive_delivery_note', 'self_invoice'];

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const apiError = (status: number, message: string) => json(status, { error: { message, validation_result: null } });

export class FakeFattureInCloud {
  readonly requests: FakeFicRequest[] = [];
  /** Documenti per raccolta: l'ordine non conta, il servizio li ordina. */
  readonly documents: Record<FakeFicCollection, FicRawDocument[]> = { issued: [], received: [] };
  /** Conti di pagamento dell'azienda (`info/payment_accounts`). */
  paymentAccounts: Array<Record<string, unknown>> = [];
  /** Categorie dei documenti ricevuti (`info/received_document_categories`): testi come li dà il servizio. */
  expenseCategories: unknown[] = [];
  /** Anagrafica (`entities/clients`, `entities/suppliers`): elementi come li dà il servizio, con tutti i campi. */
  readonly entities: Record<FakeFicEntityKind, unknown[]> = { clients: [], suppliers: [] };
  /** Permessi `entity.*:r` che mancano al token: quell'elenco risponde 403. */
  readonly missingEntityScopes = new Set<FakeFicEntityKind>();
  /** Risposta al posto di quella normale per una pagina dell'anagrafica (null ⇒ quella normale). */
  entityResponse: ((kind: FakeFicEntityKind, page: number) => { status: number; body?: unknown; retryAfter?: string } | null) | null = null;
  /** Corpi dei `PUT` ricevuti, come testo, in ordine. */
  readonly writes: Array<{ collection: FakeFicCollection; id: number; body: string }> = [];
  private readonly queue: FakeFicBehaviour[] = [];

  constructor(
    private readonly credentials: { token: string; companyId: string; writeToken?: string },
    readonly baseUrl = 'https://api-v2.fattureincloud.it',
  ) {}

  /** Il documento di una raccolta, se c'è. */
  document(collection: FakeFicCollection, id: number): FicRawDocument | undefined {
    return this.documents[collection].find((document) => Number(document.id) === id);
  }

  /** Comportamenti delle prossime richieste, in ordine; finita la coda, risponde normalmente. */
  script(...behaviours: FakeFicBehaviour[]): this {
    this.queue.push(...behaviours);
    return this;
  }

  /** Aggiunge o sostituisce (stesso `id`) documenti in una raccolta. */
  put(collection: FakeFicCollection, ...documents: FicRawDocument[]): this {
    for (const document of documents) {
      const list = this.documents[collection];
      const index = list.findIndex((existing) => existing.id === document.id);
      if (index >= 0) list[index] = document;
      else list.push(document);
    }
    return this;
  }

  /** Toglie un documento (cancellato in Fatture in Cloud). */
  remove(collection: FakeFicCollection, id: number): this {
    this.documents[collection] = this.documents[collection].filter((document) => document.id !== id);
    return this;
  }

  /** Richieste ricevute per una raccolta. */
  requestsTo(collection: FakeFicCollection): FakeFicRequest[] {
    const path = collection === 'issued' ? '/issued_documents' : '/received_documents';
    return this.requests.filter((request) => request.url.pathname.endsWith(path));
  }

  /** La funzione `fetch` da iniettare nel fornitore. */
  readonly fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const headers = new Headers(init.headers);
    this.requests.push({ url, method: init.method ?? 'GET', authorization: headers.get('authorization') });
    const behaviour = this.queue.shift();
    if (behaviour?.kind === 'network') throw new TypeError('fetch failed');
    if (behaviour?.kind === 'not_sent') throw neverSentError(behaviour.code);
    if (behaviour?.kind === 'hang') {
      return new Promise<Response>((_resolve, reject) => {
        const signal = init.signal;
        const abort = () => reject(signal?.reason ?? new DOMException('Interrotta', 'AbortError'));
        if (signal?.aborted) abort();
        else signal?.addEventListener('abort', abort, { once: true });
      });
    }
    if (behaviour?.kind === 'status') {
      const extra: Record<string, string> = behaviour.retryAfter ? { 'retry-after': behaviour.retryAfter } : {};
      return json(behaviour.status, behaviour.body ?? { error: { message: `Errore ${behaviour.status}` } }, extra);
    }
    if (behaviour?.kind === 'before') behaviour.before();
    const body = typeof init.body === 'string' ? init.body : null;
    const response = this.respond(url, init.method ?? 'GET', headers, body);
    if (behaviour?.kind === 'applied-then') {
      if (behaviour.status === 'network') throw new TypeError('fetch failed');
      return json(behaviour.status, { error: { message: `Errore ${behaviour.status}` } });
    }
    return response;
  };

  private respond(url: URL, method: string, headers: Headers, body: string | null = null): Response {
    const authorization = headers.get('authorization');
    const readToken = authorization === `Bearer ${this.credentials.token}`;
    const writeToken = this.credentials.writeToken !== undefined && authorization === `Bearer ${this.credentials.writeToken}`;
    if (!readToken && !writeToken) {
      return json(401, { error: 'invalid_token', error_description: 'The access token provided is invalid' });
    }
    const single = /^\/c\/([^/]+)\/(issued_documents|received_documents)\/(\d+)$/.exec(url.pathname);
    if (single) {
      if (single[1] !== this.credentials.companyId) return apiError(401, 'Unauthorized company');
      const collection: FakeFicCollection = single[2] === 'issued_documents' ? 'issued' : 'received';
      const id = Number(single[3]);
      const document = this.document(collection, id);
      if (!document) return apiError(404, 'Document not found');
      if (method === 'GET') return json(200, { data: document });
      if (method !== 'PUT') return apiError(405, 'Method not allowed');
      // con un token di scrittura distinto, solo quello scrive
      if (this.credentials.writeToken !== undefined && !writeToken) return apiError(403, 'Insufficient scope');
      let parsed: unknown;
      try {
        parsed = JSON.parse(body ?? '');
      } catch {
        return apiError(422, 'Invalid JSON');
      }
      const data = (parsed as { data?: unknown }).data;
      const list = (data as { payments_list?: unknown } | undefined)?.payments_list;
      if (!data || typeof data !== 'object' || Object.keys(data).length !== 1 || !Array.isArray(list)) {
        return apiError(422, 'Only payments_list expected');
      }
      this.writes.push({ collection, id, body: body ?? '' });
      document.payments_list = list;
      return json(200, { data: document });
    }
    if (/^\/c\/([^/]+)\/info\/payment_accounts$/.test(url.pathname)) {
      if (!url.pathname.startsWith(`/c/${this.credentials.companyId}/`)) return apiError(401, 'Unauthorized company');
      if (method !== 'GET') return apiError(405, 'Method not allowed');
      return json(200, { data: this.paymentAccounts });
    }
    if (/^\/c\/([^/]+)\/info\/received_document_categories$/.test(url.pathname)) {
      if (!url.pathname.startsWith(`/c/${this.credentials.companyId}/`)) return apiError(401, 'Unauthorized company');
      if (method !== 'GET') return apiError(405, 'Method not allowed');
      return json(200, { data: this.expenseCategories });
    }
    if (!readToken) return apiError(403, 'Insufficient scope');
    const entity = /^\/c\/([^/]+)\/entities\/(clients|suppliers)$/.exec(url.pathname);
    if (entity) {
      if (entity[1] !== this.credentials.companyId) return apiError(401, 'Unauthorized company');
      if (method !== 'GET') return apiError(405, 'Method not allowed');
      const kind = entity[2] as FakeFicEntityKind;
      if (this.missingEntityScopes.has(kind)) return apiError(403, 'Insufficient scope');
      const forced = this.entityResponse?.(kind, Number(url.searchParams.get('page') ?? '1'));
      if (forced) return json(forced.status, forced.body ?? { error: {} }, forced.retryAfter ? { 'retry-after': forced.retryAfter } : {});
      const fields = url.searchParams.get('fields')?.split(',') ?? ENTITY_BASIC_FIELDS;
      const items = this.entities[kind].map((item) =>
        typeof item === 'object' && item !== null ? Object.fromEntries(Object.entries(item).filter(([key]) => fields.includes(key))) : item,
      );
      return this.paginated(url, items);
    }
    const match = /^\/c\/([^/]+)\/(issued_documents|received_documents)$/.exec(url.pathname);
    if (!match) return apiError(404, 'Not found');
    if (match[1] !== this.credentials.companyId) return apiError(401, 'Unauthorized company');
    if (method !== 'GET') return apiError(405, 'Method not allowed');
    const collection: FakeFicCollection = match[2] === 'issued_documents' ? 'issued' : 'received';
    const type = url.searchParams.get('type');
    if (!type || !(collection === 'issued' ? ISSUED_TYPES : RECEIVED_TYPES).includes(type)) {
      return apiError(422, 'The type field is required');
    }
    let items = this.documents[collection].filter((document) => document.type === type);
    const q = url.searchParams.get('q');
    if (q) {
      const filter = /^date\s*>=\s*'(\d{4}-\d{2}-\d{2})'$/.exec(q.trim());
      if (!filter) return apiError(422, 'Invalid query');
      const from = filter[1] as string;
      items = items.filter((document) => String(document.date) >= from);
    }
    items = [...items].sort(
      (a, b) =>
        String(a.date).localeCompare(String(b.date)) ||
        String(a.created_at).localeCompare(String(b.created_at)) ||
        Number(a.id) - Number(b.id),
    );
    return this.paginated(url, items);
  }

  private paginated(url: URL, items: readonly unknown[]): Response {
    const page = Number(url.searchParams.get('page') ?? '1');
    const perPage = Number(url.searchParams.get('per_page') ?? '5');
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(perPage) || perPage < 1 || perPage > 100) {
      return apiError(422, 'Invalid pagination');
    }
    const total = items.length;
    const lastPage = Math.max(1, Math.ceil(total / perPage));
    const data = items.slice((page - 1) * perPage, page * perPage);
    const pageUrl = (n: number) => {
      const next = new URL(url);
      next.searchParams.set('page', String(n));
      return next.toString();
    };
    return json(200, {
      current_page: page,
      first_page_url: pageUrl(1),
      from: data.length ? (page - 1) * perPage + 1 : null,
      last_page: lastPage,
      last_page_url: pageUrl(lastPage),
      next_page_url: page < lastPage ? pageUrl(page + 1) : null,
      path: url.origin + url.pathname,
      per_page: perPage,
      prev_page_url: page > 1 ? pageUrl(page - 1) : null,
      to: data.length ? (page - 1) * perPage + data.length : null,
      total,
      data,
    }, { 'ratelimit-hourlyremaining': '999', 'ratelimit-hourlylimit': '1000' });
  }
}
