import { FIC_DOCUMENT_GET_OPERATION, FIC_PAYMENT_OPERATIONS, FIC_RESOURCE } from '@iconweave/contracts';
import {
  type FicInstallmentChange,
  type FicInstallmentFields,
  ficInstallmentOutcome,
  isCalendarDay,
  type JsonObject,
  type JsonValue,
  planPaymentsListUpdate,
} from '@iconweave/core';
import { ProviderError, type ProviderRequest, type ProviderSuccess, type ToolProvider, type VerificationResult } from '../tool-provider.js';
import { ExactJsonError, ExactNumber, parseExactJson } from './json.js';
import { FIC_DEFAULT_BASE_URL, FIC_PROVIDER_NAME, parseRetryAfter } from './provider.js';
import { requestNeverSent } from '../network-failure.js';

// Fornitore di scrittura di Fatture in Cloud (API v2): registra su una rata di un documento emesso o ricevuto un
// incasso o un pagamento già avvenuto (`paid`, con data e conto) oppure la segna stornata (`reversed`). È la prima
// scrittura su Fatture in Cloud e passa solo dal Tool Gateway dopo il consenso L2 del proprietario sul payload esatto.
// Verificato sulla specifica OpenAPI pubblica (`fattureincloud/openapi-fattureincloud`), non ancora provato sul servizio
// vero: `GET` e `PUT /c/{company_id}/issued_documents/{document_id}` e `/received_documents/{document_id}`, corpo
// `{data: {payments_list}}`. Token distinto da quello della lettura (`FIC_WRITE_ACCESS_TOKEN`), letto solo dal worker.
//
// Esecuzione: lettura del documento, piano (`planPaymentsListUpdate` di core: l'intero elenco delle rate come letto,
// con la sola rata cambiata), `PUT` con il solo `payments_list`, rilettura che controlla la rata. Mai un secondo invio:
// - errore prima del `PUT` (lettura, documento cambiato, 4xx del `PUT`, 429 oltre il tetto d'attesa) ⇒ errore certo,
//   nulla è stato scritto (FAILED con il codice);
// - 429 sul `PUT` ⇒ attesa `Retry-After` entro il tetto e un nuovo tentativo (il servizio non l'ha applicato);
// - 5xx, rete, attesa scaduta, risposta illeggibile o rilettura che non conferma ⇒ esito incerto (UNKNOWN): si esce
//   solo con la verifica (`verify`) o con la chiusura a mano del proprietario.
// Le credenziali non escono mai: né nei messaggi, né nel risultato, né nei log. Nessun IBAN nel risultato.

export const FIC_WRITE_OPERATIONS: readonly string[] = [
  FIC_DOCUMENT_GET_OPERATION,
  FIC_PAYMENT_OPERATIONS.issued,
  FIC_PAYMENT_OPERATIONS.received,
];

export interface FattureInCloudWriteCredentials {
  accessToken: string;
  companyId: string;
}

export interface FattureInCloudWriteProviderOptions {
  credentials: FattureInCloudWriteCredentials | null;
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  baseUrl?: string;
  /** Tempo massimo di ogni richiesta. Predefinito 12 s: lettura, scrittura e rilettura stanno sotto il timeout del Gateway. */
  timeoutMs?: number;
  /** Tetto dell'attesa complessiva chiesta dal servizio con `Retry-After` sul `PUT`, in secondi. Predefinito 10. */
  maxWaitSeconds?: number;
  /** Attesa (sostituibile nelle prove). */
  sleep?: (ms: number) => Promise<void>;
}

type Direction = 'issued' | 'received';

interface UpdatePayload {
  direction: Direction;
  documentId: string;
  change: FicInstallmentChange;
}

const ID = /^[0-9]{1,19}$/;
const AMOUNT = /^\d{1,12}\.\d{2}$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof ExactNumber);

const scalar = (value: unknown): string | null =>
  value instanceof ExactNumber ? value.source : typeof value === 'string' ? value.slice(0, 60) : null;
const text = (value: unknown, max: number): string | null => (typeof value === 'string' ? value.slice(0, max) : null);

