import { Inject, Injectable } from '@nestjs/common';
import {
  BENCHMARK_SUITE_VERSION,
  benchmarkCriteria,
  isBenchmarkCaseKey,
  type ListResponse,
  type ModelComparisonCasesResponse,
  type ModelComparisonCreateRequest,
  type ModelComparisonEntryBlocker,
  type ModelComparisonGlobalBlocker,
  type ModelComparisonListItem,
  type ModelComparisonListQuery,
  type ModelComparisonPreviewEntry,
  type ModelComparisonPreviewRequest,
  type ModelComparisonPreviewResponse,
  type ModelComparisonResponse,
  type ModelComparisonVoteRequest,
  type ModelComparisonWarning,
  type ModelPriceCurrencyValue,
} from '@iconweave/contracts';
import {
  BENCHMARK_EFFORT,
  blindAssignment,
  budgetRemaining,
  formatEurAmount,
  parseComparisonCap,
  parseEurAmount,
  PROPOSED_COMPARISON_CAP_EUR,
} from '@iconweave/core';
import {
  and,
  budgetLimitsFromRow,
  comparisonRevealWouldBeEarly,
  createModelComparison,
  eq,
  inArray,
  latestModelBudget,
  listModelComparisons,
  loadModelProviderStatus,
  type ModelCatalogEntryRow,
  ModelComparisonError,
  readModelBudgetUsage,
  readModelComparison,
  revealModelComparison,
  cancelModelComparison,
  schema,
  voteComparisonItem,
} from '@iconweave/database';
import { randomInt } from 'node:crypto';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { isoOrNull, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { QueueService } from '../imports/queue.service.js';
import { formatPrice, routeConnections } from '../models/model-view.js';
import {
  benchmarkSuiteHash,
  comparisonCases,
  entryBlockers,
  entryBriefOf,
  entryConnectionState,
  entryMaxCost,
  runRequests,
  toComparisonResponse,
  toListItem,
} from './comparison-view.js';

const { modelCatalogEntries: catalog, organizationControls } = schema;

const COMPARISON_NOT_FOUND = 'Confronto non trovato.';
const ITEM_NOT_FOUND = 'Risposta non trovata.';

/**
 * Confronto tra modelli (D03) visto dal proprietario. L'API non chiama mai un modello: crea il confronto e accoda il
 * lavoro nella stessa transazione; le chiamate le fa il worker, dalla porta d'ingresso dei modelli, una alla volta.
 */
@Injectable()
export class ModelComparisonsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(QueueService) private readonly queue: QueueService,
  ) {}

  private get db() {
    return this.database.db;
  }

  cases(): ModelComparisonCasesResponse {
    return comparisonCases();
  }

  /** Anteprima: costo massimo per voce e in tutto, blocchi per voce e generali. Nessuna scrittura. */
  async preview(owner: OwnerContext, body: ModelComparisonPreviewRequest): Promise<ModelComparisonPreviewResponse> {
    const { organizationId } = owner;
    const now = this.clock.now();
    const [rows, statusRows, budgetRow, usage, [control]] = await Promise.all([
      this.db
        .select()
        .from(catalog)
        .where(and(eq(catalog.organizationId, organizationId), inArray(catalog.id, [...body.entryIds]))),
      loadModelProviderStatus(this.db, organizationId),
      latestModelBudget(this.db, organizationId),
      readModelBudgetUsage(this.db, { organizationId, now }),
      this.db
        .select({ active: organizationControls.emergencyStopActive })
        .from(organizationControls)
        .where(eq(organizationControls.organizationId, organizationId))
        .limit(1),
    ]);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const missing = body.entryIds.findIndex((id) => !byId.has(id));
    if (missing >= 0) throw new DomainError('REFERENCE_INVALID', 'Voce del catalogo non trovata.', `entryIds.${missing}`);

    const limits = budgetRow ? budgetLimitsFromRow(budgetRow) : null;
    const routes = routeConnections(statusRows, isoOrNull);
    const runs = runRequests(body.caseKeys);
    // Senza tetto di spesa il cambio non c'è: il costo delle voci in dollari non si calcola (resta null).
    const usdEurRate = limits?.usdEurRate ?? null;
    let total: bigint | null = 0n;
    const entries: ModelComparisonPreviewEntry[] = body.entryIds.map((id) => {
      const row = byId.get(id) as ModelCatalogEntryRow;
      const brief = entryBriefOf(row);
      const connection = entryConnectionState({ route: row.route, endpoint: brief.endpoint }, routes.find((r) => r.route === row.route));
      const cost = usdEurRate === null && row.priceCurrency !== 'EUR' ? null : entryMaxCost(row, runs, usdEurRate ?? 1n);
      const blockers = entryBlockers({ row, connection, cost, perCallLimitEur: limits?.perCallEur ?? null });
      if (cost === null || cost.totalEur === null) total = null;
      else if (total !== null) total += cost.totalEur;
      return {
        entry: {
          ...brief,
          inputPricePerMTok: formatPrice(row.inputPricePerMtok),
          outputPricePerMTok: formatPrice(row.outputPricePerMtok),
          priceCurrency: row.priceCurrency as ModelPriceCurrencyValue,
          pricesAsOf: row.pricesAsOf,
          structuredOutput: (row.capabilities as { structured_output?: unknown } | null)?.structured_output === true,
        },
        connection,
        calls: runs.length,
        maxCostEur: cost?.totalEur != null ? formatEurAmount(cost.totalEur) : null,
        maxCallCostEur: cost?.maxCallEur != null ? formatEurAmount(cost.maxCallEur) : null,
        blockers,
      };
    });
    const emergencyStopActive = control?.active ?? false;
    const blockers: ModelComparisonGlobalBlocker[] = [];
    if (emergencyStopActive) blockers.push('EMERGENCY_STOP');
    if (!limits) blockers.push('BUDGET_NOT_SET');
    const warnings: ModelComparisonWarning[] = [];
    const maxTotal = total as bigint | null;
    if (limits && maxTotal !== null) {
      if (budgetRemaining(limits.monthlyEur, usage.month.committed) < maxTotal) warnings.push('MONTH_REMAINING_BELOW_MAX');
      if (budgetRemaining(limits.dailyEur, usage.day.committed) < maxTotal) warnings.push('DAY_REMAINING_BELOW_MAX');
    }
    return {
      caseKeys: [...body.caseKeys],
      entries,
      calls: runs.length * entries.length,
      maxCostEur: maxTotal === null ? null : formatEurAmount(maxTotal),
      proposedCapEur: PROPOSED_COMPARISON_CAP_EUR,
      budget: {
        configured: limits !== null,
        monthRemainingEur: limits ? formatEurAmount(budgetRemaining(limits.monthlyEur, usage.month.committed)) : null,
        dayRemainingEur: limits ? formatEurAmount(budgetRemaining(limits.dailyEur, usage.day.committed)) : null,
        perCallLimitEur: limits ? formatEurAmount(limits.perCallEur) : null,
        usdEurRate: budgetRow ? budgetRow.usdEurRate : null,
      },
      emergencyStopActive,
      blockers,
      warnings,
      canStart: blockers.length === 0 && entries.every((entry) => entry.blockers.length === 0) && maxTotal !== null,
    };
  }

  /**
   * Creazione: ricalcola l'anteprima (stesse regole), rifiuta se qualcosa blocca o se il costo massimo non è quello che
   * il proprietario ha visto, assegna le etichette cieche a caso e scrive confronto, voci, righe, audit e primo lavoro
   * nella stessa transazione.
   */
  async create(owner: OwnerContext, body: ModelComparisonCreateRequest): Promise<ModelComparisonResponse> {
    const preview = await this.preview(owner, { entryIds: body.entryIds, caseKeys: body.caseKeys });
    const entryBlockerList = preview.entries
      .filter((entry) => entry.blockers.length > 0)
      .map((entry) => ({ entryId: entry.entry.id, blockers: [...entry.blockers] as ModelComparisonEntryBlocker[] }));
    if (preview.blockers.length > 0 || entryBlockerList.length > 0 || preview.maxCostEur === null) {
      throw new DomainError(
        'MODEL_COMPARISON_BLOCKED',
        'Il confronto non può partire: guarda i blocchi indicati per ogni voce.',
        preview.blockers.length > 0 ? undefined : 'entryIds',
        undefined,
        undefined,
        { blockers: preview.blockers, entryBlockers: entryBlockerList },
      );
    }
    if (preview.maxCostEur !== body.expectedMaxCostEur) {
      throw new DomainError(
        'MODEL_COMPARISON_COST_CHANGED',
        `Il costo massimo è cambiato dall'anteprima (ora ${preview.maxCostEur} €): ricontrolla prima di partire.`,
        'expectedMaxCostEur',
        undefined,
        undefined,
        { maxCostEur: preview.maxCostEur },
      );
    }
    const cap = parseComparisonCap(body.capEur);
    if (cap === null) throw new DomainError('MODEL_COMPARISON_CAP_BELOW_MAX', 'Tetto non valido.', 'capEur');
    if (cap < parseEurAmount(preview.maxCostEur) && !body.acceptCapBelowMax) {
      throw new DomainError(
        'MODEL_COMPARISON_CAP_BELOW_MAX',
        `Il tetto è sotto il costo massimo (${preview.maxCostEur} €): alcune chiamate potrebbero restare «saltate». Conferma per partire comunque.`,
        'capEur',
      );
    }
    const labels = blindAssignment(
      preview.entries.map((entry) => entry.entry.id),
      (n) => randomInt(n),
    );
    const byId = new Map(preview.entries.map((entry) => [entry.entry.id, entry]));
    const versions = await this.db
      .select({ id: catalog.id, version: catalog.version })
      .from(catalog)
      .where(and(eq(catalog.organizationId, owner.organizationId), inArray(catalog.id, [...body.entryIds])));
    const versionOf = new Map(versions.map((row) => [row.id, row.version]));
    const send = await this.queue.readyModelComparisons();
    const capText = formatEurAmount(cap);
    const comparison = await createModelComparison(this.db, send, {
      organizationId: owner.organizationId,
      userId: owner.userId,
      caseKeys: body.caseKeys,
      capEur: capText.slice(0, -2),
      maxCostEur: preview.maxCostEur,
      suiteVersion: BENCHMARK_SUITE_VERSION,
      suiteHash: benchmarkSuiteHash(),
      effort: BENCHMARK_EFFORT,
      entries: labels.map(({ entryId, label }) => ({
        entryId,
        label,
        entryVersion: versionOf.get(entryId) ?? 1,
        maxCostEur: byId.get(entryId)?.maxCostEur ?? '0.0000',
      })),
      now: this.clock.now(),
    });
    return this.get(owner, comparison.id);
  }

  async list(owner: OwnerContext, query: ModelComparisonListQuery): Promise<ListResponse<ModelComparisonListItem>> {
    const { rows, total } = await listModelComparisons(this.db, {
      organizationId: owner.organizationId,
      limit: query.limit,
      offset: query.offset,
      ...(query.status ? { status: query.status } : {}),
    });
    return { items: rows.map(toListItem), total, limit: query.limit, offset: query.offset };
  }

  async get(owner: OwnerContext, id: string): Promise<ModelComparisonResponse> {
    if (!isUuid(id)) throw notFound(COMPARISON_NOT_FOUND);
    const detail = await readModelComparison(this.db, owner.organizationId, id);
    if (!detail) throw notFound(COMPARISON_NOT_FOUND);
    const revealEarly = detail.comparison.revealedAt === null ? await comparisonRevealWouldBeEarly(this.db, detail.comparison) : false;
    return toComparisonResponse(detail, { revealEarly });
  }

  async vote(owner: OwnerContext, id: string, itemId: string, body: ModelComparisonVoteRequest): Promise<ModelComparisonResponse> {
    if (!isUuid(id)) throw notFound(COMPARISON_NOT_FOUND);
    if (!isUuid(itemId)) throw notFound(ITEM_NOT_FOUND);
    const detail = await readModelComparison(this.db, owner.organizationId, id);
    if (!detail) throw notFound(COMPARISON_NOT_FOUND);
    const item = detail.items.find((row) => row.id === itemId);
    if (!item) throw notFound(ITEM_NOT_FOUND);
    // Tutti i criteri del caso, nessuno in più: il controllo che lo schema della richiesta non sa fare.
    const criteria = isBenchmarkCaseKey(item.caseKey) ? benchmarkCriteria(item.caseKey).map((c) => c.key) : [];
    const extra = Object.keys(body.scores).find((key) => !criteria.includes(key));
    if (extra !== undefined) throw new DomainError('MODEL_COMPARISON_VOTE_INVALID', 'Criterio che questo caso non ha.', `scores.${extra}`);
    const absent = criteria.find((key) => body.scores[key] === undefined);
    if (absent !== undefined) throw new DomainError('MODEL_COMPARISON_VOTE_INVALID', 'Dai un voto da 1 a 5 a ogni criterio.', `scores.${absent}`);
    try {
      const vote = await voteComparisonItem(this.db, {
        organizationId: owner.organizationId,
        comparisonId: id,
        itemId,
        userId: owner.userId,
        scores: body.scores,
        note: body.note ?? null,
        expectedVersion: body.expectedVersion,
        now: this.clock.now(),
      });
      if (!vote) throw notFound(ITEM_NOT_FOUND);
    } catch (error) {
      throw this.translate(error);
    }
    return this.get(owner, id);
  }

  async reveal(owner: OwnerContext, id: string, confirmEarly: boolean): Promise<ModelComparisonResponse> {
    if (!isUuid(id)) throw notFound(COMPARISON_NOT_FOUND);
    try {
      const row = await revealModelComparison(this.db, {
        organizationId: owner.organizationId,
        comparisonId: id,
        userId: owner.userId,
        confirmEarly,
        now: this.clock.now(),
      });
      if (!row) throw notFound(COMPARISON_NOT_FOUND);
    } catch (error) {
      throw this.translate(error);
    }
    return this.get(owner, id);
  }

  async cancel(owner: OwnerContext, id: string): Promise<ModelComparisonResponse> {
    if (!isUuid(id)) throw notFound(COMPARISON_NOT_FOUND);
    try {
      const result = await cancelModelComparison(this.db, {
        organizationId: owner.organizationId,
        comparisonId: id,
        userId: owner.userId,
        now: this.clock.now(),
      });
      if (!result) throw notFound(COMPARISON_NOT_FOUND);
    } catch (error) {
      throw this.translate(error);
    }
    return this.get(owner, id);
  }

  private translate(error: unknown): unknown {
    if (error instanceof ModelComparisonError) return new DomainError(error.code, error.message, error.field ?? undefined);
    return error;
  }
}
