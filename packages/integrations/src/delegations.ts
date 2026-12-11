import { documentHasDelegations, findDelegationActivity } from '@iconweave/core';
import {
  and,
  eq,
  lockDelegationGates,
  lockDelegationUses,
  NO_DELEGATION_USAGE,
  readDelegationGates,
  readDelegationUsage,
  schema,
  sql,
  type TaskDelegationStep,
} from '@iconweave/database';
import { type DelegationDecision, evaluateDelegation } from '@iconweave/governor';
import { currentPolicy, emergencyStopActive, lockGovernance, type Transaction, writeAudit } from './store.js';

// Uso di una delega a gradi (puntata 80): l'unico punto in cui un agente fa avanzare qualcosa senza il proprietario. Il CEO
// apre i compiti che ha appena proposto, e solo quelli, se `evaluateDelegation` del Governor lo ammette; altrimenti il
// compito resta `proposed` con il codice. Gira nel savepoint di `applyTaskProposals`, nella transazione che completa il
// rapporto. Lock, nell'ordine della migrazione 0068: governo (condiviso), verbali dei gate (condivisi), usi (esclusivo):
// una revoca, un arresto o un No-Go confermati prima vincono, e due rapporti in corsa contano uno alla volta. Il database
// ricontrolla tutto da sé. Niente rete, niente modelli, niente testo della proposta.

const { agentTasks, agentTaskTransitions, delegationUses } = schema;
const ACTIVITY = 'task.open';
const AGENT = 'ceo';

export const useTaskDelegation: TaskDelegationStep = async (tx: Transaction, input): Promise<DelegationDecision[]> => {
  const { organizationId, reportId, now } = input;
  await lockGovernance(tx, organizationId, 'shared');
  const policy = await currentPolicy(tx, organizationId);
  // Nessuna delega nella policy: tutto come prima, nessuna riga.
  if (!documentHasDelegations(policy.document)) return [];
  const activity = findDelegationActivity(ACTIVITY);
  if (!activity) throw new Error('Attività delegabile non registrata');
  await lockDelegationGates(tx, organizationId, activity);
  await lockDelegationUses(tx, organizationId);

  const emergencyStop = await emergencyStopActive(tx, organizationId);
  const gates = await readDelegationGates(tx, organizationId);
  const usedAt = now.toISOString();
  const decisions: DelegationDecision[] = [];
  for (const task of input.tasks) {
    // Riletti a ogni compito: quello appena aperto conta già.
    const usage = await readDelegationUsage(tx, { organizationId, now });
    const current = policy.document.delegations?.find?.((d) => d.agentKey === AGENT && d.activity === ACTIVITY);
    const decision = evaluateDelegation({
      emergencyStop,
      policy,
      agentKey: AGENT,
      activity: ACTIVITY,
      targetAgentKey: task.agentKey,
      checksPassed: input.checksPassed,
      costCents: null,
      gates,
      usage: (current && usage.get(current.id)) ?? NO_DELEGATION_USAGE,
      now,
    });
    decisions.push(decision);
    const committedCents = decision.allowed ? decision.costCents : 0;
    const [use] = await tx
      .insert(delegationUses)
      .values({
        organizationId,
        delegationId: decision.delegation?.id ?? null,
        policyVersion: policy.version,
        activity: ACTIVITY,
        agentKey: AGENT,
        targetAgentKey: task.agentKey,
        reportId,
        agentTaskId: task.id,
        outcome: decision.allowed ? 'allowed' : 'denied',
        code: decision.code,
        committedCents,
        usedAt,
      })
      .returning({ id: delegationUses.id });
    if (!use) throw new Error('Uso della delega non registrato');
    if (decision.allowed) {
      const [opened] = await tx
        .update(agentTasks)
        .set({
          status: 'open',
          version: 2,
          maxCostEur: `${Math.floor(committedCents / 100)}.${String(committedCents % 100).padStart(2, '0')}`,
          heartbeatEnabled: decision.delegation.heartbeatAllowed,
          updatedAt: usedAt,
        })
        .where(
          and(eq(agentTasks.organizationId, organizationId), eq(agentTasks.id, task.id), eq(agentTasks.status, 'proposed'), eq(agentTasks.version, 1)),
        )
        .returning({ id: agentTasks.id });
      if (!opened) throw new Error('Compito non più proposto');
      await tx.insert(agentTaskTransitions).values({
        organizationId,
        agentTaskId: task.id,
        version: 2,
        fromStatus: 'proposed',
        toStatus: 'open',
        actorAgentKey: AGENT,
        delegationUseId: use.id,
        createdAt: usedAt,
      });
    }
    await writeAudit(tx, {
      organizationId,
      kind: 'delegation_evaluated',
      actorKind: 'agent',
      agentKey: AGENT,
      outcome: decision.allowed ? 'ALLOW' : 'DENY',
      ruleCode: decision.code,
      policyVersion: policy.version,
      details: {
        activity: ACTIVITY,
        delegationId: decision.delegation?.id ?? null,
        delegationUseId: use.id,
        targetAgentKey: task.agentKey,
        agentTaskId: task.id,
        reportId,
        committedCents,
      },
    });
  }
  // I controlli di fine transazione si fanno adesso, dentro il savepoint: un errore annulla solo l'uso delle deleghe, non
  // il rapporto né le proposte.
  await tx.execute(sql`set constraints delegation_uses_opened, agent_tasks_transition_recorded immediate`);
  await tx.execute(sql`set constraints delegation_uses_opened, agent_tasks_transition_recorded deferred`);
  return decisions;
};
