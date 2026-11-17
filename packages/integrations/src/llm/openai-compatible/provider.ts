import {
  type EndpointRouteConfig,
  type ModelEndpoint,
  type OpenAICompatibleRoute,
  type RouteConfig,
  checkLocalModelBaseUrl,
  checkRouteConfig,
  modelBaseUrl,
} from '@iconweave/core';
import OpenAI, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
  AuthenticationError,
  BadRequestError,
  InternalServerError,
  NotFoundError,
  PermissionDeniedError,
  RateLimitError,
  UnprocessableEntityError,
} from 'openai';
import { zodResponseFormat } from 'openai/helpers/zod';
import type { ChatCompletion, ChatCompletionCreateParamsNonStreaming } from 'openai/resources/chat/completions';
import { retryAfterMs } from '../anthropic/provider.js';
import type { LLMErrorCode, LLMProvider, LLMProviderRequest, LLMResult, LLMUsage } from '../provider.js';
import { requestProblem } from '../provider.js';

// Adattatore «compatibile OpenAI», con l'SDK ufficiale `openai` e Chat Completions, per tre strade:
// - `openai`: l'API di OpenAI (non l'abbonamento ChatGPT, che non dà una chiave API). Endpoint `global` con
//   OPENAI_API_KEY, `eu` con la chiave di un progetto creato con regione Europa (OPENAI_EU_API_KEY): una chiamata
//   europea senza la chiave europea non parte e non usa mai la chiave globale (`supportsRouteConfig` ⇒ false, la
//   porta d'ingresso registra PROVIDER_NOT_CONFIGURED);
// - `openrouter`: l'aggregatore, una chiave per entrambi gli endpoint;
// - `lmstudio`: il server locale di LM Studio, all'indirizzo loopback dato dal worker; chiave facoltativa.
// Indirizzi: per `openai` e `openrouter` SOLO da `modelBaseUrl` di @iconweave/core (costanti nel codice), mai dalla voce
// del catalogo, dall'ambiente (OPENAI_BASE_URL è ignorata: l'indirizzo è sempre esplicito) né da un'opzione; per
// `lmstudio` solo se `checkLocalModelBaseUrl` lo ammette.
// Regole: nessun tentativo automatico del client (`maxRetries: 0`), timeout e annullamento dalla richiesta, risposta
// strutturata con `response_format: json_schema` (strict) e validazione Zod qui, rifiuto (`message.refusal` o
// `finish_reason: content_filter`) come esito `refused`, errori dalle classi tipizzate dell'SDK e dallo stato HTTP, mai
// dal testo del fornitore, che non esce mai (potrebbe ripetere il prompt). Registro dell'SDK spento (`logLevel: 'off'`,
// anche se OPENAI_LOG chiedesse `debug`): il testo di richiesta e risposta non finisce mai nei log. Organizzazione e
// progetto non si leggono dall'ambiente (`null`): vale il progetto della chiave. Nessuna intestazione HTTP-Referer o
// X-Title verso OpenRouter (niente dati dell'azienda).
//
// Ragionamento (`effort` dell'assegnazione):
// - OpenAI: `reasoning_effort` solo per i modelli di ragionamento (serie `o<n>` e da `gpt-5` in poi,
//   `OPENAI_REASONING_MODEL_PATTERN`): gli altri (per esempio `gpt-4.1`) lo rifiutano con un 400. I nostri livelli
//   `low`…`max` sono tutti valori ammessi dall'SDK (`ReasoningEffort`).
// - OpenRouter: `reasoning: { effort }`, il campo documentato («Reasoning tokens»: valori max, xhigh, high, medium,
//   low, minimal, none); OpenRouter lo adatta al modello a monte.
// - LM Studio: nulla (il server non documenta un campo di ragionamento comune ai modelli).
//
// OpenRouter («Provider routing»): `provider: { data_collection: 'deny', allow_fallbacks: false, zdr: true }`, cioè solo
// fornitori che non conservano i dati per addestrare, nessun ripiego verso altri fornitori, solo endpoint a
// conservazione zero. `require_parameters` non si manda: escluderebbe i modelli senza ragionamento quando chiediamo
// `reasoning`; la risposta strutturata è comunque ricontrollata qui con lo schema.

