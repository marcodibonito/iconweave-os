import { CHATGPT_PLAN_BASE_URL, type RouteConfig, checkRouteConfig } from '@iconweave/core';
import OpenAI, { APIError } from 'openai';
import { zodTextFormat } from 'openai/helpers/zod';
import type { Response as OpenAIResponse, ResponseCreateParamsStreaming, ResponseStreamEvent } from 'openai/resources/responses/responses';
import { translateOpenAIError } from '../openai-compatible/provider.js';
import type { LLMErrorCode, LLMProvider, LLMProviderRequest, LLMResult, LLMUsage } from '../provider.js';
import { requestProblem } from '../provider.js';
import type { ChatGptAccessTokenSource } from './session.js';

// Adattatore della strada `openai_chatgpt`: ChatGPT con l'abbonamento del proprietario, attraverso il flusso ufficiale
// «Sign in with ChatGPT» per app open source o ospitate in locale. Fonti: pagine «Models and inference», «Preview
// limitations» ed «Errors and recovery» di developers.openai.com/siwc/token-sharing-open-source.
// - Solo `POST https://api.openai.com/v1/responses` (indirizzo fisso, `CHATGPT_PLAN_BASE_URL`), mai `backend-api`; SDK
//   ufficiale `openai` con il token d'accesso come chiave (`Authorization: Bearer`), `maxRetries: 0`, registro spento,
//   organizzazione e progetto mai letti dall'ambiente.
// - Sempre `store: false` e `stream: true`; istruzioni in `instructions`, mai elementi `role: "system"` (rifiutati);
//   storia della conversazione intera in `input` (niente `previous_response_id`).
// - Mai i campi non ammessi dall'anteprima: `background`, `conversation`, `max_output_tokens`, `max_tool_calls`,
//   `metadata`, `moderation`, `multi_agent`, `prompt`, `prompt_cache_retention`, `safety_identifier`, `temperature`,
//   `top_logprobs`, `top_p`, `truncation`, `user`, `previous_response_id` (`CHATGPT_FORBIDDEN_FIELDS`). Quindi il
//   `maxTokens` della richiesta qui non si manda: il tetto lo decide il piano.
// - Ragionamento: la documentazione del flusso non dice nulla di `reasoning.effort` ⇒ non si manda (scelta prudente).
// - Risposta strutturata: la documentazione non la esclude ⇒ `text.format` `json_schema` strict, e la risposta si
//   ricontrolla comunque con lo schema Zod. Un `subscription_sharing_unsupported_capability` è `INVALID_REQUEST`, mai un
//   nuovo tentativo automatico senza schema.
// - Successo SOLO con l'evento `response.completed`; flusso finito senza ⇒ fallito. Uso dei token dall'`usage` della
//   risposta completata (`input_tokens` comprende i `cached_tokens`, che si tolgono).
// - Errori del piano: limite d'uso (429 `subscription_sharing_usage_limit_exceeded`) ⇒ `RATE_LIMITED` senza attesa
//   (nessuna ora di ripresa inventata) e nessun nuovo tentativo qui; 503 `…_usage_unavailable`/`…_user_unavailable` ⇒
//   `OVERLOADED` (transitorio); 403 `…_user_not_eligible` ⇒ `AUTH`; 400 `…_unsupported_capability` ⇒
//   `INVALID_REQUEST`; 401 `…_invalid_user` ⇒ `AUTH` e rinnovo alla prossima richiesta (conferma della
//   disconnessione), mai una cancellazione delle credenziali.
// - Il testo di richiesta e risposta non va mai nei log né negli errori.

/** Campi che il flusso non ammette: nessuno finisce mai nel corpo (lo controllano le prove). */
export const CHATGPT_FORBIDDEN_FIELDS = [
  'background',
  'conversation',
  'max_output_tokens',
  'max_tool_calls',
  'metadata',
  'moderation',
  'multi_agent',
  'prompt',
  'prompt_cache_retention',
  'safety_identifier',
  'temperature',
  'top_logprobs',
  'top_p',
  'truncation',
  'user',
  'previous_response_id',
  'reasoning',
] as const;

/** Nome dello schema della risposta strutturata (`text.format.name`). */
export const CHATGPT_SCHEMA_NAME = 'risposta';

