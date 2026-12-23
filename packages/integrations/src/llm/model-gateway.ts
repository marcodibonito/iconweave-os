import {
  BENCHMARK_AGENT_KEY,
  BENCHMARK_DATA_CLASS,
  BENCHMARK_EFFORT,
  benchmarkTaskKey,
  type BudgetDenyCode,
  CACHE_PRICE_MULTIPLIERS,
  chargedCostEur,
  type ComparisonDenyCode,
  decideComparisonCall,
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
  loadComparisonCallFacts,
  loadModelCallFacts,
  type ModelCallTarget,
  type ModelCallUsageRecord,
  type ModelCatalogEntryFacts,
  recordDeniedModelCall,
  reserveModelCall,
  tryFinishModelCall,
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
//    negata per il tetto (generale o, dalla puntata 86, mensile dell'agente: `BUDGET_AGENT_MONTH_EXCEEDED`) ⇒ riga
//    `denied` con il codice `BUDGET_*`, nessuna chiamata, e si prova la riserva con le stesse regole; ammessa ⇒
//    chiama il fornitore SENZA transazioni aperte e chiude la riga con token, costo stimato dai prezzi della voce, costo
//    in euro a carico del tetto (`chargedCostEur`) e durata; passa alla riserva solo dopo un rifiuto del modello o un
//    errore transitorio (`OVERLOADED`, `RATE_LIMITED`, `TIMEOUT`, `NETWORK`);
// 4. restituisce un esito tipizzato con le righe del registro, il candidato usato e se era forzato.
// Ogni riga (anche `denied`) nasce con il rapporto a cui appartiene (`agentReportId`, migrazione 0067): se il worker
// cade a metà, la chiamata e il suo costo restano attribuiti, e la chiusura del rapporto la ritrova da sé.
// Il testo di richiesta e risposta è un dato (regola 11): la porta non lo interpreta e non lo salva.
// Chiamata che torna tardi (puntata 106): se nel frattempo il rapporto o la riga del confronto si sono chiusi (worker
// fermato, lease scaduto) la riga è già stata chiusa come interrotta (`INTERRUPTED`, tutta la prenotazione). La chiusura
// è un compare-and-set: la porta non la riscrive, non lancia, lo dice nel registro con il solo identificativo della
// chiamata e restituisce un esito incerto (`failed` `UNKNOWN`) senza provare la riserva: il lavoro è già chiuso.

/** Esiti dopo i quali si prova la riserva. */
export const FALLBACK_CODES: readonly LLMErrorCode[] = ['OVERLOADED', 'RATE_LIMITED', 'TIMEOUT', 'NETWORK'];

/** Codici di rifiuto della porta: quelli della decisione pura, il fornitore non configurato e il tetto di spesa. */
export type ModelGatewayDenyCode = ModelDenyCode | 'PROVIDER_NOT_CONFIGURED' | BudgetDenyCode | 'TASK_BUDGET_REACHED' | 'CHAIN_BUDGET_REACHED';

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
  /** Registro del worker: solo codici e identificativi, mai dati. Predefinito: `console.warn`. */
  logger?: { warn(message: string): void };
}

/** Codice della riga di registro di una chiamata tornata dopo la chiusura per interruzione. */
export const LATE_MODEL_CALL_LOG_CODE = 'MODEL_CALL_ALREADY_CLOSED';

export interface ModelRunInput<T> {
  organizationId: string;
  agentKey: string;
  taskKey: string;
  /**
   * Rapporto degli agenti a cui appartengono le chiamate (migrazione 0067), obbligatorio da indicare: ogni riga del
   * registro scritta da questa esecuzione lo porta dalla nascita, nella stessa transazione breve della riga, così il
   * costo resta attribuito anche se il worker cade a metà. Il database vuole il rapporto `running`, dello stesso agente e
   * dello stesso compito. `null` solo fuori dai rapporti (oggi nessuna strada del worker: le prove della porta stessa);
   * una chiamata così resta «senza padrone» e la conta l'evidenza `COSTS_ATTRIBUTED` dei gate.
   */
  agentReportId: string | null;
  request: ModelRequest<T>;
}