/** Segnaposto della chiave di LM Studio quando non ne serve una: l'SDK vuole comunque un valore. */
export const LMSTUDIO_PLACEHOLDER_KEY = 'lm-studio';

/** Nome dello schema della risposta strutturata (`json_schema.name`). */
export const OPENAI_COMPATIBLE_SCHEMA_NAME = 'risposta';

/** Modelli di OpenAI che accettano `reasoning_effort`: serie `o<n>` e `gpt-5` (e successive `gpt-6`…). */
export const OPENAI_REASONING_MODEL_PATTERN = /^(?:o[1-9][a-z0-9.-]*|gpt-(?:[5-9]|\d{2,})(?:[.-][a-z0-9.-]*)?)$/;

interface CommonOptions {
  /** Solo per le prove: `fetch` finto (nessuna rete). L'indirizzo resta quello fisso della strada. */
  fetch?: typeof fetch;
}

export type OpenAICompatibleProviderOptions =
  | (CommonOptions & {
      route: 'openai';
      /** Chiave per endpoint: `global` dell'API di OpenAI, `eu` del progetto creato con regione Europa. */
      apiKeys: Partial<Record<ModelEndpoint, string>>;
    })
  | (CommonOptions & { route: 'openrouter'; apiKey: string })
  | (CommonOptions & {
      route: 'lmstudio';
      /** Indirizzo del server locale, solo loopback (`checkLocalModelBaseUrl`). */
      baseURL: string;
      apiKey?: string | null;
    });

type ChatClient = Pick<OpenAI, 'chat'>;

export class OpenAICompatibleProvider implements LLMProvider {
  readonly route: OpenAICompatibleRoute;
  /** Chiave per endpoint (`global`/`eu`); per LM Studio sotto `global`. Mai esposta. */
  readonly #keys: Partial<Record<ModelEndpoint, string>>;
  /** Indirizzo di LM Studio già controllato; null per le altre strade. */
  readonly #localBaseURL: string | null;
  readonly #fetch: typeof fetch | undefined;
  /** Un client per indirizzo base, creato alla prima chiamata. */
  readonly #clients = new Map<string, ChatClient>();

  constructor(options: OpenAICompatibleProviderOptions) {
    this.route = options.route;
    this.#fetch = options.fetch;
    if (options.route === 'openai') {
      const keys: Partial<Record<ModelEndpoint, string>> = {};
      for (const endpoint of ['global', 'eu'] as const) {
        const key = options.apiKeys[endpoint]?.trim();
        if (key) keys[endpoint] = key;
      }
      if (Object.keys(keys).length === 0) throw new Error('Manca la chiave dell’API di OpenAI.');
      this.#keys = keys;
      this.#localBaseURL = null;
    } else if (options.route === 'openrouter') {
      const key = options.apiKey.trim();
      if (key === '') throw new Error('Manca la chiave di OpenRouter.');
      this.#keys = { global: key, eu: key };
      this.#localBaseURL = null;
    } else {
      const local = checkLocalModelBaseUrl(options.baseURL);
      // Il motivo non ripete mai l'indirizzo.
      if (!local.ok) throw new Error(`Indirizzo di LM Studio non ammesso: ${local.reason}.`);
      this.#localBaseURL = local.url;
      this.#keys = { global: options.apiKey?.trim() || LMSTUDIO_PLACEHOLDER_KEY };
    }
  }

  /** Endpoint servibile: configurazione valida della strada e, per `openai`, la chiave di quell'endpoint. */
  supportsRouteConfig(routeConfig: RouteConfig): boolean {
    return this.#target(routeConfig) !== null;
  }

