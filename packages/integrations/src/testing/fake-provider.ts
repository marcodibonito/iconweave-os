import type { JsonValue } from '@iconweave/core';
import {
  ProviderError,
  type ProviderRequest,
  type ProviderSuccess,
  type ToolProvider,
  type VerificationResult,
} from '../tool-provider.js';

/**
 * Comportamento della prossima chiamata:
 * - `succeed`: effetto e risposta (dopo `delayMs`, se indicato);
 * - `fail_certain`: rifiuto certo prima dell'effetto (ProviderError con `certain: true`);
 * - `throw_after_effect`: l'effetto avviene, poi un'eccezione (risposta persa);
 * - `throw_before_effect`: eccezione senza effetto, ma non dichiarata certa (il Gateway non può saperlo);
 * - `hang`: nessuna risposta finché la prova non chiama `release()`; con `effect: true` l'effetto avviene subito
 *   (simula il timeout dopo l'invio o il crash dell'esecutore prima di registrare l'esito).
 */
export type FakeBehaviour =
  | { kind: 'succeed'; result?: JsonValue; costCents?: number; delayMs?: number }
  | { kind: 'fail_certain'; message?: string; code?: string; retryAfterSeconds?: number }
  | { kind: 'throw_after_effect' }
  | { kind: 'throw_before_effect' }
  | { kind: 'hang'; effect: boolean };

export interface FakeEffect {
  idempotencyKey: string | null;
  operationType: string;
  payload: ProviderRequest['payload'];
  remoteOperationId: string;
}

export interface FakeProviderOptions {
  name: string;
  operations: readonly string[];
  /**
   * Verifica degli esiti incerti: `supported` cerca l'effetto per chiave (trovato ⇒ prova; assente ⇒ prova di
   * mancata esecuzione, perché il registro del simulatore è completo); `inconclusive` non sa dire; `unsupported`
   * non espone la verifica.
   */
  verification?: 'supported' | 'inconclusive' | 'unsupported';
  /**
   * Il servizio simulato deduplica da sé per chiave di idempotenza (come alcuni servizi reali): una seconda consegna
   * con la stessa chiave restituisce il primo risultato senza un secondo effetto. Predefinito: no, ogni consegna
   * produce un effetto, così le prove vedono ogni doppione.
   */
  nativeIdempotency?: boolean;
}

/** Fornitore simulato per le prove: registra ogni chiamata e ogni effetto. Nessuna rete. */
export class FakeProvider implements ToolProvider {
  readonly name: string;
  readonly operations: readonly string[];
  readonly verify?: (request: ProviderRequest) => Promise<VerificationResult>;
  /** Ogni chiamata ricevuta, anche quelle senza effetto. */
  readonly calls: ProviderRequest[] = [];
  /** Effetti prodotti nel «mondo esterno» simulato. */
  readonly effects: FakeEffect[] = [];
  readonly verifyCalls: ProviderRequest[] = [];
  private readonly queue: FakeBehaviour[] = [];
  private readonly hanging: Array<() => void> = [];
  private readonly nativeIdempotency: boolean;
  private sequence = 0;

  constructor(options: FakeProviderOptions) {
    this.name = options.name;
    this.operations = options.operations;
    this.nativeIdempotency = options.nativeIdempotency ?? false;
    const verification = options.verification ?? 'supported';
    if (verification !== 'unsupported') {
      this.verify = async (request): Promise<VerificationResult> => {
        this.verifyCalls.push(request);
        if (verification === 'inconclusive') return { status: 'inconclusive', evidence: { searched: 'nessun indice' } };
        const effect = this.effects.find((e) => e.idempotencyKey === request.idempotencyKey);
        return effect
          ? {
              status: 'found',
              remoteOperationId: effect.remoteOperationId,
              result: { remoteOperationId: effect.remoteOperationId },
              evidence: { searchedKey: request.idempotencyKey, remoteOperationId: effect.remoteOperationId },
            }
          : { status: 'absent', evidence: { searchedKey: request.idempotencyKey, complete: true } };
      };
    }
  }

  /** Accoda i comportamenti delle prossime chiamate; finita la coda, ogni chiamata riesce. */
  script(...behaviours: FakeBehaviour[]): this {
    this.queue.push(...behaviours);
    return this;
  }

  /** Sblocca le chiamate in `hang`: rispondono con successo (dopo, per il Gateway, potrebbe essere tardi). */
  release(): void {
    for (const resolve of this.hanging.splice(0)) resolve();
  }

  private produce(request: ProviderRequest): FakeEffect {
    const existing = this.nativeIdempotency
      ? this.effects.find((e) => request.idempotencyKey !== null && e.idempotencyKey === request.idempotencyKey)
      : undefined;
    if (existing) return existing;
    const effect: FakeEffect = {
      idempotencyKey: request.idempotencyKey,
      operationType: request.operationType,
      payload: request.payload,
      remoteOperationId: `${this.name}-${++this.sequence}`,
    };
    this.effects.push(effect);
    return effect;
  }

  async execute(request: ProviderRequest): Promise<ProviderSuccess> {
    this.calls.push(request);
    const behaviour = this.queue.shift() ?? { kind: 'succeed' };
    const isRead = request.idempotencyKey === null;
    const respond = (effect: FakeEffect | null, fields: { result?: JsonValue; costCents?: number } = {}): ProviderSuccess => ({
      remoteOperationId: effect?.remoteOperationId ?? null,
      result: fields.result ?? (effect ? { remoteOperationId: effect.remoteOperationId } : { items: [] }),
      costCents: fields.costCents ?? 0,
    });
    switch (behaviour.kind) {
      case 'succeed': {
        if (behaviour.delayMs) await new Promise((resolve) => setTimeout(resolve, behaviour.delayMs));
        return respond(isRead ? null : this.produce(request), behaviour);
      }
      case 'fail_certain':
        throw new ProviderError(behaviour.code ?? 'REJECTED', behaviour.message ?? 'Richiesta rifiutata dal servizio', true, {
          retryAfterSeconds: behaviour.retryAfterSeconds ?? null,
        });
      case 'throw_after_effect':
        if (!isRead) this.produce(request);
        throw new Error('Connessione interrotta dopo l\'invio');
      case 'throw_before_effect':
        throw new Error('Connessione interrotta');
      case 'hang': {
        const effect = behaviour.effect && !isRead ? this.produce(request) : null;
        await new Promise<void>((resolve) => this.hanging.push(resolve));
        return respond(effect);
      }
    }
  }
}
