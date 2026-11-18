import {
  type BudgetDenyCode,
  CACHE_PRICE_MULTIPLIERS,
  chargedCostEur,
  decideModelCall,
  estimateModelCost,
  findModelTask,
  formatEurAmount,
  isModelRoute,
  maxCallCostEur,
  type ModelCandidate,
  type ModelDenyCode,
  type ModelEffort,
  usageCostEur,
} from '@iconweave/core';
import {
  type Database,
  finishModelCall,
  loadModelCallFacts,
  type ModelCallTarget,
  type ModelCallUsageRecord,
  type ModelCatalogEntryFacts,
  recordDeniedModelCall,
  reserveModelCall,
} from '@iconweave/database';
import { z } from 'zod';
import { GovernanceError } from '../errors.js';
import { isUuid } from '../store.js';
import type { LLMErrorCode, LLMProvider, LLMProviderRequest, LLMResult, LLMUsage, ModelRequest } from './provider.js';

// Porta d'ingresso delle chiamate ai modelli (scheda D03). Ogni chiamata di un agente passa di qui:
// 1. legge in una transazione breve di sola lettura arresto di emergenza, agente, assegnazione corrente, voci del
//    catalogo e forzature valide;
// 2. decide con la funzione pura `decideModelCall` (nessun LLM decide, regola 1); se negata scrive una riga `denied`
//    nel registro e restituisce il codice;
// 3. prova i candidati in ordine (principale, poi riserva): senza fornitore configurato per la strada (o per il suo
//    endpoint, per esempio quello europeo di OpenAI senza la chiave del progetto europeo) scrive una riga
//    `denied` (`PROVIDER_NOT_CONFIGURED`) e passa al successivo; altrimenti prenota il costo massimo possibile sul
//    tetto di spesa (scheda D06) nella stessa transazione breve che scrive la riga `started`, sotto il lock consultivo
//    dell'azienda, rileggendo l'ultima versione del tetto e le somme del mese e del giorno (`reserveModelCall`):
//    negata per il tetto ⇒ riga `denied` con il codice `BUDGET_*`, nessuna chiamata, e si prova la riserva; ammessa ⇒
//    chiama il fornitore SENZA transazioni aperte e chiude la riga con token, costo stimato dai prezzi della voce, costo
//    in euro a carico del tetto (`chargedCostEur`) e durata; passa alla riserva solo dopo un rifiuto del modello o un
//    errore transitorio (`OVERLOADED`, `RATE_LIMITED`, `TIMEOUT`, `NETWORK`);
// 4. restituisce un esito tipizzato con le righe del registro, il candidato usato e se era forzato.
// Il testo di richiesta e risposta è un dato (regola 11): la porta non lo interpreta e non lo salva.

/** Esiti dopo i quali si prova la riserva. */
export const FALLBACK_CODES: readonly LLMErrorCode[] = ['OVERLOADED', 'RATE_LIMITED', 'TIMEOUT', 'NETWORK'];

/** Codici di rifiuto della porta: quelli della decisione pura, il fornitore non configurato e il tetto di spesa. */
export type ModelGatewayDenyCode = ModelDenyCode | 'PROVIDER_NOT_CONFIGURED' | BudgetDenyCode;

/** Byte dello schema della risposta quando non si sa trasformarlo in JSON: un tetto largo, prudente. */
export const UNKNOWN_SCHEMA_BYTES = 65_536;

const utf8 = new TextEncoder();

/**
 * Byte UTF-8 del testo che parte verso il modello: istruzioni, messaggi e schema della risposta in JSON (gli adattatori
 * lo mandano al fornitore). Base della stima per eccesso dei token d'ingresso (`maxInputTokens` di @iconweave/core).
 */
export function modelRequestInputBytes(request: Pick<ModelRequest<unknown>, 'system' | 'messages' | 'outputSchema'>): number {
  let bytes = utf8.encode(request.system).length;
  for (const message of request.messages) bytes += utf8.encode(message.text).length;
  if (request.outputSchema) {
    try {
      bytes += utf8.encode(JSON.stringify(z.toJSONSchema(request.outputSchema, { unrepresentable: 'any' }))).length;
    } catch {
      bytes += UNKNOWN_SCHEMA_BYTES;
    }
  }
  return bytes;
}