/** Codici d'errore documentati del flusso ⇒ codici nostri. */
export const CHATGPT_ERROR_CODES: Readonly<Record<string, LLMErrorCode>> = {
  subscription_sharing_usage_limit_exceeded: 'RATE_LIMITED',
  subscription_sharing_usage_unavailable: 'OVERLOADED',
  subscription_sharing_user_unavailable: 'OVERLOADED',
  subscription_sharing_user_not_eligible: 'AUTH',
  subscription_sharing_unsupported_capability: 'INVALID_REQUEST',
  subscription_sharing_route_not_supported: 'INVALID_REQUEST',
  subscription_sharing_invalid_user: 'AUTH',
  chatpass_v2_scope_not_authorized: 'AUTH',
  chatpass_v2_invalid_authorization_context: 'AUTH',
  context_length_exceeded: 'CONTEXT_TOO_LONG',
};

export interface ChatGptPlanProviderOptions {
  session: ChatGptAccessTokenSource;
  /** Solo per le prove: `fetch` finto (nessuna rete). L'indirizzo resta quello fisso. */
  fetch?: typeof fetch;
}

type Failed = { status: 'failed'; code: LLMErrorCode; retryAfterMs?: number; usage?: LLMUsage | null };

export class ChatGptPlanProvider implements LLMProvider {
  readonly route = 'openai_chatgpt' as const;
  readonly #session: ChatGptAccessTokenSource;
  readonly #fetch: typeof fetch | undefined;

  constructor(options: ChatGptPlanProviderOptions) {
    this.#session = options.session;
    this.#fetch = options.fetch;
  }

  supportsRouteConfig(routeConfig: RouteConfig): boolean {
    return checkRouteConfig(this.route, routeConfig).ok;
  }

  async complete<T>(request: LLMProviderRequest<T>): Promise<LLMResult<T>> {
    if (requestProblem(request) !== null) return { status: 'failed', code: 'INVALID_REQUEST' };
    if (!checkRouteConfig(this.route, request.routeConfig).ok) return { status: 'failed', code: 'INVALID_REQUEST' };
    if (request.signal?.aborted) return { status: 'failed', code: 'UNKNOWN' };
    let params: ResponseCreateParamsStreaming;
    try {
      params = chatGptRequestBody(request);
    } catch {
      return { status: 'failed', code: 'INVALID_REQUEST' };
    }
    // Token prima della rete verso l'API: da riautorizzare o file non valido ⇒ AUTH senza contattare OpenAI.
    const token = await this.#session.accessToken();
    if (!token.ok) return { status: 'failed', code: token.code };

    const client = new OpenAI({
      apiKey: token.accessToken,
      baseURL: CHATGPT_PLAN_BASE_URL,
      organization: null,
      project: null,
      webhookSecret: null,
      maxRetries: 0,
      logLevel: 'off',
      ...(this.#fetch ? { fetch: this.#fetch } : {}),
    });
    // Tetto dell'intera chiamata (apertura e flusso) e annullamento di chi chiama.
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, request.timeoutMs);
    const onAbort = () => controller.abort();
    request.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const stream = await client.responses.create(params, { timeout: request.timeoutMs, maxRetries: 0, signal: controller.signal });
      return await this.#consume(stream, request);
    } catch (error) {
      if (timedOut) return { status: 'failed', code: 'TIMEOUT' };
      return this.#translate(error);
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', onAbort);
    }
  }

  async #consume<T>(stream: AsyncIterable<ResponseStreamEvent>, request: LLMProviderRequest<T>): Promise<LLMResult<T>> {
    let text = '';
    let refused = false;
    for await (const event of stream) {
      switch (event.type) {
        case 'response.output_text.delta':
          text += event.delta;
          break;
        case 'response.refusal.delta':
        case 'response.refusal.done':
          refused = true;
          break;
        case 'response.completed':
          return interpretCompleted(event.response, text, refused, request);
        case 'response.failed': {
          const code = event.response.error?.code;
          return { status: 'failed', code: codeOf(typeof code === 'string' ? code : null) ?? 'UNKNOWN', usage: usageOf(event.response.usage) };
        }
        case 'response.incomplete': {
          const reason = event.response.incomplete_details?.reason;
          if (reason === 'content_filter') return { status: 'refused', category: 'content_filter', usage: usageOf(event.response.usage) };
          return { status: 'failed', code: 'UNKNOWN', usage: usageOf(event.response.usage) };
        }
        case 'error':
          return { status: 'failed', code: codeOf(typeof event.code === 'string' ? event.code : null) ?? 'UNKNOWN' };
        default:
          break;
      }
    }
    // Flusso finito senza `response.completed`: mai un successo.
    return { status: 'failed', code: 'UNKNOWN' };
  }

  #translate(error: unknown): Failed {
    if (error instanceof APIError) {
      const mapped = codeOf(typeof error.code === 'string' ? error.code : null);
      if (error.status === 401) this.#session.markRejected();
      // Errori del piano: mai un'attesa suggerita (nessuna ora di ripresa da inventare).
      if (mapped) return { status: 'failed', code: mapped };
      // Corpo senza il codice strutturato (ammissione diretta, `{"detail": …}`): dallo stato HTTP.
      if (error.status === 401 || error.status === 403) return { status: 'failed', code: 'AUTH' };
      if (error.status === 503) return { status: 'failed', code: 'OVERLOADED' };
    }
    return translateOpenAIError(error);
  }
}

