import Anthropic, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
  AuthenticationError,
  BadRequestError,
  ContentTooLargeError,
  GatewayTimeoutError,
  NotFoundError,
  OverloadedError,
  PermissionDeniedError,
  RateLimitError,
  RequestTimeoutError,
  ServiceUnavailableError,
  UnprocessableEntityError,
} from '@anthropic-ai/sdk';
import { AnthropicBedrockMantle } from '@anthropic-ai/bedrock-sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { Message, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/messages/messages';
import { type BedrockRouteConfig, checkRouteConfig } from '@iconweave/core';
import type { LLMErrorCode, LLMProvider, LLMProviderRequest, LLMResult, LLMUsage } from '../provider.js';
import { requestProblem } from '../provider.js';

// Adattatore Anthropic, con l'SDK ufficiale: API diretta (`anthropic_api`, chiave ANTHROPIC_API_KEY) e Claude in
// Amazon Bedrock (`anthropic_bedrock`, client `AnthropicBedrockMantle`, regione dalla voce del catalogo, credenziali
// dalla catena standard di AWS; identificativi `anthropic.<modello>`).
// Regole: niente `temperature`/`top_p`/`top_k`, niente `thinking` con budget, ragionamento in `output_config.effort`,
// niente risposte precompilate, risposta strutturata con `output_config.format` e validazione Zod qui, rifiuto
// (`stop_reason: refusal`) come esito `refused`, streaming quando `maxTokens` è grande, nessun tentativo automatico
// del client (`maxRetries: 0`: li decide la porta d'ingresso), nessuna riserva lato server (`fallbacks`: la riserva la
// sceglie la porta d'ingresso, controllandola sulla classe dei dati). Errori dalle classi tipizzate dell'SDK, mai dal
// testo; il testo dell'errore del fornitore non esce mai (potrebbe contenere il prompt). Credenziali solo in campi
// privati, mai in log o errori.

/** Oltre questo `maxTokens` la chiamata usa lo streaming (`finalMessage()`), come raccomanda l'SDK. */
export const ANTHROPIC_STREAMING_MIN_TOKENS = 16_000;

/** Tetto dell'attesa suggerita accettata da `retry-after` (oltre, si riporta il tetto). */
export const ANTHROPIC_MAX_RETRY_AFTER_MS = 60 * 60 * 1000;

interface CommonOptions {
  /** Solo per le prove: `fetch` finto (nessuna rete). */
  fetch?: typeof fetch;
  /** Solo per le prove: indirizzo del servizio finto. */
  baseURL?: string;
}

export type AnthropicProviderOptions =
  | (CommonOptions & { route: 'anthropic_api'; apiKey: string })
  | (CommonOptions & {
      route: 'anthropic_bedrock';
      /**
       * Credenziali esplicite (solo prove o casi particolari). Assenti ⇒ catena standard di AWS (variabili `AWS_*`,
       * profilo, ruolo dell'istanza).
       */
      awsCredentials?: { accessKeyId: string; secretAccessKey: string; sessionToken?: string };
    });

type MessagesClient = Pick<Anthropic, 'messages'>;

export class AnthropicProvider implements LLMProvider {
  readonly route: 'anthropic_api' | 'anthropic_bedrock';
  readonly #options: AnthropicProviderOptions;
  /** API diretta: un client; Bedrock: un client per regione AWS, creato alla prima chiamata. */
  readonly #clients = new Map<string, MessagesClient>();

  constructor(options: AnthropicProviderOptions) {
    if (options.route === 'anthropic_api' && options.apiKey.trim() === '') {
      throw new Error('Manca la chiave dell’API di Anthropic.');
    }
    this.route = options.route;
    this.#options = options;
  }

  async complete<T>(request: LLMProviderRequest<T>): Promise<LLMResult<T>> {
    if (requestProblem(request) !== null) return { status: 'failed', code: 'INVALID_REQUEST' };
    if (request.signal?.aborted) return { status: 'failed', code: 'UNKNOWN' };
    let client: MessagesClient;
    let params: MessageCreateParamsNonStreaming;
    try {
      client = this.#client(request);
      // Uno schema che non si traduce in JSON Schema è una richiesta non valida, scoperta prima di partire.
      params = this.#params(request);
    } catch {
      return { status: 'failed', code: 'INVALID_REQUEST' };
    }
    const options = {
      timeout: request.timeoutMs,
      maxRetries: 0,
      ...(request.signal ? { signal: request.signal } : {}),
    };
    let message: Message;
    try {
      message =
        request.maxTokens > ANTHROPIC_STREAMING_MIN_TOKENS
          ? await client.messages.stream(params, options).finalMessage()
          : await client.messages.create(params, options);
    } catch (error) {
      return translateError(error);
    }
    try {
      return interpret(message, request);
    } catch {
      return { status: 'failed', code: 'UNKNOWN' };
    }
  }

