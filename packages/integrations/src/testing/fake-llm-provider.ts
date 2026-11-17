import type { ModelRoute, RouteConfig } from '@iconweave/core';
import type { LLMErrorCode, LLMProvider, LLMProviderRequest, LLMResult, LLMUsage } from '../llm/provider.js';

/**
 * Esito programmato della prossima chiamata:
 * - `complete`: risposta di testo (se la richiesta ha uno schema, il testo si valida con lo schema come farebbe un
 *   adattatore vero: fuori schema ⇒ `OUTPUT_INVALID`);
 * - `refuse`: rifiuto del modello con categoria;
 * - `fail`: errore tradotto, con attesa suggerita facoltativa;
 * - `throw`: il fornitore viola il contratto e lancia (la porta d'ingresso lo traduce in `UNKNOWN`);
 * - `hang`: nessuna risposta finché la prova non chiama `release()` (per guardare il database durante la chiamata).
 */
export type FakeLLMBehaviour =
  | { kind: 'complete'; text: string; usage?: Partial<LLMUsage>; modelId?: string; stopReason?: string }
  | { kind: 'refuse'; category?: string | null; usage?: Partial<LLMUsage> | null }
  | { kind: 'fail'; code: LLMErrorCode; retryAfterMs?: number }
  | { kind: 'throw' }
  | { kind: 'hang'; then?: FakeLLMBehaviour };

const DEFAULT_USAGE: LLMUsage = { input: 100, output: 50, cacheRead: 0, cacheWrite: 0 };

/** Fornitore di modelli simulato per le prove: registra ogni richiesta, risponde come programmato. Nessuna rete. */
export class FakeLLMProvider implements LLMProvider {
  readonly route: ModelRoute;
  /** Ogni richiesta ricevuta, nell'ordine. */
  readonly requests: Array<LLMProviderRequest<unknown>> = [];
  private readonly queue: FakeLLMBehaviour[] = [];
  private readonly hanging: Array<() => void> = [];
  /** Chiamato all'arrivo di ogni richiesta, prima della risposta (per osservare lo stato durante la chiamata). */
  onCall: ((request: LLMProviderRequest<unknown>) => Promise<void> | void) | null = null;

  /** Configurazioni servibili (per esempio solo l'endpoint globale); assente ⇒ tutte, come un fornitore vero senza. */
  readonly supportsRouteConfig?: (routeConfig: RouteConfig) => boolean;

  /** Vale per ogni strada, comprese quelle compatibili OpenAI (`openai`, `openrouter`, `lmstudio`). */
  constructor(route: ModelRoute = 'anthropic_api', options: { supportsRouteConfig?: (routeConfig: RouteConfig) => boolean } = {}) {
    this.route = route;
    if (options.supportsRouteConfig) this.supportsRouteConfig = options.supportsRouteConfig;
  }

  /** Accoda gli esiti delle prossime chiamate; senza esiti in coda la risposta è un testo fisso. */
  program(...behaviours: FakeLLMBehaviour[]): this {
    this.queue.push(...behaviours);
    return this;
  }

  /** Sblocca le chiamate in attesa (`hang`). */
  release(): void {
    for (const resolve of this.hanging.splice(0)) resolve();
  }

  async complete<T>(request: LLMProviderRequest<T>): Promise<LLMResult<T>> {
    this.requests.push(request as LLMProviderRequest<unknown>);
    if (this.onCall) await this.onCall(request as LLMProviderRequest<unknown>);
    return this.respond(this.queue.shift() ?? { kind: 'complete', text: 'Risposta simulata' }, request);
  }

  private async respond<T>(behaviour: FakeLLMBehaviour, request: LLMProviderRequest<T>): Promise<LLMResult<T>> {
    switch (behaviour.kind) {
      case 'hang':
        await new Promise<void>((resolve) => this.hanging.push(resolve));
        return this.respond(behaviour.then ?? { kind: 'complete', text: 'Risposta simulata' }, request);
      case 'throw':
        throw new Error('Fornitore simulato: eccezione non tradotta');
      case 'fail':
        return behaviour.retryAfterMs === undefined
          ? { status: 'failed', code: behaviour.code }
          : { status: 'failed', code: behaviour.code, retryAfterMs: behaviour.retryAfterMs };
      case 'refuse':
        return {
          status: 'refused',
          category: behaviour.category ?? null,
          usage: behaviour.usage === null ? null : { ...DEFAULT_USAGE, ...behaviour.usage },
        };
      case 'complete': {
        const usage = { ...DEFAULT_USAGE, ...behaviour.usage };
        let parsed: T | null = null;
        if (request.outputSchema) {
          let json: unknown;
          try {
            json = JSON.parse(behaviour.text);
          } catch {
            return { status: 'failed', code: 'OUTPUT_INVALID', usage };
          }
          const result = request.outputSchema.safeParse(json);
          if (!result.success) return { status: 'failed', code: 'OUTPUT_INVALID', usage };
          parsed = result.data;
        }
        return {
          status: 'completed',
          text: behaviour.text,
          parsed,
          usage,
          modelId: behaviour.modelId ?? request.modelId,
          stopReason: behaviour.stopReason ?? 'end_turn',
        };
      }
    }
  }
}