const codeOf = (code: string | null): LLMErrorCode | null =>
  code !== null && Object.prototype.hasOwnProperty.call(CHATGPT_ERROR_CODES, code) ? (CHATGPT_ERROR_CODES[code] ?? null) : null;

/**
 * Corpo della richiesta: solo i campi ammessi. Esportato per le prove: nessun campo vietato, `store: false` e
 * `stream: true` sempre presenti.
 */
export function chatGptRequestBody<T>(request: LLMProviderRequest<T>): ResponseCreateParamsStreaming {
  const body: ResponseCreateParamsStreaming = {
    model: request.modelId,
    input: request.messages.map((m) => ({ role: m.role, content: m.text })),
    store: false,
    stream: true,
  };
  if (request.system.length > 0) body.instructions = request.system;
  if (request.outputSchema) {
    const format = zodTextFormat(request.outputSchema, CHATGPT_SCHEMA_NAME);
    // Oggetto semplice: solo i campi documentati, senza le proprietà di servizio dell'aiutante dell'SDK.
    body.text = { format: { type: 'json_schema', name: CHATGPT_SCHEMA_NAME, schema: format.schema, strict: true } };
  }
  return body;
}

/** Token dall'`usage` della Responses API: i `cached_tokens` sono già dentro `input_tokens` e si tolgono. */
export function chatGptUsageOf(usage: OpenAIResponse['usage'] | undefined | null): LLMUsage {
  const n = (value: unknown) => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0);
  const input = n(usage?.input_tokens);
  const cacheRead = Math.min(n(usage?.input_tokens_details?.cached_tokens), input);
  return { input: input - cacheRead, output: n(usage?.output_tokens), cacheRead, cacheWrite: 0 };
}

const usageOf = (usage: OpenAIResponse['usage'] | undefined | null): LLMUsage | null => (usage ? chatGptUsageOf(usage) : null);

function interpretCompleted<T>(response: OpenAIResponse, streamed: string, refusedInStream: boolean, request: LLMProviderRequest<T>): LLMResult<T> {
  const usage = chatGptUsageOf(response.usage);
  let refused = refusedInStream;
  let fromOutput = '';
  for (const item of response.output ?? []) {
    if (item.type !== 'message') continue;
    for (const part of item.content ?? []) {
      if (part.type === 'refusal') refused = true;
      else if (part.type === 'output_text') fromOutput += part.text;
    }
  }
  if (refused) return { status: 'refused', category: null, usage };
  const text = streamed.length > 0 ? streamed : fromOutput;
  const modelId = typeof response.model === 'string' && response.model !== '' ? response.model : request.modelId;
  const stopReason = typeof response.status === 'string' ? response.status : 'completed';
  if (!request.outputSchema) return { status: 'completed', text, parsed: null, usage, modelId, stopReason };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { status: 'failed', code: 'OUTPUT_INVALID', usage };
  }
  const parsed = request.outputSchema.safeParse(json);
  if (!parsed.success) return { status: 'failed', code: 'OUTPUT_INVALID', usage };
  return { status: 'completed', text, parsed: parsed.data, usage, modelId, stopReason };
}