/** I campi di una rata letta che servono al confronto. */
export function ficInstallmentFields(item: Record<string, unknown>): FicInstallmentFields {
  return {
    id: scalar(item.id),
    amount: scalar(item.amount),
    dueDate: text(item.due_date, 10),
    status: text(item.status, 30),
    paidDate: text(item.paid_date, 10),
  };
}

/**
 * JSON con i numeri esatti come letti (`ExactNumber` ⇒ il suo testo, senza passare da un `number` JavaScript): l'elenco
 * delle rate torna a Fatture in Cloud con gli stessi importi, identificativi e campi, carattere per carattere.
 */
export function serializeExactJson(value: unknown): string {
  if (value instanceof ExactNumber) return value.source;
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Numero non finito');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((item) => serializeExactJson(item)).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined);
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${serializeExactJson(item)}`).join(',')}}`;
  }
  throw new Error('Valore non serializzabile');
}

const reject = (detail: string) => new ProviderError('REQUEST_REJECTED', `Richiesta non valida: ${detail}.`, true);

function directionOf(operation: string): Direction | null {
  if (operation === FIC_PAYMENT_OPERATIONS.issued) return 'issued';
  if (operation === FIC_PAYMENT_OPERATIONS.received) return 'received';
  return null;
}

/** Il payload approvato, ricontrollato qui: solo la forma costruita da `ficPaymentPayload`. */
function updatePayload(direction: Direction, payload: JsonObject): UpdatePayload {
  const action = payload.action;
  const allowed = new Set(['companyId', 'documentId', 'paymentId', 'action', 'amount', 'dueDate']);
  if (action === 'paid') {
    allowed.add('paidDate');
    allowed.add('paymentAccountId');
  }
  for (const key of Object.keys(payload)) if (!allowed.has(key)) throw reject(`campo ${key.slice(0, 40)} non previsto`);
  if (payload.companyId !== FIC_RESOURCE) throw reject('azienda diversa da quella configurata nel worker');
  if (action !== 'paid' && action !== 'reversed') throw reject('azione non ammessa');
  const { documentId, paymentId, amount, dueDate } = payload;
  if (typeof documentId !== 'string' || !ID.test(documentId)) throw reject('documento non valido');
  if (typeof paymentId !== 'string' || !ID.test(paymentId)) throw reject('rata non valida');
  if (typeof amount !== 'string' || !AMOUNT.test(amount)) throw reject('importo non valido');
  if (dueDate !== null && (typeof dueDate !== 'string' || !isCalendarDay(dueDate))) throw reject('scadenza non valida');
  let paidDate: string | null = null;
  let paymentAccountId: ExactNumber | null = null;
  if (action === 'paid') {
    if (typeof payload.paidDate !== 'string' || !isCalendarDay(payload.paidDate)) throw reject('data del pagamento non valida');
    if (typeof payload.paymentAccountId !== 'string' || !ID.test(payload.paymentAccountId)) throw reject('conto non valido');
    paidDate = payload.paidDate;
    paymentAccountId = new ExactNumber(payload.paymentAccountId);
  }
  return {
    direction,
    documentId,
    change: { paymentId, action, paidDate, paymentAccountId, expectedAmount: amount, expectedDueDate: dueDate as string | null },
  };
}

