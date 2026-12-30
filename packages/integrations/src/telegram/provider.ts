import { TELEGRAM_CHAT_RESOURCE } from '@iconweave/contracts';
import { TELEGRAM_TEXT_MAX } from '@iconweave/core';
import { ProviderError, type ProviderRequest, type ProviderSuccess, type ToolProvider } from '../tool-provider.js';
import { requestNeverSent } from '../network-failure.js';

// Fornitore Telegram: una sola operazione, `telegram.notification.send` (L0, effetto), verso la sola conversazione
// configurata nel worker. Il bot NON ascolta: nessuna lettura degli aggiornamenti, nessun webhook, nessun comando
// (regole 3 e 11). Il fornitore non espone nessun'altra operazione e non ha `verify`: Telegram non offre un modo
// affidabile per sapere se un messaggio è arrivato, quindi un esito incerto resta UNKNOWN e si chiude a mano.
//
// Verificato sulla documentazione ufficiale della Bot API il 16/11/2026 (non sul bot vero):
// - richieste `https://api.telegram.org/bot<token>/<metodo>` con corpo JSON; risposta `{ ok, result }` oppure
//   `{ ok: false, error_code, description, parameters? }`, con `parameters.retry_after` (secondi) quando si supera il
//   limite («flood control»);
// - `sendMessage`: `chat_id`, `text` (1–4096 caratteri), `link_preview_options: { is_disabled: true }`; nessun
//   `parse_mode` (testo semplice: nessun markup interpretato); restituisce il `Message` inviato (`message_id`, `date`);
// - limiti: evitare più di un messaggio al secondo nella stessa conversazione (poi 429).
// Assunzioni da provare sul bot vero: le risposte 400/401/403/404/429 vogliono dire «messaggio non inviato»
// (esito certo); i testi di `description` per bot bloccato («bot was blocked by the user»), conversazione inesistente
// («chat not found») e utente disattivato («user is deactivated»).
//
// Il token sta nell'indirizzo della richiesta: non compare mai in un errore, in un risultato o in un log. Gli errori di
// rete sono riscritti con un testo fisso, senza l'indirizzo né il messaggio originale.

export const TELEGRAM_PROVIDER_NAME = 'telegram';
export const TELEGRAM_API_BASE_URL = 'https://api.telegram.org';
const OPERATION = 'telegram.notification.send';
const MAX_RESPONSE_BYTES = 100_000;

/** Forma del token dei bot (`<id>:<segreto>`), controllata prima di ogni richiesta. */
export const TELEGRAM_TOKEN_PATTERN = /^\d{5,20}:[A-Za-z0-9_-]{30,80}$/;
/** Identificativo di una conversazione: intero, negativo per gruppi e canali (qui ammessi solo positivi: privata). */
export const TELEGRAM_PRIVATE_CHAT_PATTERN = /^[1-9]\d{0,19}$/;

export interface TelegramCredentials {
  botToken: string;
  chatId: string;
}

export interface TelegramProviderOptions {
  /** Null se manca una delle variabili (o non è valida): il fornitore non è configurato. */
  credentials: TelegramCredentials | null;
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  apiBaseUrl?: string;
  /** Tempo massimo di una richiesta (predefinito 10 s), sotto il timeout del Gateway. */
  timeoutMs?: number;
  /** Messaggi al minuto che il fornitore si concede (predefinito 20, sotto i limiti del servizio). */
  messagesPerMinute?: number;
  now?: () => number;
}

/** Risultato registrato nel ledger: solo l'identificativo del messaggio e la data, mai la conversazione né il testo. */
export interface TelegramSendResult {
  messageId: number;
  sentAt: string | null;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const reject = (detail: string) => new ProviderError('REQUEST_REJECTED', `Notifica non valida: ${detail}.`, true);

/** Controlli del payload: esattamente `{ chat, text }`, conversazione = alias configurato, testo semplice. */
function sendInput(payload: Record<string, unknown>): { text: string } {
  for (const key of Object.keys(payload)) {
    if (key !== 'chat' && key !== 'text') throw reject(`campo ${key.slice(0, 40)} non previsto`);
  }
  if (payload.chat !== TELEGRAM_CHAT_RESOURCE) throw reject('conversazione diversa da quella configurata nel worker');
  const text = payload.text;
  if (typeof text !== 'string' || text.trim() === '' || text.length > TELEGRAM_TEXT_MAX) throw reject('testo vuoto o troppo lungo');
  if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(text)) throw reject('caratteri di controllo nel testo');
  return { text };
}