export interface ModelGatewayOptions {
  db: Database;
  providers: readonly LLMProvider[];
  clock?: { now(): Date };
}

export interface ModelRunInput<T> {
  organizationId: string;
  agentKey: string;
  taskKey: string;
  request: ModelRequest<T>;
}

/** Un tentativo, nell'ordine in cui è avvenuto. */
export interface ModelAttempt {
  callId: string;
  candidate: ModelCandidate;
  outcome: 'completed' | 'refused' | 'failed' | 'not_configured' | 'budget_denied';
  /** Codice dell'errore (`failed`), `PROVIDER_NOT_CONFIGURED` o il codice del tetto (`budget_denied`). */
  code: LLMErrorCode | 'PROVIDER_NOT_CONFIGURED' | BudgetDenyCode | null;
  /** Prenotazione sul tetto in euro (quattro decimali), se la chiamata è partita. */
  reservedEur: string | null;
  /** Costo a carico del tetto in euro (quattro decimali), a chiamata chiusa. */
  costEur: string | null;
}

interface RunCommon {
  /** Righe del registro scritte da questa esecuzione, in ordine. */
  callIds: string[];
  attempts: ModelAttempt[];
}

export type ModelRunResult<T> =
  | (RunCommon & { status: 'denied'; code: ModelGatewayDenyCode })
  | (RunCommon & {
      status: 'completed';
      text: string;
      parsed: T | null;
      usage: LLMUsage;
      stopReason: string;
      /** Identificativo restituito dal fornitore. */
      modelId: string;
      candidate: ModelCandidate;
      effort: ModelEffort;
      /** La chiamata riuscita era ammessa solo da una forzatura del proprietario. */
      forced: boolean;
      estimatedCost: string;
      currency: 'USD' | 'EUR';
      /** Costo a carico del tetto, in euro (quattro decimali). */
      costEur: string;
    })
  | (RunCommon & { status: 'refused'; category: string | null; candidate: ModelCandidate; forced: boolean })
  | (RunCommon & {
      status: 'failed';
      code: LLMErrorCode;
      retryAfterMs?: number;
      candidate: ModelCandidate;
      forced: boolean;
    });

export class ModelGateway {
  private readonly db: Database;
  private readonly clock: { now(): Date };
  private readonly providers = new Map<string, LLMProvider>();

  constructor(options: ModelGatewayOptions) {
    this.db = options.db;
    this.clock = options.clock ?? { now: () => new Date() };
    for (const provider of options.providers) {
      if (this.providers.has(provider.route)) {
        throw new GovernanceError('PROVIDER_INVALID', `Due fornitori per la stessa strada: ${provider.route}.`);
      }
      this.providers.set(provider.route, provider);
    }
  }

  /** Strade con un fornitore registrato, in ordine. */
  get routes(): string[] {
    return [...this.providers.keys()].sort();
  }