  async complete<T>(request: LLMProviderRequest<T>): Promise<LLMResult<T>> {
    if (requestProblem(request) !== null) return { status: 'failed', code: 'INVALID_REQUEST' };
    if (request.signal?.aborted) return { status: 'failed', code: 'UNKNOWN' };
    const target = this.#target(request.routeConfig);
    // Configurazione non valida ⇒ richiesta non valida; endpoint senza la sua chiave ⇒ credenziali mancanti.
    if (target === null) {
      return { status: 'failed', code: checkRouteConfig(this.route, request.routeConfig).ok ? 'AUTH' : 'INVALID_REQUEST' };
    }
    let params: ChatCompletionCreateParamsNonStreaming;
    try {
      // Uno schema che non si traduce in JSON Schema è una richiesta non valida, scoperta prima di partire.
      params = this.#params(request);
    } catch {
      return { status: 'failed', code: 'INVALID_REQUEST' };
    }
    const client = this.#client(target.baseURL, target.apiKey);
    const options = {
      timeout: request.timeoutMs,
      maxRetries: 0,
      ...(request.signal ? { signal: request.signal } : {}),
    };
    let completion: ChatCompletion;
    try {
      completion = await client.chat.completions.create(params, options);
    } catch (error) {
      return translateOpenAIError(error);
    }
    try {
      return interpret(completion, request);
    } catch {
      return { status: 'failed', code: 'UNKNOWN' };
    }
  }

  /** Indirizzo e chiave per la configurazione della voce, oppure null se non servibile. */
  #target(routeConfig: unknown): { baseURL: string; apiKey: string } | null {
    const config = checkRouteConfig(this.route, routeConfig);
    if (!config.ok) return null;
    if (this.route === 'lmstudio') {
      const apiKey = this.#keys.global;
      return this.#localBaseURL && apiKey ? { baseURL: this.#localBaseURL, apiKey } : null;
    }
    const endpoint = (config.config as EndpointRouteConfig).endpoint;
    const baseURL = modelBaseUrl(this.route, config.config);
    // Mai la chiave di un altro endpoint: l'europea vale solo per `eu`, la globale solo per `global`.
    const apiKey = this.#keys[endpoint];
    return baseURL && apiKey ? { baseURL, apiKey } : null;
  }

  #client(baseURL: string, apiKey: string): ChatClient {
    const existing = this.#clients.get(baseURL);
    if (existing) return existing;
    const created = new OpenAI({
      apiKey,
      baseURL,
      organization: null,
      project: null,
      webhookSecret: null,
      maxRetries: 0,
      logLevel: 'off',
      ...(this.#fetch ? { fetch: this.#fetch } : {}),
    });
    this.#clients.set(baseURL, created);
    return created;
  }

  /** Parametri della richiesta: solo i campi ammessi, nient'altro. */
  #params<T>(request: LLMProviderRequest<T>): ChatCompletionCreateParamsNonStreaming {
    const params: ChatCompletionCreateParamsNonStreaming & Record<string, unknown> = {
      model: request.modelId,
      // OpenAI: `max_completion_tokens` (i modelli di ragionamento rifiutano `max_tokens`); OpenRouter e LM Studio
      // documentano `max_tokens`.
      ...(this.route === 'openai' ? { max_completion_tokens: request.maxTokens } : { max_tokens: request.maxTokens }),
      messages: [
        // `system` e non `developer`: lo capiscono OpenAI, OpenRouter e LM Studio.
        ...(request.system.length > 0 ? [{ role: 'system' as const, content: request.system }] : []),
        ...request.messages.map((m) => ({ role: m.role, content: m.text })),
      ],
    };
    if (request.outputSchema) {
      const format = zodResponseFormat(request.outputSchema, OPENAI_COMPATIBLE_SCHEMA_NAME);
      // Oggetto semplice: solo i campi documentati, senza le proprietà di servizio dell'aiutante dell'SDK.
      params.response_format = {
        type: 'json_schema',
        json_schema: { name: OPENAI_COMPATIBLE_SCHEMA_NAME, schema: format.json_schema.schema ?? {}, strict: true },
      };
    }
    if (this.route === 'openai' && OPENAI_REASONING_MODEL_PATTERN.test(request.modelId)) {
      params.reasoning_effort = request.effort;
    }
    if (this.route === 'openrouter') {
      params.reasoning = { effort: request.effort };
      params.provider = { data_collection: 'deny', allow_fallbacks: false, zdr: true };
    }
    return params;
  }
}

