import { FIC_RESOURCE } from '@iconweave/contracts';
import type { JsonObject } from '@iconweave/core';
import { ProviderError, type ProviderRequest, type ProviderSuccess, type ToolProvider } from '../tool-provider.js';
import { ExactJsonError, ExactNumber, parseExactJson } from './json.js';
import { requestNeverSent } from '../network-failure.js';

// Fornitore Fatture in Cloud (API v2), in sola lettura. Verificato sulla documentazione ufficiale il 13/11/2026:
// `GET /c/{company_id}/issued_documents` e `GET /c/{company_id}/received_documents`, autenticazione Bearer, `type`
// obbligatorio, `fieldset=detailed` per avere le rate (`payments_list`), `per_page` al massimo 100, filtro `q`.
// Lo chiama solo il Tool Gateway. Le credenziali le riceve dal worker e non escono mai: né nei messaggi di errore,
// né nel risultato, né nei log. Nel payload l'azienda è un alias (`FIC_RESOURCE`), mai il suo identificativo.
// Legge anche i conti di pagamento dell'azienda (`GET /c/{company_id}/info/payment_accounts`, puntata 58), che servono
// a registrare incassi e pagamenti, e le categorie dei documenti ricevuti (`GET /c/{company_id}/info/
// received_document_categories`, puntata 59), che sono le categorie delle spese, e l'anagrafica di clienti e fornitori
// (`GET /c/{company_id}/entities/clients|suppliers`, puntata 102), da cui escono solo identificativo, email e se c'è una
// PEC. Nessuna operazione di scrittura qui: la scrittura è un fornitore a parte, con un
// token distinto (`write-provider.ts`).

export const FIC_PROVIDER_NAME = 'fatture-in-cloud';
export const FIC_DEFAULT_BASE_URL = 'https://api-v2.fattureincloud.it';

export interface FattureInCloudCredentials {
  accessToken: string;
  companyId: string;
}

export interface FattureInCloudProviderOptions {
  /** Null se il worker non ha `FIC_ACCESS_TOKEN` e `FIC_COMPANY_ID`: ogni lettura chiude con `NOT_CONFIGURED`. */
  credentials: FattureInCloudCredentials | null;
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  baseUrl?: string;
  /** Tempo massimo di ogni richiesta; deve stare sotto il timeout del Gateway. Predefinito 20 s. */
  timeoutMs?: number;
}

/** Tipi di documento letti, per verso. Nient'altro (preventivi, ordini, DDT…) entra nell'importazione. */
export const FIC_DOCUMENT_TYPES = {
  'fic.issued_invoices.list': ['invoice', 'credit_note'],
  'fic.received_invoices.list': ['expense', 'passive_credit_note'],
} as const;

type ReadOperation = keyof typeof FIC_DOCUMENT_TYPES;

/** Lettura dei conti di pagamento (puntata 58). */
export const FIC_PAYMENT_ACCOUNTS_LIST = 'fic.payment_accounts.list';

/** Lettura delle categorie dei documenti ricevuti, cioè delle spese (puntata 59). */
export const FIC_EXPENSE_CATEGORIES_LIST = 'fic.received_document_categories.list';

/** Tetto delle categorie lette e della lunghezza di un nome (come il CHECK della 0058). */
export const FIC_EXPENSE_CATEGORIES_MAX = 500;
export const FIC_EXPENSE_CATEGORY_MAX_LENGTH = 200;

/** Letture dell'anagrafica (puntata 102): raccolta dell'API per operazione. */
export const FIC_CONTACT_COLLECTIONS = { 'fic.clients.list': 'clients', 'fic.suppliers.list': 'suppliers' } as const;

/** Campi chiesti: l'elenco predefinito dell'API non porta le email. */
export const FIC_CONTACT_FIELDS = 'id,email,certified_email';
/** Testo tenuto del campo email: oltre non può essere un indirizzo, e tagliato non lo diventa (il massimo è 254). */
const CONTACT_EMAIL_TEXT_MAX = 1000;

/** Cliente o fornitore, ridotto ai campi usati. Della PEC si dice solo se c'è: l'indirizzo non esce da qui. */
export type FicContactRecord = { id: string; email: string | null; hasCertifiedEmail: boolean };

