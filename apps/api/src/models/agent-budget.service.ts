import { Inject, Injectable } from '@nestjs/common';
import {
  AGENT_BUDGET_AGENT_KEY_VALUES,
  agentBudgetAboveGeneral,
  type AgentBudgetAgentKeyValue,
  type AgentBudgetRowResponse,
  type AgentBudgetsResponse,
  type AgentBudgetUpdateRequest,
  type AgentBudgetVersionResponse,
  type AgentBudgetVersionsQuery,
  isAgentBudgetAgentKeyValue,
  type ListResponse,
} from '@iconweave/contracts';
import { agentBudgetStatus, budgetRemaining, checkAgentBudgetLimit, formatEurAmount, formatEurCents } from '@iconweave/core';
import {
  type AgentBudgetVersionRow,
  agentBudgetLimitOf,
  insertAgentBudgetVersion,
  latestAgentBudget,
  latestAgentBudgets,
  latestModelBudget,
  listAgentBudgetVersions,
  lockAgentBudget,
  readAgentBudgetUsage,
  schema,
} from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { iso } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const { auditEvents } = schema;

export function agentBudgetVersionResponse(row: AgentBudgetVersionRow): AgentBudgetVersionResponse {
  return {
    id: row.id,
    agentKey: row.agentKey as AgentBudgetAgentKeyValue,
    version: row.version,
    monthlyLimitEur: row.monthlyLimitEur,
    reason: row.reason,
    createdBy: row.createdBy,
    createdAt: iso(row.createdAt),
  };
}

/** Chiave dell'agente dall'indirizzo: fuori dall'elenco chiuso ⇒ 404 (come un record che non c'è). */
function agentKeyOf(value: string): AgentBudgetAgentKeyValue {
  if (!isAgentBudgetAgentKeyValue(value)) throw notFound('Agente senza tetto di spesa: le chiavi ammesse sono ceo, cfo, cmo, cto e rnd.');
  return value;
}

/**
 * Tetto di spesa mensile per agente (migrazione 0071, puntata 86): lettura per i cinque agenti con speso, prenotato e
 * residuo del mese di Roma; nuova versione in sola aggiunta con il compare-and-set sulla versione e l'audit nella stessa
 * transazione; storia delle versioni. Lo decide solo il proprietario (regola 6); il tetto dell'agente non allarga mai
 * quello generale.
 */
@Injectable()
export class AgentBudgetService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Stato dei cinque agenti adesso: una transazione di sola lettura. */
  async agents(owner: OwnerContext): Promise<AgentBudgetsResponse> {
    const now = this.clock.now();
    const organizationId = owner.organizationId;
    return this.db.transaction(
      async (tx) => {
        const [general, versions, usage] = await Promise.all([
          latestModelBudget(tx, organizationId),
          latestAgentBudgets(tx, organizationId),
          readAgentBudgetUsage(tx, { organizationId, now }),
        ]);
        const generalLimit = general?.monthlyLimitEur ?? null;
        const agents: AgentBudgetRowResponse[] = AGENT_BUDGET_AGENT_KEY_VALUES.map((agentKey) => {
          const row = versions.get(agentKey);
          const limit = agentBudgetLimitOf(row);
          const month = usage.byAgent.get(agentKey) ?? { spent: 0n, reserved: 0n, committed: 0n };
          const status = agentBudgetStatus({ limitEur: limit, committedEur: month.committed });
          const limitText = row?.monthlyLimitEur ?? null;
          return {
            agentKey,
            current: row ? agentBudgetVersionResponse(row) : null,
            version: row?.version ?? 0,
            limitEur: limitText,
            spentEur: formatEurAmount(month.spent),
            reservedEur: formatEurAmount(month.reserved),
            committedEur: formatEurAmount(month.committed),
            remainingEur: limit === null ? null : formatEurAmount(budgetRemaining(limit, month.committed)),
            percent: status.percent,
            crossedThresholds: status.crossed,
            blocked: status.blocked,
            aboveGeneral: agentBudgetAboveGeneral(limitText, generalLimit),
          };
        });
        return {
          timeZone: 'Europe/Rome',
          now: now.toISOString(),
          month: usage.month.label,
          generalMonthlyLimitEur: generalLimit,
          agents,
        };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  /**
   * Nuova versione del tetto di un agente: valore controllato con `checkAgentBudgetLimit` (422 `AGENT_BUDGET_INVALID`
   * su `monthlyLimitEur`), versione letta sotto il lock dell'agente, versione sbagliata ⇒ 409
   * `AGENT_BUDGET_VERSION_CONFLICT` su `expectedVersion`; audit `agent_budget_changed` con il motivo nella stessa
   * transazione. Le chiamate già prenotate restano prenotate.
   */
  async update(owner: OwnerContext, agentKeyParam: string, body: AgentBudgetUpdateRequest): Promise<AgentBudgetsResponse> {
    const agentKey = agentKeyOf(agentKeyParam);
    const checked = checkAgentBudgetLimit(body.monthlyLimitEur);
    if (!checked.ok) throw new DomainError('AGENT_BUDGET_INVALID', checked.message, 'monthlyLimitEur');
    const organizationId = owner.organizationId;
    const now = this.clock.now();
    await this.db.transaction(async (tx) => {
      await lockAgentBudget(tx, organizationId, agentKey);
      const current = await latestAgentBudget(tx, organizationId, agentKey);
      const version = current?.version ?? 0;
      if (version !== body.expectedVersion) {
        throw new DomainError(
          'AGENT_BUDGET_VERSION_CONFLICT',
          `Il tetto di questo agente è alla versione ${version}, non ${body.expectedVersion}: rileggilo prima di salvare.`,
          'expectedVersion',
          undefined,
          undefined,
          { currentVersion: version },
        );
      }
      const row = await insertAgentBudgetVersion(tx, {
        organizationId,
        agentKey,
        userId: owner.userId,
        version: version + 1,
        monthlyLimitEur: checked.limitEur === null ? null : formatEurCents(checked.limitEur),
        reason: body.reason,
        now,
      });
      await tx.insert(auditEvents).values({
        organizationId,
        kind: 'agent_budget_changed',
        actorKind: 'owner',
        actorUserId: owner.userId,
        reason: body.reason,
        details: {
          agentKey,
          agentBudgetVersionId: row.id,
          version: row.version,
          before: current ? { monthlyLimitEur: current.monthlyLimitEur } : null,
          after: { monthlyLimitEur: row.monthlyLimitEur },
        },
      });
    });
    return this.agents(owner);
  }

  async versions(owner: OwnerContext, agentKeyParam: string, query: AgentBudgetVersionsQuery): Promise<ListResponse<AgentBudgetVersionResponse>> {
    const agentKey = agentKeyOf(agentKeyParam);
    const { rows, total } = await listAgentBudgetVersions(this.db, {
      organizationId: owner.organizationId,
      agentKey,
      limit: query.limit,
      offset: query.offset,
    });
    return { items: rows.map(agentBudgetVersionResponse), total, limit: query.limit, offset: query.offset };
  }
}
