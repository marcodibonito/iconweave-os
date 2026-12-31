import { MAIL_RESOURCE } from '@iconweave/contracts';
import { createHash } from 'node:crypto';
import { checkOutboundAttachments, checkOutboundContent, normalizeAddress, type OutboundAttachmentRef } from '@iconweave/core';
import { ProviderError, type ProviderRequest, type ProviderSuccess, type ToolProvider, type VerificationResult } from '../tool-provider.js';
import {
  composeMessage,
  isPlainAddress,
  MessageCompositionError,
  OUTBOUND_MARKER_HEADER,
  type OutboundMessageAttachment,
  outboundMarker,
  toRaw,
} from './message.js';
import {
  errorReason,
  GMAIL_API_BASE_URL,
  GMAIL_PROVIDER_NAME,
  GMAIL_READONLY_SCOPE,
  type GmailCredentials,
  GOOGLE_TOKEN_URL,
  isObject,
  QuotaBucket,
  RATE_REASONS,
  retryAfter,
} from './provider.js';
import { requestNeverSent } from '../network-failure.js';

// Fornitore di invio di Gmail: una sola operazione, `mail.message.send` (L2, sempre con il consenso del proprietario
// sul payload esatto). Distinto dalla lettura: un suo token di aggiornamento (`GMAIL_SEND_REFRESH_TOKEN`) con il solo
// permesso `gmail.send` (più `openid` ed `email`, che servono a riconoscere la casella senza poter leggere la posta).
// Verificato sulla documentazione ufficiale il 15/11/2026 (non sulla casella vera):
// `POST /gmail/v1/users/me/messages/send` con `{ raw }` (messaggio RFC 2822 in base64url); risposta `Message` con `id`,
// `threadId`, `labelIds`; costo 100 unità su 6.000 al minuto per utente; limiti di invio di Google Workspace (2.000
// messaggi al giorno per utente) con risposta 403/429 e attesa. La documentazione avverte che un 200 non garantisce la
// consegna: qui un 200 vuol dire «accettato da Gmail».
// Esito: errore prima della richiesta di invio o risposta 4xx ⇒ certo (FAILED, nessun nuovo tentativo; per i limiti
// codice RATE_LIMITED con l'attesa); timeout, errore di rete, 5xx o 200 illeggibile ⇒ incerto (UNKNOWN), mai un
// secondo invio.
// Prima prova sulla casella vera (16/11/2026): Gmail sostituisce il Message-ID fornito con uno proprio
// (`<…@mail.gmail.com>`) e non conserva l'originale in nessuna intestazione; conserva invece il contrassegno
// `X-Iconweave-Action`. Da allora il messaggio non porta più un Message-ID nostro (lo assegna Gmail) e il risultato
// non ha più la chiave `messageId`: riporta l'id di Gmail, il contrassegno e, solo se letto dalla verifica, il
// Message-ID assegnato da Gmail. Le righe scritte prima hanno `messageId` = identificativo proposto da noi (vedi
// `readOutboundSendResult` in `@iconweave/contracts`).
// Verifica di un esito incerto (solo con le credenziali di lettura `gmail.readonly`, quelle della posta in arrivo),
// sempre con il confronto del contrassegno fatto qui, mai fidandosi della sola ricerca:
// 1. ricerca `header:X-Iconweave-Action:<contrassegno>` in «Posta inviata» (operatore documentato nella guida di Gmail
//    per l'interfaccia web; la guida dell'API dice che `q` ne supporta «la maggior parte»: mai provato sul vero, un
//    rifiuto o un elenco vuoto non concludono nulla e si passa al punto 2);
// 2. messaggi inviati al destinatario (`to:"<indirizzo>"`, etichetta SENT) da un'ora prima della prenotazione nel
//    registro (`reservedAt`) fino a ora, dal più recente, a pagine, al più `GMAIL_SEND_VERIFY_MAX_MESSAGES` messaggi.
// Trovato ⇒ `found` con l'id di Gmail e il Message-ID vero letto dalle intestazioni; altrimenti `inconclusive` con i
// messaggi guardati e la finestra, mai `absent`: una ricerca vuota non prova che l'invio non sia avvenuto. Senza
// credenziali di lettura la verifica non c'è (`unsupported`).
// Allegati (dal 20/11/2026, solo il PDF di un'email d'offerta): il payload ne dichiara nome, tipo, dimensione e impronta;
// i byte li dà il worker (`attachments`, letti dalla tabella degli allegati per la riga del registro, mai rigenerati).
// Prima dell'invio il fornitore ricalcola dimensione e impronta: un allegato non dichiarato, mancante o diverso è un
// errore certo (FAILED, nessuna richiesta a Gmail).