/** Una pagina dell'anagrafica. */
export type FicContactPageRecord = { page: number; lastPage: number; contacts: FicContactRecord[] };

/** Conto di pagamento dell'azienda su Fatture in Cloud, ridotto ai campi usati. L'IBAN è del conto dell'azienda. */
export type FicPaymentAccountRecord = {
  id: string | null;
  name: string | null;
  type: string | null;
  iban: string | null;
};

/** Rata come la restituisce il servizio, ridotta ai campi usati; numeri come testo esatto. */
export type FicPaymentRecord = {
  id: string | null;
  amount: string | null;
  dueDate: string | null;
  paidDate: string | null;
  status: string | null;
};

/** Cliente o fornitore del documento, ridotto ai campi usati (niente IBAN, indirizzi, note). */
export type FicEntityRecord = {
  id: string | null;
  name: string | null;
  vatNumber: string | null;
  taxCode: string | null;
  type: string | null;
};

/** Documento ridotto ai campi usati. Testi e numeri sono dati: nessuno diventa un comando. */
export type FicDocumentRecord = {
  id: string | null;
  type: string | null;
  /** Emessi: numero e serie (`number`, `numeration`). Ricevuti: `invoice_number`. */
  number: string | null;
  numeration: string | null;
  invoiceNumber: string | null;
  date: string | null;
  currency: string | null;
  amountNet: string | null;
  amountVat: string | null;
  amountGross: string | null;
  amountWithholdingTax: string | null;
  amountOtherWithholdingTax: string | null;
  splitPayment: boolean | null;
  /** Categoria del documento ricevuto (al più 200 caratteri, come l'elenco delle categorie); null se assente. */
  category: string | null;
  entity: FicEntityRecord | null;
  /** Null se il documento non porta l'elenco delle rate. */
  payments: FicPaymentRecord[] | null;
};

/** Una pagina dell'elenco. */
export type FicPageRecord = {
  page: number;
  lastPage: number;
  total: number;
  perPage: number;
  documents: FicDocumentRecord[];
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TEXT_MAX = 300;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof ExactNumber);

const text = (value: unknown, max = TEXT_MAX): string | null => (typeof value === 'string' ? value.slice(0, max) : null);

/** Numero (testo esatto) o testo: gli identificativi e gli importi arrivano come numeri JSON. */
const scalar = (value: unknown): string | null =>
  value instanceof ExactNumber ? value.source : typeof value === 'string' ? value.slice(0, 60) : null;

const integer = (value: unknown): number | null => {
  if (!(value instanceof ExactNumber) || !/^\d{1,9}$/.test(value.source)) return null;
  return Number(value.source);
};

function projectEntity(value: unknown): FicEntityRecord | null {
  if (!isObject(value)) return null;
  return {
    id: scalar(value.id),
    name: text(value.name),
    vatNumber: text(value.vat_number, 40),
    taxCode: text(value.tax_code, 40),
    type: text(value.type, 20),
  };
}

function projectPayment(value: unknown): FicPaymentRecord {
  const item = isObject(value) ? value : {};
  return {
    id: scalar(item.id),
    amount: scalar(item.amount),
    dueDate: text(item.due_date, 10),
    paidDate: text(item.paid_date, 10),
    status: text(item.status, 30),
  };
}

/** Testo del campo email entro il tetto: un indirizzo tagliato a metà non deve sembrarne un altro, quindi si toglie. */
function contactEmailText(value: string | null): string | null {
  if (value === null || value.length <= CONTACT_EMAIL_TEXT_MAX) return value;
  const cut = value.slice(0, CONTACT_EMAIL_TEXT_MAX);
  if (/[\s,;]/u.test(value.charAt(CONTACT_EMAIL_TEXT_MAX))) return cut;
  const whole = cut.replace(/[^\s,;]+$/u, '');
  return /[^\s,;]/u.test(whole) ? whole : cut;
}

