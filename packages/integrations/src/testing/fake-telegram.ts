// Telegram finto, per le prove: risponde come descrive la documentazione della Bot API a `sendMessage`, `getMe`,
// `getUpdates` e `deleteWebhook` sull'indirizzo `https://api.telegram.org/bot<token>/<metodo>`. Si usa come `fetch`
// iniettata: nessuna rete. Le forme degli errori (`description` di bot bloccato, conversazione inesistente) sono le
// stesse assunzioni del fornitore, da provare sul bot vero.
//
// Simula anche ciò che serve alle prove: risposta persa dopo l'invio (`effect_then_network`), errori certi (403 bot
// bloccato, 400 conversazione inesistente, 401 token non valido), limite con `retry_after`, errore del servizio (500).

import { neverSentError } from './network-errors.js';

export const FAKE_TELEGRAM_TOKEN = '123456789:AAFakeTokenForTestsOnly_abcdefghijklmn';
export const FAKE_TELEGRAM_CHAT_ID = '424242';

export type FakeTelegramMethod = 'sendMessage' | 'getMe' | 'getUpdates' | 'deleteWebhook' | 'other';

export type FakeTelegramBehaviour = { on?: FakeTelegramMethod } & (
  | { kind: 'blocked' }
  | { kind: 'chat_not_found' }
  | { kind: 'unauthorized' }
  | { kind: 'rate_limited'; retryAfter: number }
  | { kind: 'server_error' }
  | { kind: 'network' }
  /** La connessione non si apre mai (nome del server non trovato o simile, puntata 112): nessun messaggio inviato. */
  | { kind: 'not_sent'; code?: string }
  /** Il messaggio arriva, poi la connessione cade (risposta persa dopo l'effetto). */
  | { kind: 'effect_then_network' }
  /** Il messaggio arriva, poi nessuna risposta finché la richiesta non scade. */
  | { kind: 'effect_then_hang' }
);

export interface FakeTelegramMessage {
  chatId: string;
  text: string;
  parseMode: unknown;
  linkPreviewDisabled: boolean;
  messageId: number;
}

export interface FakeTelegramUpdate {
  update_id: number;
  message?: { message_id: number; date: number; chat: { id: number; type: string; first_name?: string; title?: string }; text?: string };
  channel_post?: { message_id: number; date: number; chat: { id: number; type: string; title?: string } };
}

export interface FakeTelegramRequest {
  method: FakeTelegramMethod;
  /** Corpo JSON della richiesta (mai l'indirizzo: contiene il token). */
  body: unknown;
}

export class FakeTelegram {
  readonly messages: FakeTelegramMessage[] = [];
  readonly requests: FakeTelegramRequest[] = [];
  updates: FakeTelegramUpdate[] = [];
  webhookUrl = '';
  private behaviours: FakeTelegramBehaviour[] = [];
  private nextMessageId = 1;

  constructor(
    readonly options: { token?: string; chatId?: string; botUsername?: string } = {},
  ) {}

  get token(): string {
    return this.options.token ?? FAKE_TELEGRAM_TOKEN;
  }

  /** Comportamento della prossima richiesta (del metodo indicato, se c'è). Si consuma una volta. */
  failNext(behaviour: FakeTelegramBehaviour): this {
    this.behaviours.push(behaviour);
    return this;
  }

  readonly fetch = async (input: string, init: RequestInit): Promise<Response> => {
    const url = new URL(input);
    const match = /^\/bot([^/]+)\/([A-Za-z]+)$/.exec(url.pathname);
    const method: FakeTelegramMethod = match && ['sendMessage', 'getMe', 'getUpdates', 'deleteWebhook'].includes(match[2] as string)
      ? (match[2] as FakeTelegramMethod)
      : 'other';
    let body: unknown = null;
    if (typeof init.body === 'string' && init.body !== '') body = JSON.parse(init.body);
    this.requests.push({ method, body });
    if (!match || match[1] !== this.token) return json(401, { ok: false, error_code: 401, description: 'Unauthorized' });
    const index = this.behaviours.findIndex((b) => !b.on || b.on === method);
    const behaviour = index >= 0 ? this.behaviours.splice(index, 1)[0] : undefined;
    if (behaviour) {
      switch (behaviour.kind) {
        case 'blocked':
          return json(403, { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' });
        case 'chat_not_found':
          return json(400, { ok: false, error_code: 400, description: 'Bad Request: chat not found' });
        case 'unauthorized':
          return json(401, { ok: false, error_code: 401, description: 'Unauthorized' });
        case 'rate_limited':
          return json(429, {
            ok: false,
            error_code: 429,
            description: `Too Many Requests: retry after ${behaviour.retryAfter}`,
            parameters: { retry_after: behaviour.retryAfter },
          });
        case 'server_error':
          return json(500, { ok: false, error_code: 500, description: 'Internal Server Error' });
        case 'network':
          throw new TypeError(`fetch failed: ${input}`);
        case 'not_sent':
          throw neverSentError(behaviour.code);
        case 'effect_then_network':
          this.handle(method, body);
          throw new TypeError(`fetch failed: ${input}`);
        case 'effect_then_hang':
          this.handle(method, body);
          return new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new DOMException(`aborted ${input}`, 'AbortError')));
          });
      }
    }
    return this.handle(method, body);
  };

  private handle(method: FakeTelegramMethod, body: unknown): Response {
    const params = (body ?? {}) as Record<string, unknown>;
    switch (method) {
      case 'getMe':
        return json(200, { ok: true, result: { id: 123456789, is_bot: true, first_name: 'Iconweave', username: this.options.botUsername ?? 'iconweave_test_bot' } });
      case 'deleteWebhook':
        this.webhookUrl = '';
        return json(200, { ok: true, result: true });
      case 'getUpdates':
        if (this.webhookUrl) return json(409, { ok: false, error_code: 409, description: 'Conflict: can\'t use getUpdates method while webhook is active' });
        return json(200, { ok: true, result: this.updates });
      case 'sendMessage': {
        const chatId = String(params.chat_id ?? '');
        const text = typeof params.text === 'string' ? params.text : '';
        if (chatId !== (this.options.chatId ?? FAKE_TELEGRAM_CHAT_ID)) {
          return json(400, { ok: false, error_code: 400, description: 'Bad Request: chat not found' });
        }
        if (text.length < 1 || text.length > 4096) return json(400, { ok: false, error_code: 400, description: 'Bad Request: message text is empty' });
        const preview = params.link_preview_options as { is_disabled?: unknown } | undefined;
        const messageId = this.nextMessageId++;
        this.messages.push({ chatId, text, parseMode: params.parse_mode, linkPreviewDisabled: preview?.is_disabled === true, messageId });
        return json(200, {
          ok: true,
          result: { message_id: messageId, date: 1_794_800_000, chat: { id: Number(chatId), type: 'private' }, text },
        });
      }
      default:
        return json(404, { ok: false, error_code: 404, description: 'Not Found' });
    }
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