/**
 * Token dall'`usage` di Chat Completions. `prompt_tokens` comprende i token letti dalla cache (`cached_tokens`) e
 * quelli scritti (`cache_write_tokens`, quando il fornitore li riporta): si tolgono dall'ingresso, così nessun token si
 * conta due volte.
 */
export function openAIUsageOf(usage: ChatCompletion['usage'] | undefined | null): LLMUsage {
  const n = (value: unknown) => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0);
  const prompt = n(usage?.prompt_tokens);
  const cacheRead = Math.min(n(usage?.prompt_tokens_details?.cached_tokens), prompt);
  const cacheWrite = Math.min(n(usage?.prompt_tokens_details?.cache_write_tokens), prompt - cacheRead);
  return { input: prompt - cacheRead - cacheWrite, output: n(usage?.completion_tokens), cacheRead, cacheWrite };
}

function interpret<T>(completion: ChatCompletion, request: LLMProviderRequest<T>): LLMResult<T> {
  const usage = openAIUsageOf(completion.usage);
  const choice = completion.choices?.[0];
  if (!choice) return { status: 'failed', code: 'UNKNOWN', usage };
  const refusal = choice.message?.refusal;
  if (choice.finish_reason === 'content_filter') return { status: 'refused', category: 'content_filter', usage };
  if (typeof refusal === 'string' && refusal.length > 0) return { status: 'refused', category: null, usage };
  const text = typeof choice.message?.content === 'string' ? choice.message.content : '';
  const modelId = typeof completion.model === 'string' && completion.model !== '' ? completion.model : request.modelId;
  const stopReason = choice.finish_reason ?? 'unknown';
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

/** Codici d'errore strutturati (mai il testo) che indicano un contesto superato. */
const CONTEXT_ERROR_CODES = new Set(['context_length_exceeded', 'string_above_max_length']);

/** Errori dell'SDK ⇒ codici nostri, dal più specifico al più generico. Mai il messaggio del fornitore. */
export function translateOpenAIError(error: unknown): { status: 'failed'; code: LLMErrorCode; retryAfterMs?: number } {
  const failed = (code: LLMErrorCode, wait?: number) =>
    wait === undefined ? { status: 'failed' as const, code } : { status: 'failed' as const, code, retryAfterMs: wait };
  if (error instanceof APIUserAbortError) return failed('UNKNOWN');
  if (error instanceof APIConnectionTimeoutError) return failed('TIMEOUT');
  if (error instanceof APIConnectionError) return failed('NETWORK');
  if (error instanceof RateLimitError) return failed('RATE_LIMITED', retryAfterMs(error.headers));
  if (error instanceof AuthenticationError || error instanceof PermissionDeniedError) return failed('AUTH');
  if (error instanceof APIError) {
    const status = error.status;
    // 408 e 504: il servizio non ha risposto in tempo.
    if (status === 408 || status === 504) return failed('TIMEOUT');
    // 5xx (500, 502, 503, 529…): sovraccarico o errore transitorio del fornitore.
    if (error instanceof InternalServerError || (typeof status === 'number' && status >= 500)) {
      return failed('OVERLOADED', retryAfterMs(error.headers));
    }
    if (status === 413) return failed('CONTEXT_TOO_LONG');
    // 402: credito o fatturazione del conto (OpenRouter), come le credenziali.
    if (status === 402) return failed('AUTH');
    if (typeof error.code === 'string' && CONTEXT_ERROR_CODES.has(error.code)) return failed('CONTEXT_TOO_LONG');
    if (error instanceof BadRequestError || error instanceof NotFoundError || error instanceof UnprocessableEntityError) {
      return failed('INVALID_REQUEST');
    }
  }
  return failed('UNKNOWN');
}
