import { Inject, Injectable } from '@nestjs/common';
import {
  DELEGATION_HELD_TASKS_MAX,
  type DelegationsResponse,
  type DelegationStateResponse,
  type DelegationUseListQuery,
  type DelegationUseListResponse,
  type DelegationUseResponse,
} from '@iconweave/contracts';
import {
  type Delegation,
  DELEGATION_ACTIVITIES,
  DELEGATION_ACTIVITY_KEYS,
  DELEGATION_BOUNDS,
  DELEGATION_MAX_DAYS,
  type DelegationGateDecision,
  delegationGateState,
  delegationInvalidity,
  missingDelegationGates,
  PROPOSED_DELEGATION_VALUES,
} from '@iconweave/core';
import { listDelegationUses, NO_DELEGATION_USAGE, readDelegationGates, readDelegationUsage, readHeldDelegatedTasks } from '@iconweave/database';
import { evaluateDelegation, validatePolicyDocument } from '@iconweave/governor';
import { currentPolicy, emergencyStopState } from '@iconweave/integrations';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { iso, isoOrNull } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

/** Stato delle deleghe, calcolato alla lettura con le stesse regole pure dell'uso: mai salvato. */
@Injectable()
export class DelegationsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async overview(owner: OwnerContext): Promise<DelegationsResponse> {
    const { organizationId } = owner;
    const now = this.clock.now();
    const { policy, gates, usage, stop, held } = await this.database.db.transaction(
      async (tx) => ({
        policy: await currentPolicy(tx, organizationId),
        gates: await readDelegationGates(tx, organizationId),
        usage: await readDelegationUsage(tx, { organizationId, now }),
        stop: await emergencyStopState(tx, organizationId),
        held: await readHeldDelegatedTasks(tx, { organizationId, now }),
      }),
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    const validation = validatePolicyDocument(policy.document);
    const state = (delegation: Delegation): DelegationStateResponse => {
      const counts = usage.get(delegation.id) ?? NO_DELEGATION_USAGE;
      const activity = DELEGATION_ACTIVITIES[delegation.activity];
      // Un compito in regola per un agente ammesso: dice se adesso il CEO potrebbe aprirne uno.
      const next = evaluateDelegation({
        emergencyStop: stop.active,
        policy,
        agentKey: delegation.agentKey,
        activity: delegation.activity,
        targetAgentKey: delegation.targetAgents[0] ?? '',
        checksPassed: true,
        costCents: null,
        gates,
        usage: counts,
        now,
      });
      return {
        ...delegation,
        grade: activity.grade,
        invalid: delegationInvalidity({ delegation, gates, cancelled: counts.cancelled, now }),
        missingGates: missingDelegationGates(activity, gates, now),
        nextUseBlockedBy: next.allowed ? null : next.code,
        usage: {
          openedToday: counts.usedToday,
          remainingToday: Math.max(0, delegation.maxPerDay - counts.usedToday),
          committedCents: counts.committedCents,
          residualCents: Math.max(0, delegation.plafondCents - counts.committedCents),
          opened: counts.opened,
          cancelled: counts.cancelled,
          cancelledBeforeStop: Math.max(0, delegation.stopAfterCancelled - counts.cancelled),
        },
      };
    };
    const gate = (gateKey: (typeof DELEGATION_ACTIVITIES)['task.open']['gates'][number]) => {
      const latest: DelegationGateDecision | undefined = gates.find((row) => row.gateKey === gateKey);
      return {
        gateKey,
        state: delegationGateState(latest, now),
        decision: latest?.decision ?? null,
        version: latest?.version ?? null,
        reviewOn: latest?.reviewOn ?? null,
        delegationUntil: latest?.delegationUntil ?? null,
      };
    };
    return {
      policyVersion: policy.version,
      policyValid: validation.ok,
      emergencyStop: stop.active,
      evaluatedAt: now.toISOString(),
      activities: DELEGATION_ACTIVITY_KEYS.map((key) => {
        const activity = DELEGATION_ACTIVITIES[key];
        return {
          key,
          grade: activity.grade,
          available: activity.available,
          gates: activity.gates.map(gate),
          gatesOk: missingDelegationGates(activity, gates, now).length === 0,
        };
      }),
      delegations: validation.ok ? (validation.document.delegations ?? []).map(state) : [],
      heldTasks: { count: held.length, items: held.slice(0, DELEGATION_HELD_TASKS_MAX) },
      bounds: DELEGATION_BOUNDS,
      maxDays: DELEGATION_MAX_DAYS,
      proposed: PROPOSED_DELEGATION_VALUES,
    };
  }

  async uses(owner: OwnerContext, query: DelegationUseListQuery): Promise<DelegationUseListResponse> {
    const { rows, total } = await listDelegationUses(this.database.db, { organizationId: owner.organizationId, ...query });
    return {
      items: rows.map((row) => ({
        id: row.id,
        delegationId: row.delegationId,
        policyVersion: row.policyVersion,
        activity: row.activity as DelegationUseResponse['activity'],
        agentKey: row.agentKey,
        targetAgentKey: row.targetAgentKey,
        reportId: row.reportId,
        task: { id: row.agentTaskId, title: row.taskTitle, status: row.taskStatus },
        outcome: row.outcome as DelegationUseResponse['outcome'],
        code: row.code as DelegationUseResponse['code'],
        committedCents: row.committedCents,
        usedAt: iso(row.usedAt),
        takenOverAt: isoOrNull(row.takenOverAt),
      })),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }
}