/** Finestra mobile di un minuto per il conto dei messaggi. */
class MinuteWindow {
  private readonly sent: number[] = [];

  constructor(
    private readonly limit: number,
    private readonly now: () => number,
  ) {}

  /** Null se si può inviare (e lo conta), altrimenti i secondi da attendere. */
  take(): number | null {
    const now = this.now();
    while (this.sent.length > 0 && (this.sent[0] as number) <= now - 60_000) this.sent.shift();
    if (this.sent.length >= this.limit) return Math.max(1, Math.ceil(((this.sent[0] as number) + 60_000 - now) / 1000));
    this.sent.push(now);
    return null;
  }
}

/** Errore di una risposta di Telegram: 4xx certo (nessun messaggio inviato), 5xx incerto. */
export function telegramError(status: number, description: string, retryAfter: number | null): ProviderError {
  const text = description.toLowerCase();
  if (status === 429) {
    return new ProviderError('RATE_LIMITED', 'Telegram chiede di rallentare (429): nessun messaggio inviato.', true, {
      retryAfterSeconds: retryAfter,
    });
  }
  if (status === 401 || status === 404) {
    return new ProviderError('UNAUTHORIZED', `Telegram ha rifiutato il token del bot (${status}): ripeti pnpm telegram:setup.`, true);
  }
  if (status === 403) {
    if (text.includes('deactivated')) {
      return new ProviderError('CHAT_UNAVAILABLE', "Telegram: l'utente della conversazione è disattivato (403). Ripeti pnpm telegram:setup.", true);
    }
    return new ProviderError('BOT_BLOCKED', 'Telegram: il bot è stato bloccato o non può scrivere nella conversazione (403). Sbloccalo e ripeti pnpm telegram:setup.', true);
  }
  if (status === 400 && text.includes('chat not found')) {
    return new ProviderError('CHAT_NOT_FOUND', 'Telegram: conversazione inesistente (400). Ripeti pnpm telegram:setup.', true);
  }
  if (status >= 500) return new ProviderError('SERVER_ERROR', `Telegram non è disponibile (${status}): esito dell’invio incerto.`, false);
  if (status >= 400) return new ProviderError('REQUEST_REJECTED', `Telegram ha rifiutato il messaggio (${status}).`, true);
  return new ProviderError('RESPONSE_INVALID', `Risposta di Telegram inattesa (${status}): esito dell’invio incerto.`, false);
}

export class TelegramProvider implements ToolProvider {
  readonly name = TELEGRAM_PROVIDER_NAME;
  readonly operations: readonly string[] = [OPERATION];
  /** Campo privato vero (`#`): non compare in `JSON.stringify` né nell'ispezione di un log. */
  readonly #credentials: TelegramCredentials | null;
  private readonly fetchFn: (input: string, init: RequestInit) => Promise<Response>;
  private readonly apiBaseUrl: string;
  private readonly timeoutMs: number;
  private readonly window: MinuteWindow;