export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
/** Permessi ammessi nel token d'invio, oltre a `gmail.send`: solo l'identità, per riconoscere la casella. */
export const GMAIL_SEND_IDENTITY_SCOPES = ['openid', 'https://www.googleapis.com/auth/userinfo.email', 'email'] as const;
export const GMAIL_SEND_QUOTA_UNITS = { send: 100, list: 5, get: 20 } as const;

const OPERATION = 'mail.message.send';
const GMAIL_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_RESPONSE_BYTES = 200_000;
/** Tetto ai messaggi inviati al destinatario letti dalla verifica (pagine da `GMAIL_SEND_VERIFY_PAGE_SIZE`). */
export const GMAIL_SEND_VERIFY_MAX_MESSAGES = 40;
export const GMAIL_SEND_VERIFY_PAGE_SIZE = 20;
/** Messaggi letti dalla ricerca per intestazione (il contrassegno è unico: ne basta uno). */
const HEADER_SEARCH_MAX = 5;
/** Margine prima della prenotazione (orologi diversi tra database e Gmail). */
const WINDOW_MARGIN_MS = 60 * 60 * 1000;
/** Finestra quando la prenotazione non è nota: gli ultimi sette giorni. */
const WINDOW_FALLBACK_MS = 7 * 24 * 60 * 60 * 1000;

export interface GmailSendProviderOptions {
  /** Credenziali d'invio (token con `gmail.send`); null se manca una variabile: l'invio chiude con `NOT_CONFIGURED`. */
  credentials: GmailCredentials | null;
  /** Credenziali di lettura (token con `gmail.readonly`), per la sola verifica; null ⇒ nessuna verifica. */
  readCredentials?: GmailCredentials | null;
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  apiBaseUrl?: string;
  tokenUrl?: string;
  /** Tempo massimo di ogni richiesta (predefinito 15 s). Deve restare sotto il timeout del Gateway. */
  timeoutMs?: number;
  /** Unità al minuto che il fornitore si concede (predefinito 1.000: l'invio non deve togliere quota alla lettura). */
  unitsPerMinute?: number;
  /** Orologio in millisecondi (data del messaggio, quota, scadenza del token). */
  now?: () => number;
  /**
   * Byte degli allegati dell'azione (dalla riga del registro), letti subito prima dell'invio senza transazioni aperte.
   * Senza, un payload che dichiara un allegato non parte.
   */
  attachments?: (request: ProviderRequest) => Promise<readonly OutboundMessageAttachment[]>;
}

/**
 * Risultato dell'invio, registrato nel ledger. Nessun contenuto del messaggio. Forma in uso dal 16/11/2026 (prima:
 * `messageId` con l'identificativo proposto da noi, che Gmail sostituisce).
 */
export type GmailSendResult = {
  /** Id del messaggio presso Gmail (anche `remote_operation_id`). */
  gmailId: string;
  threadId: string | null;
  labelIds: string[];
  /** Contrassegno dell'intestazione `X-Iconweave-Action`. */
  marker: string;
  /** Message-ID assegnato da Gmail: null dopo l'invio (la risposta non lo contiene), letto dalla verifica se trova. */
  assignedMessageId: string | null;
};

interface SendInput {
  to: string;
  subject: string;
  body: string;
  attachments: OutboundAttachmentRef[];
}

const reject = (detail: string) => new ProviderError('REQUEST_REJECTED', `Invio non valido: ${detail}.`, true);