/** Errori del servizio in codici e parole. Mai credenziali, indirizzi o il testo della risposta. */
function httpError(status: number, retryAfter: number | null, phase: 'read' | 'write'): ProviderError {
  const certain = phase === 'read' || (status >= 400 && status < 500);
  if (status === 401) {
    return new ProviderError(
      'UNAUTHORIZED',
      'Fatture in Cloud ha rifiutato il token di scrittura (401): controlla FIC_WRITE_ACCESS_TOKEN e FIC_COMPANY_ID nel .env del worker.',
      certain,
    );
  }
  if (status === 403 && retryAfter !== null) {
    return new ProviderError('RATE_LIMITED', 'Fatture in Cloud ha raggiunto il limite di richieste (403 con attesa).', certain, {
      retryAfterSeconds: retryAfter,
    });
  }
  if (status === 403) {
    return new ProviderError(
      'FORBIDDEN',
      'Fatture in Cloud ha negato la scrittura (403): al token mancano i permessi di modifica dei documenti emessi o ricevuti, oppure la licenza è scaduta.',
      certain,
    );
  }
  if (status === 404) return new ProviderError('DOCUMENT_NOT_FOUND', 'Il documento non esiste più su Fatture in Cloud (404).', certain);
  if (status === 429) {
    return new ProviderError('RATE_LIMITED', 'Fatture in Cloud chiede di rallentare (429).', certain, { retryAfterSeconds: retryAfter });
  }
  if (status === 409 || status === 422) {
    return new ProviderError('REQUEST_REJECTED', `Fatture in Cloud ha rifiutato la modifica delle rate (${status}).`, certain);
  }
  if (status >= 500) {
    return new ProviderError(
      'SERVER_ERROR',
      phase === 'write'
        ? `Fatture in Cloud ha risposto con un errore (${status}) alla scrittura: non si sa se la rata è cambiata.`
        : `Fatture in Cloud non è disponibile (${status}).`,
      certain,
    );
  }
  return new ProviderError('REQUEST_REJECTED', `Fatture in Cloud ha rifiutato la richiesta (${status}).`, certain);
}

/** Documento letto: l'elenco delle rate com'è (per rimandarlo) e i campi per il confronto. */
interface ReadDocument {
  items: Array<Record<string, unknown>>;
}