  async run<T>(input: ModelRunInput<T>): Promise<ModelRunResult<T>> {
    const { organizationId, agentKey, taskKey } = input;
    if (!isUuid(organizationId)) throw new GovernanceError('ORGANIZATION_INVALID', 'Azienda non valida.');
    const facts = await loadModelCallFacts(this.db, { organizationId, agentKey, now: this.clock.now() });
    const decision = decideModelCall({
      emergencyStopActive: facts.emergencyStopActive,
      agentKey,
      agent: facts.agent,
      taskKey,
      assignment: facts.assignment,
      entries: facts.entries,
      overrides: facts.overrides,
      now: this.clock.now(),
    });
    const callIds: string[] = [];
    const attempts: ModelAttempt[] = [];

    if (!decision.allowed) {
      const id = await recordDeniedModelCall(this.db, {
        organizationId,
        agentKey,
        taskKey,
        denyCode: decision.code,
        agentId: facts.agent?.id ?? null,
        dataClass: decision.task?.dataClass ?? findModelTask(taskKey)?.dataClass ?? null,
        now: this.clock.now(),
      });
      return { status: 'denied', code: decision.code, callIds: [id], attempts };
    }

    const agentId = facts.agent?.id;
    if (!agentId) throw new GovernanceError('CONFIG_INVALID', 'Agente ammesso senza identificativo.');
    // Byte del testo che partirebbe: la base della stima per eccesso del costo massimo di ogni tentativo.
    const inputBytes = modelRequestInputBytes(input.request);
    let last: ModelRunResult<T> | null = null;
    for (const candidate of decision.candidates) {
      if (input.request.signal?.aborted) break;
      const entry = facts.entries.find((e) => e.id === candidate.entryId);
      if (!entry) throw new GovernanceError('CONFIG_INVALID', 'Candidato senza voce del catalogo.');
      const target: ModelCallTarget = {
        agentId,
        dataClass: decision.task.dataClass,
        assignmentId: decision.assignmentId,
        entryId: candidate.entryId,
        route: candidate.route,
        modelId: candidate.modelId,
        region: candidate.region,
        overrideId: candidate.forcedBy,
        attempt: candidate.attempt,
      };
      const forced = candidate.forcedBy !== null;
      const provider = this.providers.get(candidate.route);
      // Strada senza fornitore, o fornitore senza le credenziali di quell'endpoint (mai la chiave di un altro).
      if (!provider || !this.serves(provider, candidate)) {
        const id = await recordDeniedModelCall(this.db, {
          organizationId,
          agentKey,
          taskKey,
          denyCode: 'PROVIDER_NOT_CONFIGURED',
          target,
          now: this.clock.now(),
        });
        callIds.push(id);
        attempts.push({ callId: id, candidate, outcome: 'not_configured', code: 'PROVIDER_NOT_CONFIGURED', reservedEur: null, costEur: null });
        continue;
      }

      const startedAt = this.clock.now();
      // Prenotazione e riga `started` nella stessa transazione breve, confermata prima della chiamata: nessuna
      // transazione resta aperta durante la rete.
      const reservation = await reserveModelCall(this.db, {
        organizationId,
        agentKey,
        taskKey,
        target,
        now: startedAt,
        cost: (usdEurRate) => maxCallCostEur(entry, { inputBytes, messageCount: input.request.messages.length, maxOutputTokens: input.request.maxTokens }, usdEurRate),
      });
      callIds.push(reservation.callId);
      if (reservation.status === 'denied') {
        attempts.push({ callId: reservation.callId, candidate, outcome: 'budget_denied', code: reservation.code, reservedEur: null, costEur: null });
        continue;
      }
      const callId = reservation.callId;
      const reservedEur = formatEurAmount(reservation.reservationEur);
      const result = await this.call(provider, {
        ...input.request,
        modelId: candidate.modelId,
        routeConfig: candidate.routeConfig,
        effort: decision.effort,
      });
      const finishedAt = this.clock.now();
      const usage = result.status === 'completed' ? result.usage : (result.usage ?? null);
      const usageRecord = usage ? this.usageRecord(usage, entry) : null;
      const outcome =
        result.status === 'completed' && usageRecord
          ? ({ status: 'completed', usage: usageRecord } as const)
          : result.status === 'refused'
            ? ({ status: 'refused', refusalCategory: refusalCategoryOf(result.category), usage: usageRecord } as const)
            : ({ status: 'failed', errorCode: result.status === 'failed' ? result.code : 'UNKNOWN', usage: usageRecord } as const);
      // Costo a carico del tetto: dai token se noti (con il cambio della versione usata per la prenotazione), l'intera
      // prenotazione dopo un errore incerto, zero dopo un rifiuto certo prima del lavoro.
      const costEur = formatEurAmount(
        chargedCostEur({
          status: outcome.status,
          errorCode: outcome.status === 'failed' ? outcome.errorCode : null,
          usageCost: usageRecord ? usageCostEur(usageRecord, entry, reservation.limits.usdEurRate) : null,
          reservationEur: reservation.reservationEur,
        }),
      );
      await finishModelCall(this.db, { organizationId, callId, startedAt, finishedAt, outcome, costEur });

      if (result.status === 'completed' && usageRecord) {
        attempts.push({ callId, candidate, outcome: 'completed', code: null, reservedEur, costEur });
        return {
          status: 'completed',
          text: result.text,
          parsed: result.parsed,
          usage: result.usage,
          stopReason: result.stopReason,
          modelId: result.modelId,
          candidate,
          effort: decision.effort,
          forced,
          estimatedCost: usageRecord.estimatedCost,
          currency: usageRecord.currency,
          costEur,
          callIds,
          attempts,
        };
      }
      if (result.status === 'refused') {
        attempts.push({ callId, candidate, outcome: 'refused', code: null, reservedEur, costEur });
        last = { status: 'refused', category: result.category, candidate, forced, callIds, attempts };
        continue;
      }
      const code: LLMErrorCode = result.status === 'failed' ? result.code : 'UNKNOWN';
      attempts.push({ callId, candidate, outcome: 'failed', code, reservedEur, costEur });
      last = {
        status: 'failed',
        code,
        ...(result.status === 'failed' && result.retryAfterMs !== undefined ? { retryAfterMs: result.retryAfterMs } : {}),
        candidate,
        forced,
        callIds,
        attempts,
      };
      if (!FALLBACK_CODES.includes(code)) break;
    }

    if (last) return last;
    // Nessun candidato è partito: fornitore non configurato o tetto di spesa (il codice del primo tentativo), oppure la
    // richiesta è stata annullata prima di partire.
    const first = attempts[0];
    const code: ModelGatewayDenyCode =
      first && (first.outcome === 'budget_denied' || first.outcome === 'not_configured') && first.code !== null
        ? (first.code as ModelGatewayDenyCode)
        : 'PROVIDER_NOT_CONFIGURED';
    return { status: 'denied', code, callIds, attempts };
  }