function sendInput(payload: Record<string, unknown>): SendInput {
  for (const key of Object.keys(payload)) {
    if (!['mailbox', 'to', 'subject', 'body', 'attachments'].includes(key)) throw reject(`campo ${key.slice(0, 40)} non previsto`);
  }
  if (payload.mailbox !== MAIL_RESOURCE) throw reject('casella diversa da quella configurata nel worker');
  const { to, subject, body } = payload;
  if (!Array.isArray(to) || to.length !== 1 || typeof to[0] !== 'string') throw reject('serve esattamente un destinatario');
  const address = to[0];
  if (address !== address.trim().toLowerCase() || !isPlainAddress(address)) throw reject('destinatario non in forma semplice');
  if (typeof subject !== 'string' || typeof body !== 'string') throw reject('oggetto e testo devono essere testo');
  const issues = checkOutboundContent({ subject, body });
  if (issues.length > 0) throw reject(`contenuto non ammesso (${issues.map((i) => i.code).join(', ')})`);
  const attachmentIssues = checkOutboundAttachments(payload.attachments, { allowed: true });
  if (attachmentIssues.length > 0) throw reject(`allegato non ammesso (${attachmentIssues.map((i) => i.code).join(', ')})`);
  const attachments = (payload.attachments ?? []) as OutboundAttachmentRef[];
  return { to: address, subject, body, attachments };
}

/** I byte da allegare devono essere esattamente quelli dichiarati nel payload (nome, tipo, dimensione, impronta). */
function matchAttachments(
  declared: readonly OutboundAttachmentRef[],
  loaded: readonly OutboundMessageAttachment[],
): OutboundMessageAttachment[] {
  if (loaded.length !== declared.length) {
    throw reject(loaded.length > declared.length ? 'allegati non dichiarati nel consenso' : 'allegato dichiarato ma non trovato');
  }
  return declared.map((ref, index) => {
    const file = loaded[index] as OutboundMessageAttachment;
    const sha256 = createHash('sha256').update(file.content).digest('hex');
    if (file.filename !== ref.filename || file.contentType !== ref.contentType || file.content.length !== ref.sizeBytes || sha256 !== ref.sha256) {
      throw reject("l'allegato non è quello approvato (impronta o dimensione diverse)");
    }
    return file;
  });
}

/** Token d'accesso di una delle due credenziali, in memoria. */
class TokenSource {
  private cached: { value: string; expiresAt: number } | null = null;

  constructor(
    readonly credentials: GmailCredentials,
    private readonly kind: 'send' | 'read',
    private readonly tokenUrl: string,
    private readonly request: (url: string, init: RequestInit, certain: boolean) => Promise<Response>,
    private readonly now: () => number,
  ) {}

  invalidate(): void {
    this.cached = null;
  }