/** Un tentativo, nell'ordine in cui è avvenuto. */
export interface ModelAttempt {
  callId: string;
  candidate: ModelCandidate;
  outcome: 'completed' | 'refused' | 'failed' | 'not_configured' | 'budget_denied';
  /** Codice dell'errore (`failed`), `PROVIDER_NOT_CONFIGURED` o il codice del tetto (`budget_denied`). */
  code: LLMErrorCode | 'PROVIDER_NOT_CONFIGURED' | BudgetDenyCode | 'TASK_BUDGET_REACHED' | 'CHAIN_BUDGET_REACHED' | null;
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

/** Chiamata di una riga del confronto tra modelli (migrazione 0026). */
export interface ComparisonCallInput<T> {
  organizationId: string;
  comparisonId: string;
  /** Riga del confronto già presa in carico (`running`). */
  itemId: string;
  /** Voce del catalogo scelta dal proprietario: l'unica chiamata, nessuna riserva. */
  entryId: string;
  caseKey: string;
  /** Tetto del confronto in decimillesimi di euro. */
  capEur: bigint;
  request: ModelRequest<T>;
}

export type ComparisonCallResult<T> =
  | { status: 'denied'; code: ComparisonDenyCode | 'PROVIDER_NOT_CONFIGURED' | BudgetDenyCode; callId: string }
  /** Non ci sta nel tetto del confronto: nessuna riga nel registro, nessuna rete. */
  | { status: 'skipped'; code: 'COMPARISON_CAP_REACHED'; reservedEur: string }
  | {
      status: 'completed';
      callId: string;
      text: string;
      parsed: T | null;
      usage: LLMUsage;
      estimatedCost: string;
      currency: 'USD' | 'EUR';
      reservedEur: string;
      costEur: string;
    }
  | { status: 'refused'; callId: string; category: string | null; reservedEur: string; costEur: string }
  | { status: 'failed'; callId: string; code: LLMErrorCode; reservedEur: string; costEur: string };

export class ModelGateway {
  private readonly db: Database;
  private readonly clock: { now(): Date };
  private readonly providers = new Map<string, LLMProvider>();
  private readonly logger: { warn(message: string): void };