function projectContact(value: unknown): FicContactRecord {
  // Nessun messaggio ripete il valore ricevuto: è un dato personale.
  const invalid = () => new ProviderError('RESPONSE_INVALID', 'Cliente o fornitore non valido nella risposta.', true);
  if (!isObject(value)) throw invalid();
  const id = scalar(value.id);
  const { email = null, certified_email: certified = null } = value;
  if (id === null || !/^[0-9]{1,19}$/.test(id)) throw invalid();
  if ((email !== null && typeof email !== 'string') || (certified !== null && typeof certified !== 'string')) throw invalid();
  return { id, email: contactEmailText(email), hasCertifiedEmail: certified !== null && certified.trim() !== '' };
}

function projectDocument(value: unknown): FicDocumentRecord {
  if (!isObject(value)) throw new ProviderError('RESPONSE_INVALID', 'Documento non valido nella risposta.', true);
  const currency = isObject(value.currency) ? text(value.currency.id, 3) : null;
  return {
    id: scalar(value.id),
    type: text(value.type, 40),
    number: scalar(value.number),
    numeration: text(value.numeration, 40),
    invoiceNumber: text(value.invoice_number, 60),
    date: text(value.date, 10),
    currency,
    amountNet: scalar(value.amount_net),
    amountVat: scalar(value.amount_vat),
    amountGross: scalar(value.amount_gross),
    amountWithholdingTax: scalar(value.amount_withholding_tax),
    amountOtherWithholdingTax: scalar(value.amount_other_withholding_tax),
    splitPayment: typeof value.use_split_payment === 'boolean' ? value.use_split_payment : null,
    category: text(value.category, FIC_EXPENSE_CATEGORY_MAX_LENGTH),
    entity: projectEntity(value.entity),
    payments: Array.isArray(value.payments_list) ? value.payments_list.map(projectPayment) : null,
  };
}

/** Attesa chiesta dal servizio (`Retry-After`): secondi interi o data HTTP. Null se assente o illeggibile. */
export function parseRetryAfter(header: string | null, now = Date.now()): number | null {
  if (header === null) return null;
  const trimmed = header.trim();
  if (/^\d{1,9}$/.test(trimmed)) return Number(trimmed);
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.ceil((at - now) / 1000));
}

/** Errori del servizio tradotti in codici e messaggi che spiegano cosa fare. Mai credenziali o indirizzi. */
function httpError(status: number, retryAfter: number | null): ProviderError {
  if (status === 401) {
    return new ProviderError(
      'UNAUTHORIZED',
      'Fatture in Cloud ha rifiutato le credenziali (401): il token è errato, scaduto o revocato, oppure l\'ID ' +
        "dell'azienda non corrisponde al token. Controlla FIC_ACCESS_TOKEN e FIC_COMPANY_ID nel file .env del worker.",
      true,
    );
  }
  if (status === 403 && retryAfter !== null) {
    return new ProviderError(
      'RATE_LIMITED',
      'Fatture in Cloud ha raggiunto il limite di richieste orario o mensile (403 con attesa).',
      true,
      { retryAfterSeconds: retryAfter },
    );
  }
  if (status === 403) {
    return new ProviderError(
      'FORBIDDEN',
      'Fatture in Cloud ha negato la lettura (403): al token mancano i permessi di sola lettura (fatture emesse, ' +
        'note di credito emesse, documenti ricevuti, clienti, fornitori) oppure la licenza è scaduta.',
      true,
    );
  }
  if (status === 429) {
    return new ProviderError('RATE_LIMITED', 'Fatture in Cloud chiede di rallentare (429).', true, {
      retryAfterSeconds: retryAfter,
    });
  }
  if (status >= 500) return new ProviderError('SERVER_ERROR', `Fatture in Cloud non è disponibile (${status}).`, true);
  return new ProviderError('REQUEST_REJECTED', `Fatture in Cloud ha rifiutato la richiesta (${status}).`, true);
}

interface ReadPayload {
  type: string;
  page: number;
  limit: number;
  from: string;
}