  async token(force = false): Promise<string> {
    if (!force && this.cached && this.cached.expiresAt - 60_000 > this.now()) return this.cached.value;
    const c = this.credentials;
    const response = await this.request(
      this.tokenUrl,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({
          client_id: c.clientId,
          client_secret: c.clientSecret,
          refresh_token: c.refreshToken,
          grant_type: 'refresh_token',
        }).toString(),
      },
      true,
    );
    const body = await readBody(response, 100_000, true);
    const setup = this.kind === 'send' ? 'pnpm mail:send-setup' : 'pnpm mail:setup';
    if (!response.ok) {
      let code: string | null = null;
      try {
        const parsed: unknown = JSON.parse(body);
        code = isObject(parsed) && typeof parsed.error === 'string' ? parsed.error : null;
      } catch {
        code = null;
      }
      if (response.status >= 500) throw new ProviderError('SERVER_ERROR', `Google non è disponibile (${response.status}).`, true);
      if (code === 'invalid_grant') {
        throw new ProviderError(
          'UNAUTHORIZED',
          `Google ha rifiutato il token di aggiornamento (${this.kind === 'send' ? 'invio' : 'lettura'}): scaduto, revocato, ` +
            `limitato da un amministratore o invalidato dal cambio della password. Ripeti il consenso con ${setup}.`,
          true,
        );
      }
      throw new ProviderError(
        'UNAUTHORIZED',
        `Google ha rifiutato le credenziali dell'app (${code === 'invalid_client' || code === 'unauthorized_client' ? code : response.status}): ` +
          'controlla GMAIL_CLIENT_ID e GMAIL_CLIENT_SECRET nel file .env del worker.',
        true,
      );
    }
    const parsed = parseJson(body, true);
    if (!isObject(parsed) || typeof parsed.access_token !== 'string' || parsed.access_token === '') {
      throw new ProviderError('RESPONSE_INVALID', 'Risposta di Google al rinnovo del token con una forma inattesa.', true);
    }
    if (typeof parsed.scope === 'string') this.checkScopes(parsed.scope.split(/\s+/).filter(Boolean), setup);
    if (this.kind === 'send' && typeof parsed.id_token === 'string') this.checkIdentity(parsed.id_token);
    const seconds = typeof parsed.expires_in === 'number' && parsed.expires_in > 0 ? parsed.expires_in : 3600;
    this.cached = { value: parsed.access_token, expiresAt: this.now() + seconds * 1000 };
    return this.cached.value;
  }

  private checkScopes(scopes: string[], setup: string): void {
    if (this.kind === 'read') {
      if (!scopes.includes(GMAIL_READONLY_SCOPE) || scopes.some((s) => s !== GMAIL_READONLY_SCOPE)) {
        throw new ProviderError('FORBIDDEN', `Il consenso di lettura non è di sola lettura: ripeti ${setup}.`, true);
      }
      return;
    }
    const allowed = new Set<string>([GMAIL_SEND_SCOPE, ...GMAIL_SEND_IDENTITY_SCOPES]);
    if (!scopes.includes(GMAIL_SEND_SCOPE) || scopes.some((s) => !allowed.has(s))) {
      throw new ProviderError(
        'FORBIDDEN',
        `Il consenso d'invio deve avere solo il permesso gmail.send (più l'identità della casella): ripeti ${setup}.`,
        true,
      );
    }
  }

  /**
   * Casella del token d'invio, dal campo `email` dell'id_token che Google restituisce con `openid`. Il token arriva
   * direttamente dall'endpoint di Google su TLS: se ne legge il contenuto senza verificarne la firma.
   */
  private checkIdentity(idToken: string): void {
    const email = idTokenEmail(idToken);
    if (email === null) return;
    if (email !== normalizeAddress(this.credentials.mailbox)) {
      throw new ProviderError(
        'MAILBOX_MISMATCH',
        "Il token d'invio autorizza una casella diversa da GMAIL_MAILBOX: nessuna email inviata. Ripeti pnpm mail:send-setup.",
        true,
      );
    }
  }
}

/** Campo `email` (in minuscolo) del contenuto di un id_token, oppure null se non si legge. */
export function idTokenEmail(idToken: string): string | null {
  const part = idToken.split('.')[1];
  if (!part || !/^[A-Za-z0-9_-]+$/.test(part)) return null;
  try {
    const claims: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return isObject(claims) && typeof claims.email === 'string' ? normalizeAddress(claims.email.slice(0, 320)) : null;
  } catch {
    return null;
  }
}

function parseJson(body: string, certain: boolean): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new ProviderError('RESPONSE_INVALID', `Risposta di Google non leggibile (${body.length} caratteri).`, certain);
  }
}

async function readBody(response: Response, maxBytes: number, certain: boolean): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new ProviderError('RESPONSE_INVALID', 'Risposta di Gmail oltre la dimensione ammessa.', certain);
  }
  let body: string;
  try {
    body = await response.text();
  } catch {
    throw new ProviderError('NETWORK', 'Risposta di Gmail interrotta.', certain);
  }
  if (body.length > maxBytes) throw new ProviderError('RESPONSE_INVALID', 'Risposta di Gmail oltre la dimensione ammessa.', certain);
  return body;
}

export class GmailSendProvider implements ToolProvider {
  readonly name = GMAIL_PROVIDER_NAME;
  readonly operations: readonly string[] = [OPERATION];
  /** Presente solo con le credenziali di lettura: senza, il Gateway registra «verifica non disponibile». */
  verify?: (request: ProviderRequest) => Promise<VerificationResult>;
  private readonly sender: TokenSource | null;
  private readonly reader: TokenSource | null;
  private readonly fetchFn: (input: string, init: RequestInit) => Promise<Response>;
  private readonly apiBaseUrl: string;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private readonly quota: QuotaBucket;
  private readonly loadAttachments: GmailSendProviderOptions['attachments'] | null;