export class FattureInCloudWriteProvider implements ToolProvider {
  readonly name = FIC_PROVIDER_NAME;
  readonly operations: readonly string[] = FIC_WRITE_OPERATIONS;
  private readonly credentials: FattureInCloudWriteCredentials | null;
  private readonly fetchFn: (input: string, init: RequestInit) => Promise<Response>;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxWaitSeconds: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: FattureInCloudWriteProviderOptions) {
    const { credentials } = options;
    this.credentials =
      credentials && credentials.accessToken.trim() !== '' && credentials.companyId.trim() !== '' ? credentials : null;
    this.fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
    this.baseUrl = (options.baseUrl ?? FIC_DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 12_000;
    this.maxWaitSeconds = options.maxWaitSeconds ?? 10;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** Vero se il worker ha il token di scrittura. Non dice quale. */
  get configured(): boolean {
    return this.credentials !== null;
  }

  async execute(request: ProviderRequest): Promise<ProviderSuccess> {
    if (request.operationType === FIC_DOCUMENT_GET_OPERATION) return this.documentGet(request.payload);
    const direction = directionOf(request.operationType);
    if (!direction) throw new ProviderError('REQUEST_REJECTED', 'Operazione non eseguita da questo fornitore.', true);
    const input = updatePayload(direction, request.payload);
    this.requireCredentials();
    // 1. lettura: un errore qui è certo, nulla è stato scritto
    const before = await this.readDocument(input.direction, input.documentId, 'read');
    // 2. piano: l'intero elenco con la sola rata cambiata
    const plan = planPaymentsListUpdate(before.items, ficInstallmentFields, input.change);
    if (!plan.ok) throw new ProviderError(plan.code, plan.reason, true);
    // 3. scrittura del solo `payments_list`
    await this.write(input.direction, input.documentId, serializeExactJson({ data: { payments_list: plan.list } }));
    // 4. rilettura: senza conferma l'esito resta incerto (mai un secondo invio)
    let after: ReadDocument;
    try {
      after = await this.readDocument(input.direction, input.documentId, 'read');
    } catch (error) {
      throw new ProviderError(
        'WRITE_NOT_CONFIRMED',
        `Scrittura inviata, ma la rilettura del documento non è riuscita${error instanceof ProviderError ? ` (${error.code})` : ''}: esito da verificare.`,
        false,
      );
    }
    const outcome = ficInstallmentOutcome(after.items.map(ficInstallmentFields), input.change);
    if (outcome !== 'applied') {
      throw new ProviderError('WRITE_NOT_CONFIRMED', 'Scrittura inviata, ma la rilettura non mostra la rata nello stato chiesto: esito da verificare.', false);
    }
    return {
      remoteOperationId: `${input.documentId}:${input.change.paymentId}`,
      result: this.resultOf(input, after),
      costCents: 0,
    };
  }

  /**
   * Verifica di un esito incerto: legge il documento. Rata nello stato chiesto ⇒ `found`; rata ancora da pagare come
   * prima ⇒ `absent` (prova affidabile: la scrittura non ha avuto effetto); assente, ripetuta o in un altro stato ⇒
   * `inconclusive`. Una lettura non riuscita non conclude nulla.
   */
  async verify(request: ProviderRequest): Promise<VerificationResult> {
    const direction = directionOf(request.operationType);
    if (!direction) return { status: 'inconclusive', evidence: { reason: 'OPERATION_NOT_VERIFIABLE' } };
    const input = updatePayload(direction, request.payload);
    if (!this.credentials) return { status: 'inconclusive', evidence: { reason: 'NOT_CONFIGURED' } };
    let document: ReadDocument;
    try {
      document = await this.readDocument(direction, input.documentId, 'read');
    } catch (error) {
      return { status: 'inconclusive', evidence: { reason: 'READ_FAILED', code: error instanceof ProviderError ? error.code : 'UNKNOWN' } };
    }
    const outcome = ficInstallmentOutcome(document.items.map(ficInstallmentFields), input.change);
    const evidence: JsonObject = {
      method: 'document_read',
      documentId: input.documentId,
      paymentId: input.change.paymentId,
      outcome,
    };
    if (outcome === 'applied') {
      return { status: 'found', remoteOperationId: `${input.documentId}:${input.change.paymentId}`, result: this.resultOf(input, document), evidence };
    }
    if (outcome === 'unchanged') return { status: 'absent', evidence };
    return { status: 'inconclusive', evidence };
  }

  private resultOf(input: UpdatePayload, document: ReadDocument): JsonValue {
    const fields = document.items.map(ficInstallmentFields).find((item) => item.id === input.change.paymentId);
    return {
      documentId: input.documentId,
      paymentId: input.change.paymentId,
      status: fields?.status ?? null,
      paidDate: fields?.paidDate ?? null,
      paymentAccountId: input.change.action === 'paid' ? (input.change.paymentAccountId as ExactNumber).source : null,
    };
  }

  private requireCredentials(): FattureInCloudWriteCredentials {
    if (!this.credentials) {
      throw new ProviderError(
        'NOT_CONFIGURED',
        'Scrittura su Fatture in Cloud non configurata: mancano FIC_WRITE_ACCESS_TOKEN o FIC_COMPANY_ID nel .env del worker.',
        true,
      );
    }
    return this.credentials;
  }

  /** `fic.document.get`: le rate di un documento, ridotte ai campi del confronto (niente IBAN né conti). */
  private async documentGet(payload: JsonObject): Promise<ProviderSuccess> {
    for (const key of Object.keys(payload)) {
      if (!['companyId', 'direction', 'documentId'].includes(key)) throw reject(`campo ${key.slice(0, 40)} non previsto`);
    }
    if (payload.companyId !== FIC_RESOURCE) throw reject('azienda diversa da quella configurata nel worker');
    if (payload.direction !== 'issued' && payload.direction !== 'received') throw reject('verso non valido');
    if (typeof payload.documentId !== 'string' || !ID.test(payload.documentId)) throw reject('documento non valido');
    this.requireCredentials();
    const document = await this.readDocument(payload.direction, payload.documentId, 'read');
    const payments = document.items.map((item) => {
      const fields = ficInstallmentFields(item);
      return { id: fields.id, amount: fields.amount, dueDate: fields.dueDate, status: fields.status, paidDate: fields.paidDate };
    });
    return { remoteOperationId: null, result: { documentId: payload.documentId, payments }, costCents: 0 };
  }

  private url(direction: Direction, documentId: string, query = ''): string {
    const credentials = this.requireCredentials();
    const collection = direction === 'issued' ? 'issued_documents' : 'received_documents';
    return `${this.baseUrl}/c/${encodeURIComponent(credentials.companyId)}/${collection}/${encodeURIComponent(documentId)}${query}`;
  }

  private async readDocument(direction: Direction, documentId: string, phase: 'read'): Promise<ReadDocument> {
    const response = await this.request(this.url(direction, documentId, '?fieldset=detailed'), { method: 'GET' }, phase);
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw httpError(response.status, parseRetryAfter(response.headers.get('retry-after')), phase);
    }
    let body: string;
    try {
      body = await response.text();
    } catch {
      throw new ProviderError('NETWORK', 'Risposta di Fatture in Cloud interrotta.', true);
    }
    let parsed: unknown;
    try {
      parsed = parseExactJson(body);
    } catch (error) {
      throw new ProviderError('RESPONSE_INVALID', error instanceof ExactJsonError ? error.message : 'Risposta non leggibile.', true);
    }
    if (!isObject(parsed) || !isObject(parsed.data)) {
      throw new ProviderError('RESPONSE_INVALID', 'Documento di Fatture in Cloud con una forma inattesa.', true);
    }
    const list = parsed.data.payments_list;
    if (list === null || list === undefined) return { items: [] };
    if (!Array.isArray(list) || !list.every(isObject)) {
      throw new ProviderError('RESPONSE_INVALID', 'Elenco delle rate con una forma inattesa.', true);
    }
    return { items: list as Array<Record<string, unknown>> };
  }

  /** `PUT` del solo `payments_list`; con 429 attende `Retry-After` entro il tetto e riprova (il servizio non l'ha applicato). */
  private async write(direction: Direction, documentId: string, body: string): Promise<void> {
    let waited = 0;
    for (;;) {
      const response = await this.request(
        this.url(direction, documentId),
        { method: 'PUT', body, headers: { 'content-type': 'application/json' } },
        'write',
      );
      await response.body?.cancel().catch(() => undefined);
      if (response.ok) return;
      const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
      if ((response.status === 429 || (response.status === 403 && retryAfter !== null)) && retryAfter !== null && waited + retryAfter <= this.maxWaitSeconds) {
        waited += retryAfter;
        await this.sleep(retryAfter * 1000);
        continue;
      }
      throw httpError(response.status, retryAfter, 'write');
    }
  }

  private async request(url: string, init: { method: string; body?: string; headers?: Record<string, string> }, phase: 'read' | 'write'): Promise<Response> {
    const credentials = this.requireCredentials();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();
    try {
      return await this.fetchFn(url, {
        method: init.method,
        headers: { authorization: `Bearer ${credentials.accessToken}`, accept: 'application/json', ...init.headers },
        ...(init.body === undefined ? {} : { body: init.body }),
        signal: controller.signal,
        redirect: 'error',
      });
    } catch (error) {
      // Il messaggio originale può contenere l'indirizzo con l'azienda: non si riporta.
      // Richiesta mai partita: certo anche per la scrittura (la rata non è cambiata).
      if (requestNeverSent(error)) {
        throw new ProviderError(
          'NOT_SENT',
          phase === 'write'
            ? 'Fatture in Cloud non raggiunto: la richiesta non è partita (nessuna modifica alla rata): si può riprovare con una nuova richiesta.'
            : 'Fatture in Cloud non raggiunto: la richiesta non è partita.',
          true,
        );
      }
      const certain = phase === 'read';
      if (controller.signal.aborted) {
        throw new ProviderError(
          'TIMEOUT',
          phase === 'write'
            ? `Fatture in Cloud non ha risposto alla scrittura entro ${this.timeoutMs} ms: non si sa se la rata è cambiata.`
            : `Fatture in Cloud non ha risposto entro ${this.timeoutMs} ms.`,
          certain,
        );
      }
      throw new ProviderError(
        'NETWORK',
        phase === 'write' ? 'Errore di rete durante la scrittura: non si sa se la rata è cambiata.' : 'Fatture in Cloud non raggiungibile (errore di rete).',
        certain,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
