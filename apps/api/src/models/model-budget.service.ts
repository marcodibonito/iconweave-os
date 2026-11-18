import { Inject, Injectable } from '@nestjs/common';
import {
  type ListResponse,
  type ModelBudgetResponse,
  type ModelBudgetSummary,
  type ModelBudgetUpdateRequest,
  type ModelBudgetVersionResponse,
  type ModelBudgetVersionsQuery,
  type ModelBudgetWindowResponse,
  PROPOSED_MODEL_BUDGET_VALUES,
} from '@iconweave/contracts';
import { budgetPercent, budgetRemaining, checkBudgetLimits, crossedThresholds, formatEurAmount } from '@iconweave/core';
import {
  budgetLimitsFromRow,
  insertModelBudgetVersion,
  latestModelBudget,
  listModelBudgetVersions,
  lockModelBudget,
  type ModelBudgetUsage,
  type ModelBudgetVersionRow,
  readModelBudgetUsage,
  schema,
  sql,
} from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError } from '../common/domain-error.js';
import { type Executor, iso } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const { auditEvents } = schema;

/** Riga della versione ⇒ risposta (importi come li salva il database: due decimali, cambio a sei). */
export function budgetVersionResponse(row: ModelBudgetVersionRow): ModelBudgetVersionResponse {
  return {
    id: row.id,
    version: row.version,
    monthlyLimitEur: row.monthlyLimitEur,
    dailyLimitEur: row.dailyLimitEur,
    perCallLimitEur: row.perCallLimitEur,
    usdEurRate: row.usdEurRate,
    alertThresholds: [...row.alertThresholds],
    reason: row.reason,
    createdBy: row.createdBy,
    createdAt: iso(row.createdAt),
  };
}

/** Finestra del mese o del giorno con il tetto: importi, resto, percentuale e soglie dalle regole pure di core. */
export function budgetWindowResponse(
  window: ModelBudgetUsage['month'],
  limit: bigint | null,
  alertThresholds: readonly number[],
): ModelBudgetWindowResponse {
  const crossed = limit === null ? [] : crossedThresholds(window.committed, limit, alertThresholds);
  return {
    label: window.label,
    start: window.start.toISOString(),
    end: window.end.toISOString(),
    spentEur: formatEurAmount(window.spent),
    reservedEur: formatEurAmount(window.reserved),
    committedEur: formatEurAmount(window.committed),
    limitEur: limit === null ? null : formatEurAmount(limit),
    remainingEur: limit === null ? null : formatEurAmount(budgetRemaining(limit, window.committed)),
    percent: limit === null ? null : budgetPercent(window.committed, limit),
    crossedThresholds: crossed,
    blocked: limit !== null && window.committed >= limit,
  };
}

/** Agenti attivi con un modello assegnato (ogni versione di un'assegnazione ha una voce principale). */
export async function agentsWithModel(db: Executor, organizationId: string): Promise<number> {
  const [row] = await db.execute<{ n: number }>(sql`
    select count(distinct m.agent_id)::int as n from model_assignments m
    join agents a on a.organization_id = m.organization_id and a.id = m.agent_id
    where m.organization_id = ${organizationId} and a.active`);
  return row?.n ?? 0;
}

/**
 * Tetto di spesa delle chiamate ai modelli (scheda D06): lettura dello stato con le somme del mese e del giorno di Roma,
 * nuova versione in sola aggiunta con il compare-and-set sulla versione e l'audit nella stessa transazione, storia
 * delle versioni. Lo decide solo il proprietario (regola 6): nessun agente scrive qui.
 */