  constructor(options: GmailSendProviderOptions) {
    this.loadAttachments = options.attachments ?? null;
    const complete = (c: GmailCredentials | null | undefined): c is GmailCredentials =>
      !!c && [c.clientId, c.clientSecret, c.refreshToken, c.mailbox].every((v) => v.trim() !== '');
    this.fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
    this.apiBaseUrl = (options.apiBaseUrl ?? GMAIL_API_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.now = options.now ?? (() => Date.now());
    this.quota = new QuotaBucket(options.unitsPerMinute ?? 1000, this.now);
    const tokenUrl = options.tokenUrl ?? GOOGLE_TOKEN_URL;
    const request = (url: string, init: RequestInit, certain: boolean) => this.request(url, init, certain);
    this.sender = complete(options.credentials) ? new TokenSource(options.credentials, 'send', tokenUrl, request, this.now) : null;
    const read = options.readCredentials;
    this.reader =
      complete(read) && this.sender && normalizeAddress(read.mailbox) === normalizeAddress(this.sender.credentials.mailbox)
        ? new TokenSource(read, 'read', tokenUrl, request, this.now)
        : null;
    if (this.reader) this.verify = (req) => this.verifySent(req);
  }

  /** Vero se il worker ha tutte le credenziali d'invio. Non dice quali sono. */
  get configured(): boolean {
    return this.sender !== null;
  }

  /** Vero se un esito incerto si può verificare (credenziali di lettura della stessa casella). */
  get verifiable(): boolean {
    return this.reader !== null;
  }

  async execute(request: ProviderRequest): Promise<ProviderSuccess> {
    if (request.operationType !== OPERATION) throw new ProviderError('REQUEST_REJECTED', 'Operazione non eseguita da questo fornitore.', true);
    const input = sendInput(request.payload as Record<string, unknown>);
    const key = request.idempotencyKey;
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) throw reject("manca la chiave d'idempotenza");
    if (!this.sender) {
      throw new ProviderError(
        'NOT_CONFIGURED',
        "Invio non configurato: nel file .env del worker manca una tra GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_MAILBOX e " +
          'GMAIL_SEND_REFRESH_TOKEN.',
        true,
      );
    }
    const mailbox = normalizeAddress(this.sender.credentials.mailbox);
    if (!mailbox) throw new ProviderError('NOT_CONFIGURED', 'GMAIL_MAILBOX non è un indirizzo valido.', true);
    const marker = outboundMarker(key);
    const attachments = await this.attachmentsFor(request, input.attachments);
    let raw: string;
    try {
      raw = toRaw(
        composeMessage({
          from: mailbox,
          to: input.to,
          subject: input.subject,
          body: input.body,
          date: new Date(this.now()),
          marker,
          ...(attachments.length > 0 ? { attachments } : {}),
        }),
      );
    } catch (error) {
      if (error instanceof MessageCompositionError) throw reject(error.message);
      throw error;
    }
    this.reserve(GMAIL_SEND_QUOTA_UNITS.send);
    // Prima dell'invio: un errore del token è certo (nessuna email partita).
    const sent = await this.sendOnce(raw);
    const result: GmailSendResult = { gmailId: sent.gmailId, threadId: sent.threadId, labelIds: sent.labelIds, marker, assignedMessageId: null };
    return {
      remoteOperationId: sent.gmailId,
      result,
      costCents: 0,
    };
  }

  /** Byte degli allegati dichiarati, dal worker; un errore di lettura è certo (nessuna email partita). */
  private async attachmentsFor(request: ProviderRequest, declared: readonly OutboundAttachmentRef[]): Promise<OutboundMessageAttachment[]> {
    if (!this.loadAttachments) {
      if (declared.length > 0) throw reject('allegato dichiarato ma il worker non sa leggerlo');
      return [];
    }
    let loaded: readonly OutboundMessageAttachment[];
    try {
      loaded = await this.loadAttachments(request);
    } catch {
      throw new ProviderError('ATTACHMENT_UNAVAILABLE', 'Allegato non leggibile prima dell’invio: nessuna email inviata.', true);
    }
    return matchAttachments(declared, loaded);
  }