  /** Parametri della richiesta: solo i campi ammessi, nient'altro. */
  #params<T>(request: LLMProviderRequest<T>): MessageCreateParamsNonStreaming {
    return {
      model: request.modelId,
      max_tokens: request.maxTokens,
      system: request.system,
      messages: request.messages.map((m) => ({ role: m.role, content: m.text })),
      output_config: {
        effort: request.effort,
        ...(request.outputSchema ? { format: zodOutputFormat(request.outputSchema) } : {}),
      },
    };
  }

  #client(request: LLMProviderRequest<unknown>): MessagesClient {
    const options = this.#options;
    const common = {
      maxRetries: 0,
      ...(options.fetch ? { fetch: options.fetch } : {}),
      ...(options.baseURL ? { baseURL: options.baseURL } : {}),
    };
    if (options.route === 'anthropic_api') {
      const existing = this.#clients.get('');
      if (existing) return existing;
      const created = new Anthropic({ apiKey: options.apiKey, authToken: null, ...common });
      this.#clients.set('', created);
      return created;
    }
    const config = checkRouteConfig('anthropic_bedrock', request.routeConfig);
    if (!config.ok) throw new Error('Configurazione di Bedrock non valida');
    const { awsRegion } = config.config as BedrockRouteConfig;
    const existing = this.#clients.get(awsRegion);
    if (existing) return existing;
    const credentials = options.awsCredentials;
    const created = new AnthropicBedrockMantle({
      awsRegion,
      ...common,
      ...(credentials
        ? {
            awsAccessKey: credentials.accessKeyId,
            awsSecretAccessKey: credentials.secretAccessKey,
            ...(credentials.sessionToken ? { awsSessionToken: credentials.sessionToken } : {}),
          }
        : {}),
    });
    this.#clients.set(awsRegion, created);
    return created;
  }
}

function usageOf(message: Message): LLMUsage {
  const usage = message.usage;
  return {
    input: usage.input_tokens,
    output: usage.output_tokens,
    cacheRead: usage.cache_read_input_tokens ?? 0,
    cacheWrite: usage.cache_creation_input_tokens ?? 0,
  };
}

function interpret<T>(message: Message, request: LLMProviderRequest<T>): LLMResult<T> {
  const usage = usageOf(message);
  if (message.stop_reason === 'refusal') {
    return { status: 'refused', category: message.stop_details?.category ?? null, usage };
  }
  if (message.stop_reason === 'model_context_window_exceeded') {
    return { status: 'failed', code: 'CONTEXT_TOO_LONG', usage };
  }
  const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
  if (!request.outputSchema) {
    return { status: 'completed', text, parsed: null, usage, modelId: message.model, stopReason: message.stop_reason ?? 'unknown' };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { status: 'failed', code: 'OUTPUT_INVALID', usage };
  }
  const parsed = request.outputSchema.safeParse(json);
  if (!parsed.success) return { status: 'failed', code: 'OUTPUT_INVALID', usage };
  return {
    status: 'completed',
    text,
    parsed: parsed.data,
    usage,
    modelId: message.model,
    stopReason: message.stop_reason ?? 'unknown',
  };
}

/** Attesa suggerita: `retry-after-ms`, poi `retry-after` (secondi o data HTTP). Assente o illeggibile ⇒ undefined. */
export function retryAfterMs(headers: Headers | undefined, now = Date.now()): number | undefined {
  if (!headers) return undefined;
  const cap = (ms: number) => Math.min(Math.max(0, Math.round(ms)), ANTHROPIC_MAX_RETRY_AFTER_MS);
  const ms = headers.get('retry-after-ms');
  if (ms !== null && /^\d+(\.\d+)?$/.test(ms.trim())) return cap(Number(ms));
  const value = headers.get('retry-after');
  if (value === null) return undefined;
  if (/^\d+(\.\d+)?$/.test(value.trim())) return cap(Number(value) * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : cap(date - now);
}

/** Errori dell'SDK ⇒ codici nostri, dal più specifico al più generico. Mai il messaggio del fornitore. */
export function translateError(error: unknown): { status: 'failed'; code: LLMErrorCode; retryAfterMs?: number } {
  const failed = (code: LLMErrorCode, wait?: number) =>
    wait === undefined ? { status: 'failed' as const, code } : { status: 'failed' as const, code, retryAfterMs: wait };
  if (error instanceof RateLimitError) return failed('RATE_LIMITED', retryAfterMs(error.headers));
  if (error instanceof OverloadedError || error instanceof ServiceUnavailableError) {
    return failed('OVERLOADED', retryAfterMs(error.headers));
  }
  if (error instanceof GatewayTimeoutError || error instanceof RequestTimeoutError) return failed('TIMEOUT');
  if (error instanceof ContentTooLargeError) return failed('CONTEXT_TOO_LONG');
  if (error instanceof AuthenticationError || error instanceof PermissionDeniedError) return failed('AUTH');
  if (error instanceof BadRequestError || error instanceof NotFoundError || error instanceof UnprocessableEntityError) {
    return failed('INVALID_REQUEST');
  }
  // 402: problema di fatturazione del conto, come le credenziali.
  if (error instanceof APIError && error.status === 402) return failed('AUTH');
  if (error instanceof APIUserAbortError) return failed('UNKNOWN');
  if (error instanceof APIConnectionTimeoutError) return failed('TIMEOUT');
  if (error instanceof APIConnectionError) return failed('NETWORK');
  return failed('UNKNOWN');
}