  /** Il fornitore sa servire la configurazione del candidato? Un fornitore che lancia non la serve. */
  private serves(provider: LLMProvider, candidate: ModelCandidate): boolean {
    if (!provider.supportsRouteConfig) return true;
    try {
      return provider.supportsRouteConfig(candidate.routeConfig) === true;
    } catch {
      return false;
    }
  }

  /** Il fornitore non deve lanciare; se lo fa, l'esito è `UNKNOWN` (mai un'eccezione non tradotta verso chi chiama). */
  private async call<T>(provider: LLMProvider, request: LLMProviderRequest<T>): Promise<LLMResult<T>> {
    try {
      return await provider.complete(request);
    } catch {
      return { status: 'failed', code: 'UNKNOWN' };
    }
  }

  /** Token e costo stimato esatto dai prezzi dichiarati della voce. Token non validi ⇒ zero (il fornitore non li ha dati). */
  private usageRecord(usage: LLMUsage, entry: ModelCatalogEntryFacts): ModelCallUsageRecord {
    const safe = (n: number) => (Number.isSafeInteger(n) && n >= 0 && n <= 2_147_483_647 ? n : 0);
    const tokens = {
      inputTokens: safe(usage.input),
      outputTokens: safe(usage.output),
      cacheReadTokens: safe(usage.cacheRead),
      cacheWriteTokens: safe(usage.cacheWrite),
    };
    // Moltiplicatori della strada della voce. Una strada sconosciuta non arriva qui (la decisione pura la scarta): in
    // quel caso, prudenza, lettura e scrittura a prezzo pieno o più (1× e 1,25×).
    const multipliers = isModelRoute(entry.route)
      ? CACHE_PRICE_MULTIPLIERS[entry.route]
      : { read: [1n, 1n] as const, write: [5n, 4n] as const };
    return {
      ...tokens,
      estimatedCost: estimateModelCost(tokens, {
        inputPerMTok: entry.inputPricePerMTok,
        outputPerMTok: entry.outputPricePerMTok,
        cache: multipliers,
      }),
      currency: entry.priceCurrency,
    };
  }
}

/** Categoria del rifiuto salvabile (`^[a-z][a-z0-9_]{0,59}$`), altrimenti nessuna. */
function refusalCategoryOf(category: string | null): string | null {
  return category !== null && /^[a-z][a-z0-9_]{0,59}$/.test(category) ? category : null;
}