  private reserve(units: number): void {
    const wait = this.quota.take(units);
    if (wait !== null) {
      throw new ProviderError('RATE_LIMITED', 'Limite di utilizzo di Gmail: nessuna email inviata, serve un’attesa.', true, {
        retryAfterSeconds: wait,
      });
    }
  }

  /** Una sola richiesta d'invio (più una dopo il rinnovo del token se Gmail risponde 401, che non invia nulla). */
  private async sendOnce(raw: string): Promise<{ gmailId: string; threadId: string | null; labelIds: string[] }> {
    const sender = this.sender as TokenSource;
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await sender.token(attempt > 0);
      const response = await this.request(
        `${this.apiBaseUrl}/gmail/v1/users/me/messages/send?fields=id,threadId,labelIds`,
        {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ raw }),
        },
        false,
      );
      if (response.ok) {
        // Accettata da Gmail: da qui ogni problema di lettura lascia l'esito incerto.
        const body = await readBody(response, MAX_RESPONSE_BYTES, false);
        const parsed = parseJson(body, false);
        if (!isObject(parsed) || typeof parsed.id !== 'string' || !GMAIL_ID.test(parsed.id)) {
          throw new ProviderError('RESPONSE_INVALID', 'Risposta di Gmail all’invio con una forma inattesa: esito incerto.', false);
        }
        const threadId = typeof parsed.threadId === 'string' && GMAIL_ID.test(parsed.threadId) ? parsed.threadId : null;
        const labelIds = Array.isArray(parsed.labelIds)
          ? parsed.labelIds.filter((l): l is string => typeof l === 'string').map((l) => l.slice(0, 100)).slice(0, 50)
          : [];
        return { gmailId: parsed.id, threadId, labelIds };
      }
      const body = await readBody(response, 100_000, true).catch(() => '');
      if (response.status === 401 && attempt === 0) {
        sender.invalidate();
        continue;
      }
      throw sendError(response.status, errorReason(body), retryAfter(response.headers.get('retry-after'), this.now()));
    }
    throw sendError(401, null, null);
  }

  /** Verifica di un invio incerto in «Posta inviata», con le credenziali di lettura: confronto del contrassegno. */
  private async verifySent(request: ProviderRequest): Promise<VerificationResult> {
    const key = request.idempotencyKey;
    const payload = request.payload as Record<string, unknown>;
    const to = Array.isArray(payload.to) && typeof payload.to[0] === 'string' ? payload.to[0] : null;
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key) || !to || !isPlainAddress(to)) {
      return { status: 'inconclusive', evidence: { method: 'none', reason: 'Azione senza chiave o destinatario leggibili' } };
    }
    const marker = outboundMarker(key);
    const now = this.now();
    const reserved = request.reservedAt ? Date.parse(request.reservedAt) : Number.NaN;
    const from = Number.isNaN(reserved) ? now - WINDOW_FALLBACK_MS : reserved - WINDOW_MARGIN_MS;
    const window = { from: new Date(from).toISOString(), until: new Date(now).toISOString(), reservedAtKnown: !Number.isNaN(reserved) };

    // 1. Ricerca per intestazione: se Gmail la rifiuta o non trova, non conclude nulla.
    let headerSearch: 'found' | 'empty' | 'rejected' = 'empty';
    try {
      this.reserve(GMAIL_SEND_QUOTA_UNITS.list + GMAIL_SEND_QUOTA_UNITS.get * HEADER_SEARCH_MAX);
      const page = await this.listSent(`header:${OUTBOUND_MARKER_HEADER}:${marker}`, HEADER_SEARCH_MAX, null);
      for (const id of page.ids) {
        const headers = await this.sentHeaders(id);
        if (headers?.marker === marker) return found(id, headers, 'header_search', 0);
      }
    } catch (error) {
      if (!(error instanceof ProviderError) || error.code === 'RATE_LIMITED') throw error;
      headerSearch = 'rejected';
    }

    // 2. Messaggi inviati al destinatario nella finestra, dal più recente, fino al tetto.
    // Indirizzo tra virgolette: in forma semplice non contiene virgolette né barre rovesciate, quindi non può uscirne;
    // i caratteri che Gmail legge come operatori (`-`, `+`, `{`, `}`, `(`, `)`) restano dentro la frase.
    const query = `to:"${to}" after:${Math.floor(from / 1000)}`;
    let examined = 0;
    let pageToken: string | null = null;
    let capReached = false;
    do {
      const size = Math.min(GMAIL_SEND_VERIFY_PAGE_SIZE, GMAIL_SEND_VERIFY_MAX_MESSAGES - examined);
      this.reserve(GMAIL_SEND_QUOTA_UNITS.list + GMAIL_SEND_QUOTA_UNITS.get * size);
      const page = await this.listSent(query, size, pageToken);
      for (const id of page.ids) {
        examined += 1;
        const headers = await this.sentHeaders(id);
        if (headers?.marker === marker) return found(id, headers, 'recipient_scan', examined);
      }
      pageToken = page.ids.length > 0 ? page.next : null;
      if (pageToken && examined >= GMAIL_SEND_VERIFY_MAX_MESSAGES) {
        capReached = true;
        break;
      }
    } while (pageToken);
    return {
      status: 'inconclusive',
      evidence: {
        method: 'sent_search',
        marker,
        headerSearch,
        examined,
        capReached,
        window,
        reason: capReached
          ? `Contrassegno non trovato nei ${examined} messaggi più recenti inviati al destinatario (tetto raggiunto): non prova che l’invio non sia avvenuto`
          : 'Nessun messaggio con questo contrassegno in Posta inviata nella finestra: non prova che l’invio non sia avvenuto',
      },
    };

    function found(id: string, headers: SentHeaders, method: string, scanned: number): VerificationResult {
      const result: GmailSendResult = { gmailId: id, threadId: headers.threadId, labelIds: headers.labelIds, marker, assignedMessageId: headers.messageId };
      return {
        status: 'found',
        remoteOperationId: id,
        result,
        evidence: { method, gmailId: id, marker, messageId: headers.messageId, headerSearch: method === 'header_search' ? 'found' : headerSearch, examined: scanned, window },
      };
    }
  }

  private async listSent(query: string, max: number, pageToken: string | null): Promise<{ ids: string[]; next: string | null }> {
    const params = new URLSearchParams({
      labelIds: 'SENT',
      includeSpamTrash: 'true',
      maxResults: String(max),
      q: query,
      fields: 'messages(id),nextPageToken,resultSizeEstimate',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const body = await this.readApi(`/gmail/v1/users/me/messages?${params.toString()}`);
    const parsed = body === null || body.trim() === '' ? {} : parseJson(body, true);
    if (!isObject(parsed)) throw new ProviderError('RESPONSE_INVALID', 'Elenco di Gmail con una forma inattesa.', true);
    const list = Array.isArray(parsed.messages) ? parsed.messages : [];
    const ids = list
      .map((item) => (isObject(item) && typeof item.id === 'string' && GMAIL_ID.test(item.id) ? item.id : null))
      .filter((id): id is string => id !== null)
      .slice(0, max);
    const next = typeof parsed.nextPageToken === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(parsed.nextPageToken) ? parsed.nextPageToken : null;
    return { ids, next };
  }

  private async sentHeaders(id: string): Promise<SentHeaders | null> {
    const params = new URLSearchParams({ format: 'metadata', fields: 'id,threadId,labelIds,payload/headers' });
    for (const name of ['Message-ID', OUTBOUND_MARKER_HEADER]) params.append('metadataHeaders', name);
    const body = await this.readApi(`/gmail/v1/users/me/messages/${id}?${params.toString()}`);
    if (body === null) return null;
    const parsed = parseJson(body, true);
    if (!isObject(parsed) || parsed.id !== id) return null;
    const labels = Array.isArray(parsed.labelIds) ? parsed.labelIds.filter((l): l is string => typeof l === 'string').slice(0, 50) : [];
    if (!labels.includes('SENT')) return null;
    const raw = isObject(parsed.payload) && Array.isArray(parsed.payload.headers) ? parsed.payload.headers : [];
    const header = (name: string) => {
      const match = raw.find((h) => isObject(h) && typeof h.name === 'string' && h.name.toLowerCase() === name.toLowerCase());
      return isObject(match) && typeof match.value === 'string' ? match.value.trim().slice(0, 300) : null;
    };
    return {
      messageId: header('Message-ID'),
      marker: header(OUTBOUND_MARKER_HEADER),
      threadId: typeof parsed.threadId === 'string' && GMAIL_ID.test(parsed.threadId) ? parsed.threadId : null,
      labelIds: labels,
    };
  }

  /** GET di lettura con il token di lettura; 401 ⇒ rinnovo e un nuovo tentativo; 404 ⇒ null. */
  private async readApi(path: string): Promise<string | null> {
    const reader = this.reader as TokenSource;
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await reader.token(attempt > 0);
      const response = await this.request(
        `${this.apiBaseUrl}${path}`,
        { method: 'GET', headers: { authorization: `Bearer ${token}`, accept: 'application/json' } },
        true,
      );
      if (response.ok) return readBody(response, MAX_RESPONSE_BYTES, true);
      const body = await readBody(response, 100_000, true).catch(() => '');
      if (response.status === 401 && attempt === 0) {
        reader.invalidate();
        continue;
      }
      if (response.status === 404) return null;
      throw new ProviderError('REQUEST_REJECTED', `Gmail ha rifiutato la ricerca (${response.status}, ${errorReason(body) ?? 'senza motivo'}).`, true);
    }
    return null;
  }

  /**
   * Una richiesta con tempo massimo. `certain`: se fallisce senza risposta, l'effetto è certamente non avvenuto
   * (token, letture); per la richiesta d'invio no (l'email può essere partita).
   */
  private async request(url: string, init: RequestInit, certain: boolean): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();
    try {
      return await this.fetchFn(url, { ...init, signal: controller.signal, redirect: 'error' });
    } catch (error) {
      // Richiesta mai partita: certo anche per l'invio (l'email non è partita).
      if (requestNeverSent(error)) {
        throw new ProviderError('NOT_SENT', `Gmail non raggiunto: la richiesta non è partita${certain ? '' : ' (nessun invio): si può riprovare con una nuova email'}.`, true);
      }
      if (controller.signal.aborted) {
        throw new ProviderError('TIMEOUT', `Gmail non ha risposto entro ${this.timeoutMs} ms${certain ? '' : ': esito dell’invio incerto'}.`, certain);
      }
      throw new ProviderError('NETWORK', `Gmail non raggiungibile (errore di rete)${certain ? '' : ': esito dell’invio incerto'}.`, certain);
    } finally {
      clearTimeout(timer);
    }
  }
}