  constructor(options: ModelGatewayOptions) {
    this.db = options.db;
    this.clock = options.clock ?? { now: () => new Date() };
    this.logger = options.logger ?? { warn: (message) => console.warn(message) };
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
    const agentReportId = input.agentReportId;
    if (agentReportId !== null && !isUuid(agentReportId)) throw new GovernanceError('CONFIG_INVALID', 'Rapporto non valido.');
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
        agentReportId,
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
        agentReportId,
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
      // Senza `comparison` la prenotazione non salta mai per il tetto di un confronto.
      if (reservation.status === 'skipped') throw new GovernanceError('CONFIG_INVALID', 'Prenotazione di un confronto fuori dal confronto.');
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
      if ((await tryFinishModelCall(this.db, { organizationId, callId, startedAt, finishedAt, outcome, costEur })) === 'already_closed') {
        // Chiusa come interrotta mentre la chiamata era in volo: esito incerto, la riga resta com'è, nessuna riserva.
        this.logLate(callId);
        attempts.push({ callId, candidate, outcome: 'failed', code: 'UNKNOWN', reservedEur, costEur: reservedEur });
        return { status: 'failed', code: 'UNKNOWN', candidate, forced, callIds, attempts };
      }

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

  /**
   * Una chiamata del confronto tra modelli (scheda D03): la voce scelta dal proprietario, e solo quella. Stesse regole
   * di `run` dove valgono: fatti letti in una transazione breve, decisione pura (`decideComparisonCall`: arresto di
   * emergenza, voce attiva, regione calcolata, risposta strutturata, classe dei dati `public`), riga `denied` se negata
   * o se la strada non è configurata, prenotazione sul tetto di spesa generale sotto il lock dell'azienda e, nella
   * stessa transazione, il controllo del tetto del confronto (`skipped COMPARISON_CAP_REACHED`, nessuna riga), chiamata
   * senza transazioni aperte, chiusura della riga con token e costi. Differenze volute: nessun agente né assegnazione
   * (chiave `benchmark`, compito `benchmark.<caso>`, riga collegata a quella del confronto), nessuna forzatura, nessuna
   * riserva, nessun secondo tentativo, lo stesso ragionamento per tutte le voci (`BENCHMARK_EFFORT`).
   */
  async runComparisonCall<T>(input: ComparisonCallInput<T>): Promise<ComparisonCallResult<T>> {
    const { organizationId } = input;
    if (!isUuid(organizationId) || !isUuid(input.itemId) || !isUuid(input.entryId) || !isUuid(input.comparisonId)) {
      throw new GovernanceError('ORGANIZATION_INVALID', 'Confronto non valido.');
    }
    const agentKey = BENCHMARK_AGENT_KEY;
    const taskKey = benchmarkTaskKey(input.caseKey);
    const facts = await loadComparisonCallFacts(this.db, { organizationId, entryId: input.entryId });
    const decision = decideComparisonCall({ emergencyStopActive: facts.emergencyStopActive, entry: facts.entry });
    if (!decision.allowed || !facts.entry) {
      const code = decision.allowed ? 'MODEL_INACTIVE' : decision.code;
      const callId = await recordDeniedModelCall(this.db, {
        organizationId,
        agentKey,
        taskKey,
        denyCode: code,
        dataClass: BENCHMARK_DATA_CLASS,
        comparisonItemId: input.itemId,
        now: this.clock.now(),
      });
      return { status: 'denied', code, callId };
    }
    const entry = facts.entry;
    const { candidate } = decision;
    const target: ModelCallTarget = {
      agentId: null,
      assignmentId: null,
      dataClass: BENCHMARK_DATA_CLASS,
      entryId: candidate.entryId,
      route: candidate.route,
      modelId: candidate.modelId,
      region: candidate.region,
      overrideId: null,
      attempt: 1,
      comparisonItemId: input.itemId,
    };
    const provider = this.providers.get(candidate.route);
    if (!provider || !this.serves(provider, candidate)) {
      const callId = await recordDeniedModelCall(this.db, {
        organizationId,
        agentKey,
        taskKey,
        denyCode: 'PROVIDER_NOT_CONFIGURED',
        target,
        now: this.clock.now(),
      });
      return { status: 'denied', code: 'PROVIDER_NOT_CONFIGURED', callId };
    }
    const inputBytes = modelRequestInputBytes(input.request);
    const startedAt = this.clock.now();
    const reservation = await reserveModelCall(this.db, {
      organizationId,
      agentKey,
      taskKey,
      target,
      now: startedAt,
      cost: (usdEurRate) => maxCallCostEur(entry, { inputBytes, messageCount: input.request.messages.length, maxOutputTokens: input.request.maxTokens }, usdEurRate),
      comparison: { comparisonId: input.comparisonId, capEur: input.capEur },
    });
    if (reservation.status === 'skipped') {
      return { status: 'skipped', code: reservation.code, reservedEur: formatEurAmount(reservation.reservationEur) };
    }
    if (reservation.status === 'denied') {
      const { code, callId } = reservation;
      if (code === 'TASK_BUDGET_REACHED' || code === 'CHAIN_BUDGET_REACHED') {
        throw new GovernanceError('CONFIG_INVALID', 'Tetto di un compito o di una catena in un confronto tra modelli.');
      }
      return { status: 'denied', code, callId };
    }
    const callId = reservation.callId;
    const reservedEur = formatEurAmount(reservation.reservationEur);
    const result = await this.call(provider, {
      ...input.request,
      modelId: candidate.modelId,
      routeConfig: candidate.routeConfig,
      effort: BENCHMARK_EFFORT,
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
    const costEur = formatEurAmount(
      chargedCostEur({
        status: outcome.status,
        errorCode: outcome.status === 'failed' ? outcome.errorCode : null,
        usageCost: usageRecord ? usageCostEur(usageRecord, entry, reservation.limits.usdEurRate) : null,
        reservationEur: reservation.reservationEur,
      }),
    );
    if ((await tryFinishModelCall(this.db, { organizationId, callId, startedAt, finishedAt, outcome, costEur })) === 'already_closed') {
      this.logLate(callId);
      return { status: 'failed', callId, code: 'UNKNOWN', reservedEur, costEur: reservedEur };
    }
    if (result.status === 'completed' && usageRecord) {
      return {
        status: 'completed',
        callId,
        text: result.text,
        parsed: result.parsed,
        usage: result.usage,
        estimatedCost: usageRecord.estimatedCost,
        currency: usageRecord.currency,
        reservedEur,
        costEur,
      };
    }
    if (result.status === 'refused') return { status: 'refused', callId, category: result.category, reservedEur, costEur };
    return { status: 'failed', callId, code: result.status === 'failed' ? result.code : 'UNKNOWN', reservedEur, costEur };
  }

  /** Chiamata tornata dopo la chiusura per interruzione: una riga senza dati, il solo identificativo. */
  private logLate(callId: string): void {
    try {
      this.logger.warn(`Modelli: chiamata ${callId} tornata dopo la chiusura come interrotta (${LATE_MODEL_CALL_LOG_CODE}), esito non registrato`);
    } catch {
      // Il registro non deve mai far fallire la porta.
    }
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