  constructor(options: TelegramProviderOptions) {
    const c = options.credentials;
    this.#credentials =
      c && TELEGRAM_TOKEN_PATTERN.test(c.botToken.trim()) && TELEGRAM_PRIVATE_CHAT_PATTERN.test(c.chatId.trim())
        ? { botToken: c.botToken.trim(), chatId: c.chatId.trim() }
        : null;
    this.fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
    this.apiBaseUrl = (options.apiBaseUrl ?? TELEGRAM_API_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.window = new MinuteWindow(options.messagesPerMinute ?? 20, options.now ?? (() => Date.now()));
  }

  /** Vero se il worker ha token e conversazione validi. Non dice quali sono. */
  get configured(): boolean {
    return this.#credentials !== null;
  }

  async execute(request: ProviderRequest): Promise<ProviderSuccess> {
    if (request.operationType !== OPERATION) throw new ProviderError('REQUEST_REJECTED', 'Operazione non eseguita da questo fornitore.', true);
    const { text } = sendInput(request.payload as Record<string, unknown>);
    if (!this.#credentials) {
      throw new ProviderError('NOT_CONFIGURED', 'Notifiche non configurate: mancano TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID validi nel .env del worker.', true);
    }
    const wait = this.window.take();
    if (wait !== null) {
      throw new ProviderError('RATE_LIMITED', 'Limite di invio del worker raggiunto: nessun messaggio inviato.', true, { retryAfterSeconds: wait });
    }
    const response = await this.send({
      chat_id: this.#credentials.chatId,
      text,
      link_preview_options: { is_disabled: true },
    });
    // Da qui ogni problema di lettura della risposta lascia l'esito incerto.
    const body = await readBody(response);
    const parsed = parseJson(body);
    if (!response.ok) {
      const description = isObject(parsed) && typeof parsed.description === 'string' ? parsed.description.slice(0, 300) : '';
      const parameters = isObject(parsed) && isObject(parsed.parameters) ? parsed.parameters : null;
      const retryAfter =
        parameters && typeof parameters.retry_after === 'number' && Number.isFinite(parameters.retry_after) && parameters.retry_after >= 0
          ? Math.ceil(parameters.retry_after)
          : null;
      throw telegramError(response.status, description, retryAfter);
    }
    if (!isObject(parsed) || parsed.ok !== true || !isObject(parsed.result)) {
      throw new ProviderError('RESPONSE_INVALID', 'Risposta di Telegram all’invio con una forma inattesa: esito incerto.', false);
    }
    const id = parsed.result.message_id;
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) {
      throw new ProviderError('RESPONSE_INVALID', 'Risposta di Telegram senza identificativo del messaggio: esito incerto.', false);
    }
    const date = parsed.result.date;
    const result: TelegramSendResult = {
      messageId: id,
      sentAt: typeof date === 'number' && Number.isSafeInteger(date) && date > 0 ? new Date(date * 1000).toISOString() : null,
    };
    return { remoteOperationId: String(id), result: { ...result }, costCents: 0 };
  }

  /** Una sola richiesta `sendMessage`. Gli errori di rete non riportano mai l'indirizzo (contiene il token). */
  private async send(body: Record<string, unknown>): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();
    const url = `${this.apiBaseUrl}/bot${(this.#credentials as TelegramCredentials).botToken}/sendMessage`;
    try {
      return await this.fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
        redirect: 'error',
      });
    } catch (error) {
      // Richiesta mai partita (connessione mai aperta): esito certo, nessun invio; si riprende con un messaggio nuovo.
      if (requestNeverSent(error)) {
        throw new ProviderError('NOT_SENT', 'Telegram non raggiunto: la richiesta non è partita (nessun invio).', true);
      }
      if (controller.signal.aborted) {
        throw new ProviderError('TIMEOUT', `Telegram non ha risposto entro ${this.timeoutMs} ms: esito dell’invio incerto.`, false);
      }
      throw new ProviderError('NETWORK', 'Telegram non raggiungibile (errore di rete): esito dell’invio incerto.', false);
    } finally {
      clearTimeout(timer);
    }
  }
}

async function readBody(response: Response): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? '0');
  const certain = !response.ok && response.status < 500;
  if (declared > MAX_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new ProviderError('RESPONSE_INVALID', 'Risposta di Telegram oltre la dimensione ammessa.', certain);
  }
  let body: string;
  try {
    body = await response.text();
  } catch {
    // Con una risposta 4xx l'esito resta certo (il servizio ha rifiutato); altrimenti incerto.
    if (certain) return '';
    throw new ProviderError('NETWORK', 'Risposta di Telegram interrotta: esito dell’invio incerto.', false);
  }
  if (body.length > MAX_RESPONSE_BYTES) throw new ProviderError('RESPONSE_INVALID', 'Risposta di Telegram oltre la dimensione ammessa.', certain);
  return body;
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}