@Injectable()
export class ModelBudgetService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Stato del tetto adesso: versione in vigore, mese, giorno, prenotazioni aperte. Una transazione di sola lettura. */
  async budget(owner: OwnerContext): Promise<ModelBudgetResponse> {
    const now = this.clock.now();
    const organizationId = owner.organizationId;
    return this.db.transaction(
      async (tx) => {
        const row = await latestModelBudget(tx, organizationId);
        const usage = await readModelBudgetUsage(tx, { organizationId, now });
        const withModel = await agentsWithModel(tx, organizationId);
        const limits = row ? budgetLimitsFromRow(row) : null;
        const thresholds = limits?.alertThresholds ?? [];
        return {
          current: row ? budgetVersionResponse(row) : null,
          version: row?.version ?? 0,
          proposed: PROPOSED_MODEL_BUDGET_VALUES,
          timeZone: 'Europe/Rome',
          now: now.toISOString(),
          month: budgetWindowResponse(usage.month, limits?.monthlyEur ?? null, thresholds),
          day: budgetWindowResponse(usage.day, limits?.dailyEur ?? null, thresholds),
          openReservations: {
            count: usage.openReservations.count,
            reservedEur: formatEurAmount(usage.openReservations.reserved),
            oldestStartedAt: usage.openReservations.oldestStartedAt,
          },
          agentsWithModel: withModel,
        };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  /** Riepilogo per Home e Impostazioni. */
  async summary(owner: OwnerContext): Promise<ModelBudgetSummary> {
    const state = await this.budget(owner);
    return {
      configured: state.current !== null,
      monthPercent: state.month.percent,
      dayPercent: state.day.percent,
      agentsWithModel: state.agentsWithModel,
    };
  }

  /**
   * Nuova versione: valori controllati con `checkBudgetLimits` (422 `MODEL_BUDGET_INVALID` col campo), versione letta
   * sotto il lock delle prenotazioni (le chiamate in corso di prenotazione vedono la vecchia o la nuova, mai un misto),
   * versione sbagliata ⇒ 409 `MODEL_BUDGET_VERSION_CONFLICT` su `expectedVersion`; audit `model_budget_changed` con il
   * motivo nella stessa transazione. Le chiamate già prenotate restano sulla loro versione.
   */
  async update(owner: OwnerContext, body: ModelBudgetUpdateRequest): Promise<ModelBudgetResponse> {
    const checked = checkBudgetLimits(body);
    if (!checked.ok) throw new DomainError('MODEL_BUDGET_INVALID', checked.message, checked.field);
    const organizationId = owner.organizationId;
    const now = this.clock.now();
    await this.db.transaction(async (tx) => {
      await lockModelBudget(tx, organizationId);
      const current = await latestModelBudget(tx, organizationId);
      const version = current?.version ?? 0;
      if (version !== body.expectedVersion) {
        throw new DomainError(
          'MODEL_BUDGET_VERSION_CONFLICT',
          `Il tetto di spesa è alla versione ${version}, non ${body.expectedVersion}: rileggilo prima di salvare.`,
          'expectedVersion',
          undefined,
          undefined,
          { currentVersion: version },
        );
      }
      const row = await insertModelBudgetVersion(tx, {
        organizationId,
        userId: owner.userId,
        version: version + 1,
        monthlyLimitEur: body.monthlyLimitEur,
        dailyLimitEur: body.dailyLimitEur,
        perCallLimitEur: body.perCallLimitEur,
        usdEurRate: body.usdEurRate,
        alertThresholds: body.alertThresholds,
        reason: body.reason,
        now,
      });
      await tx.insert(auditEvents).values({
        organizationId,
        kind: 'model_budget_changed',
        actorKind: 'owner',
        actorUserId: owner.userId,
        reason: body.reason,
        details: {
          budgetVersionId: row.id,
          version: row.version,
          before: current ? budgetVersionResponse(current) : null,
          after: {
            monthlyLimitEur: row.monthlyLimitEur,
            dailyLimitEur: row.dailyLimitEur,
            perCallLimitEur: row.perCallLimitEur,
            usdEurRate: row.usdEurRate,
            alertThresholds: [...row.alertThresholds],
          },
        },
      });
    });
    return this.budget(owner);
  }

  async versions(owner: OwnerContext, query: ModelBudgetVersionsQuery): Promise<ListResponse<ModelBudgetVersionResponse>> {
    const { rows, total } = await listModelBudgetVersions(this.db, {
      organizationId: owner.organizationId,
      limit: query.limit,
      offset: query.offset,
    });
    return { items: rows.map(budgetVersionResponse), total, limit: query.limit, offset: query.offset };
  }
}