interface SentHeaders {
  /** Message-ID del messaggio in Posta inviata: quello assegnato da Gmail. */
  messageId: string | null;
  marker: string | null;
  threadId: string | null;
  labelIds: string[];
}

/** Errore della richiesta d'invio con una risposta: 4xx certo, 5xx incerto. */
function sendError(status: number, reason: string | null, wait: number | null): ProviderError {
  if (status === 401) {
    return new ProviderError('UNAUTHORIZED', "Gmail ha rifiutato il token d'invio (401) anche dopo il rinnovo: ripeti pnpm mail:send-setup.", true);
  }
  if (status === 429 || (status === 403 && reason !== null && RATE_REASONS.has(reason))) {
    return new ProviderError('RATE_LIMITED', `Gmail chiede di rallentare (${status}): nessuna email inviata.`, true, { retryAfterSeconds: wait });
  }
  if (status === 403) {
    return new ProviderError(
      'FORBIDDEN',
      "Gmail ha negato l'invio (403): manca il permesso gmail.send, oppure l'amministratore del dominio ha bloccato l'app.",
      true,
    );
  }
  if (status >= 500) return new ProviderError('SERVER_ERROR', `Gmail non è disponibile (${status}): esito dell’invio incerto.`, false);
  return new ProviderError('REQUEST_REJECTED', `Gmail ha rifiutato il messaggio (${status}${reason ? `, ${reason}` : ''}).`, true);
}