function readPayload(operation: ReadOperation, payload: JsonObject): ReadPayload {
  const reject = (detail: string) => new ProviderError('REQUEST_REJECTED', `Richiesta non valida: ${detail}.`, true);
  const allowed = new Set(['companyId', 'type', 'page', 'limit', 'from']);
  for (const key of Object.keys(payload)) if (!allowed.has(key)) throw reject(`campo ${key.slice(0, 40)} non previsto`);
  if (payload.companyId !== FIC_RESOURCE) throw reject("azienda diversa da quella configurata nel worker");
  const types: readonly string[] = FIC_DOCUMENT_TYPES[operation];
  if (typeof payload.type !== 'string' || !types.includes(payload.type)) throw reject('tipo di documento non ammesso');
  const { page, limit, from } = payload;
  if (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1) throw reject('pagina non valida');
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw reject('documenti per pagina tra 1 e 100');
  }
  if (typeof from !== 'string' || !DATE.test(from) || Number.isNaN(Date.parse(`${from}T00:00:00Z`))) {
    throw reject('data di inizio non valida');
  }
  return { type: payload.type, page, limit, from };
}

export class FattureInCloudProvider implements ToolProvider {
  readonly name = FIC_PROVIDER_NAME;
  readonly operations: readonly string[] = [
    ...Object.keys(FIC_DOCUMENT_TYPES),
    FIC_PAYMENT_ACCOUNTS_LIST,
    FIC_EXPENSE_CATEGORIES_LIST,
    ...Object.keys(FIC_CONTACT_COLLECTIONS),
  ];
  private readonly credentials: FattureInCloudCredentials | null;
  private readonly fetchFn: (input: string, init: RequestInit) => Promise<Response>;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: FattureInCloudProviderOptions) {
    const { credentials } = options;
    this.credentials =
      credentials && credentials.accessToken.trim() !== '' && credentials.companyId.trim() !== '' ? credentials : null;
    this.fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
    this.baseUrl = (options.baseUrl ?? FIC_DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 20_000;
  }

  /** Vero se il worker ha le credenziali. Non dice quali sono. */
  get configured(): boolean {
    return this.credentials !== null;
  }

  async execute(request: ProviderRequest): Promise<ProviderSuccess> {
    const operation = request.operationType;
    if (operation === FIC_PAYMENT_ACCOUNTS_LIST) return this.paymentAccounts(request.payload);
    if (operation === FIC_EXPENSE_CATEGORIES_LIST) return this.expenseCategories(request.payload);
    if (Object.hasOwn(FIC_CONTACT_COLLECTIONS, operation)) return this.contacts(operation as keyof typeof FIC_CONTACT_COLLECTIONS, request.payload);
    if (!(operation in FIC_DOCUMENT_TYPES)) {
      throw new ProviderError('REQUEST_REJECTED', 'Operazione non eseguita da questo fornitore.', true);
    }
    const input = readPayload(operation as ReadOperation, request.payload);
    if (!this.credentials) {
      throw new ProviderError(
        'NOT_CONFIGURED',
        'Collegamento a Fatture in Cloud non configurato: mancano FIC_ACCESS_TOKEN o FIC_COMPANY_ID nel file .env del worker.',
        true,
      );
    }
    const collection = operation === 'fic.issued_invoices.list' ? 'issued_documents' : 'received_documents';
    const params = new URLSearchParams({
      type: input.type,
      fieldset: 'detailed',
      page: String(input.page),
      per_page: String(input.limit),
      sort: 'date,created_at',
      q: `date >= '${input.from}'`,
    });
    const url = `${this.baseUrl}/c/${encodeURIComponent(this.credentials.companyId)}/${collection}?${params.toString()}`;
    const body = await this.get(url);
    return { remoteOperationId: null, result: this.page(body), costCents: 0 };
  }

  /** `fic.payment_accounts.list`: i conti di pagamento, solo identificativo, nome, tipo e IBAN. */
  private async paymentAccounts(payload: JsonObject): Promise<ProviderSuccess> {
    for (const key of Object.keys(payload)) {
      if (key !== 'companyId') throw new ProviderError('REQUEST_REJECTED', `Richiesta non valida: campo ${key.slice(0, 40)} non previsto.`, true);
    }
    if (payload.companyId !== FIC_RESOURCE) {
      throw new ProviderError('REQUEST_REJECTED', 'Richiesta non valida: azienda diversa da quella configurata nel worker.', true);
    }
    if (!this.credentials) {
      throw new ProviderError(
        'NOT_CONFIGURED',
        'Collegamento a Fatture in Cloud non configurato: mancano FIC_ACCESS_TOKEN o FIC_COMPANY_ID nel file .env del worker.',
        true,
      );
    }
    const body = await this.get(`${this.baseUrl}/c/${encodeURIComponent(this.credentials.companyId)}/info/payment_accounts`);
    let parsed: unknown;
    try {
      parsed = parseExactJson(body);
    } catch (error) {
      throw new ProviderError('RESPONSE_INVALID', error instanceof ExactJsonError ? error.message : 'Risposta non leggibile.', true);
    }
    if (!isObject(parsed) || !Array.isArray(parsed.data) || parsed.data.length > 500) {
      throw new ProviderError('RESPONSE_INVALID', 'Conti di pagamento con una forma inattesa.', true);
    }
    const accounts: FicPaymentAccountRecord[] = parsed.data.map((item) => {
      const account = isObject(item) ? item : {};
      return { id: scalar(account.id), name: text(account.name, 200), type: text(account.type, 30), iban: text(account.iban, 40) };
    });
    return { remoteOperationId: null, result: { accounts }, costCents: 0 };
  }

  /**
   * `fic.received_document_categories.list`: i nomi delle categorie dei documenti ricevuti (`{data: string[]}`), senza
   * spazi ai lati, vuoti tolti, senza ripetizioni, al più 200 caratteri (lo stesso taglio della categoria del documento,
   * così i due nomi restano uguali). Un elemento che non è un testo ⇒ risposta non valida.
   */
  private async expenseCategories(payload: JsonObject): Promise<ProviderSuccess> {
    for (const key of Object.keys(payload)) {
      if (key !== 'companyId') throw new ProviderError('REQUEST_REJECTED', `Richiesta non valida: campo ${key.slice(0, 40)} non previsto.`, true);
    }
    if (payload.companyId !== FIC_RESOURCE) {
      throw new ProviderError('REQUEST_REJECTED', 'Richiesta non valida: azienda diversa da quella configurata nel worker.', true);
    }
    if (!this.credentials) {
      throw new ProviderError(
        'NOT_CONFIGURED',
        'Collegamento a Fatture in Cloud non configurato: mancano FIC_ACCESS_TOKEN o FIC_COMPANY_ID nel file .env del worker.',
        true,
      );
    }
    const body = await this.get(`${this.baseUrl}/c/${encodeURIComponent(this.credentials.companyId)}/info/received_document_categories`);
    let parsed: unknown;
    try {
      parsed = parseExactJson(body);
    } catch (error) {
      throw new ProviderError('RESPONSE_INVALID', error instanceof ExactJsonError ? error.message : 'Risposta non leggibile.', true);
    }
    if (!isObject(parsed) || !Array.isArray(parsed.data) || parsed.data.length > FIC_EXPENSE_CATEGORIES_MAX) {
      throw new ProviderError('RESPONSE_INVALID', 'Categorie dei documenti ricevuti con una forma inattesa.', true);
    }
    if (!parsed.data.every((item) => typeof item === 'string')) {
      throw new ProviderError('RESPONSE_INVALID', 'Categorie dei documenti ricevuti con un elemento che non è un testo.', true);
    }
    const categories = [
      ...new Set(
        (parsed.data as string[])
          .map((name) => name.slice(0, FIC_EXPENSE_CATEGORY_MAX_LENGTH).trim())
          .filter((name) => name !== ''),
      ),
    ];
    return { remoteOperationId: null, result: { categories }, costCents: 0 };
  }

  /** `fic.clients.list` e `fic.suppliers.list`: una pagina dell'anagrafica. L'indirizzo della pagina lo compone sempre il codice. */
  private async contacts(operation: keyof typeof FIC_CONTACT_COLLECTIONS, payload: JsonObject): Promise<ProviderSuccess> {
    const reject = (detail: string) => new ProviderError('REQUEST_REJECTED', `Richiesta non valida: ${detail}.`, true);
    for (const key of Object.keys(payload)) {
      if (!['companyId', 'page', 'limit'].includes(key)) throw reject(`campo ${key.slice(0, 40)} non previsto`);
    }
    if (payload.companyId !== FIC_RESOURCE) throw reject('azienda diversa da quella configurata nel worker');
    const { page, limit } = payload;
    if (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1) throw reject('pagina non valida');
    if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw reject('elementi per pagina tra 1 e 100');
    if (!this.credentials) {
      throw new ProviderError(
        'NOT_CONFIGURED',
        'Collegamento a Fatture in Cloud non configurato: mancano FIC_ACCESS_TOKEN o FIC_COMPANY_ID nel file .env del worker.',
        true,
      );
    }
    const params = new URLSearchParams({ fields: FIC_CONTACT_FIELDS, page: String(page), per_page: String(limit) });
    const collection = FIC_CONTACT_COLLECTIONS[operation];
    const { data, page: current, lastPage } = this.envelope(
      await this.get(`${this.baseUrl}/c/${encodeURIComponent(this.credentials.companyId)}/entities/${collection}?${params.toString()}`),
    );
    if (current !== page) throw new ProviderError('RESPONSE_INVALID', 'Risposta di Fatture in Cloud per una pagina diversa da quella chiesta.', true);
    return { remoteOperationId: null, result: { page: current, lastPage, contacts: data.map(projectContact) }, costCents: 0 };
  }

  private async get(url: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();
    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: 'GET',
        headers: { authorization: `Bearer ${this.credentials?.accessToken ?? ''}`, accept: 'application/json' },
        signal: controller.signal,
        redirect: 'error',
      });
    } catch (error) {
      clearTimeout(timer);
      // Il messaggio originale può contenere l'indirizzo (con l'ID dell'azienda): non si riporta.
      if (requestNeverSent(error)) throw new ProviderError('NOT_SENT', 'Fatture in Cloud non raggiunto: la richiesta non è partita.', true);
      if (controller.signal.aborted) {
        throw new ProviderError('TIMEOUT', `Fatture in Cloud non ha risposto entro ${this.timeoutMs} ms.`, true);
      }
      throw new ProviderError('NETWORK', 'Fatture in Cloud non raggiungibile (errore di rete).', true);
    }
    try {
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw httpError(response.status, parseRetryAfter(response.headers.get('retry-after')));
      }
      return await response.text();
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      if (controller.signal.aborted) {
        throw new ProviderError('TIMEOUT', `Fatture in Cloud non ha risposto entro ${this.timeoutMs} ms.`, true);
      }
      throw new ProviderError('NETWORK', 'Risposta di Fatture in Cloud interrotta.', true);
    } finally {
      clearTimeout(timer);
    }
  }

  private page(body: string): FicPageRecord {
    const { data, ...rest } = this.envelope(body);
    // Dati, non istruzioni: si tengono solo i campi elencati, come testo o numero esatto.
    return { ...rest, documents: data.map(projectDocument) };
  }

  /** Busta di una pagina: al più 100 elementi e i numeri della paginazione, che devono esserci tutti. */
  private envelope(body: string): { page: number; lastPage: number; total: number; perPage: number; data: unknown[] } {
    let parsed: unknown;
    try {
      parsed = parseExactJson(body);
    } catch (error) {
      const detail = error instanceof ExactJsonError ? error.message : 'Risposta non leggibile.';
      throw new ProviderError('RESPONSE_INVALID', detail, true);
    }
    const invalid = () => new ProviderError('RESPONSE_INVALID', 'Risposta di Fatture in Cloud con una forma inattesa.', true);
    if (!isObject(parsed) || !Array.isArray(parsed.data)) throw invalid();
    const page = integer(parsed.current_page);
    const lastPage = integer(parsed.last_page);
    const total = integer(parsed.total);
    const perPage = integer(parsed.per_page);
    if (page === null || lastPage === null || total === null || perPage === null || page < 1 || perPage < 1) {
      throw invalid();
    }
    if (parsed.data.length > 100) throw invalid();
    return { page, lastPage, total, perPage, data: parsed.data };
  }
}
