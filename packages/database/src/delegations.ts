import {
  type Delegation,
  type DelegationActivity,
  type DelegationGateDecision,
  type DelegationHoldCode,
  delegationHold,
  delegationsOf,
  type AgentTaskStatus,
  delegatedTaskCapEur,
  FINAL_AGENT_TASK_STATUSES,
  parseEurAmount,
  romeDayWindow,
} from '@iconweave/core';
import { and, desc, eq, sql } from 'drizzle-orm';
import { AgentTaskError, type AgentTaskRow } from './agent-tasks.js';
import { agentTasks, agentTaskTakeovers, auditEvents, delegationUses } from './generated/schema.js';
import { gateDecisionLockKey } from './gate-decisions.js';
import type { Database } from './index.js';

// Deleghe a gradi (migrazione 0068, puntata 80): letture aggregate, lock, presa in carico. La decisione su un uso è
// `evaluateDelegation` del Governor e la scrive `useTaskDelegation` di `@iconweave/integrations`; qui ciò che serve anche
// al battito, alla porta dei modelli e all'API. Ordine dei lock nella testata della migrazione.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Reader = Pick<Transaction, 'execute'>;

export type DelegationUseRow = typeof delegationUses.$inferSelect;

/** Lock condiviso del governo dell'azienda: la stessa chiave di `lockGovernance` (esclusivo per policy e arresto). */
export async function lockGovernanceShared(tx: Reader, organizationId: string): Promise<void> {
  await tx.execute(sql`select governance_lock_shared(${organizationId}::uuid)`);
}

/** Lock esclusivo degli usi delle deleghe dell'azienda: quantità, plafond e arresto si contano uno alla volta. */
export async function lockDelegationUses(tx: Reader, organizationId: string): Promise<void> {
  await tx.execute(sql`select delegation_uses_lock(${organizationId}::uuid)`);
}

/** Verbali dei gate richiesti fermi fino alla fine della transazione (condiviso, in ordine di gate). */
export async function lockDelegationGates(tx: Reader, organizationId: string, activity: Pick<DelegationActivity, 'gates'>): Promise<void> {
  for (const gate of [...activity.gates].sort()) {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtext(${gateDecisionLockKey(organizationId, gate)}))`);
  }
}

/** Ultimo verbale di ogni gate, quanto basta per le deleghe: una lettura. */
export async function readDelegationGates(db: Reader, organizationId: string): Promise<DelegationGateDecision[]> {
  const rows = await db.execute<{ gate_key: string; version: number; decision: string; review_on: string; delegation_until: string | null }>(sql`
    select distinct on (gate_key) gate_key, version, decision, review_on::text as review_on,
      delegation_until::text as delegation_until
    from gate_decisions where organization_id = ${organizationId}
    order by gate_key, version desc`);
  return [...rows].map((row) => ({
    gateKey: row.gate_key,
    version: row.version,
    decision: row.decision,
    reviewOn: row.review_on,
    delegationUntil: row.delegation_until,
  }));
}

export interface DelegationUsageCounts {
  usedToday: number;
  committedCents: number;
  opened: number;
  cancelled: number;
}
export const NO_DELEGATION_USAGE: Readonly<DelegationUsageCounts> = Object.freeze({ usedToday: 0, committedCents: 0, opened: 0, cancelled: 0 });

/** Usi ammessi per delega: aperture nel giorno di Roma di `now`, impegnato, aperti e annullati. Una lettura. */
export async function readDelegationUsage(db: Reader, input: { organizationId: string; now: Date }): Promise<Map<string, DelegationUsageCounts>> {
  const day = romeDayWindow(input.now);
  const rows = await db.execute<{ delegation_id: string; today: number; committed: number; opened: number; cancelled: number }>(sql`
    select u.delegation_id,
      (count(*) filter (where u.used_at >= ${day.start.toISOString()}::timestamptz and u.used_at < ${day.end.toISOString()}::timestamptz))::int as today,
      sum(u.committed_cents)::int as committed,
      count(*)::int as opened,
      (count(*) filter (where t.status = 'cancelled'))::int as cancelled
    from delegation_uses u
    join agent_tasks t on t.organization_id = u.organization_id and t.id = u.agent_task_id
    where u.organization_id = ${input.organizationId} and u.outcome = 'allowed'
    group by u.delegation_id`);
  return new Map(
    [...rows].map((row) => [row.delegation_id, { usedToday: row.today, committedCents: row.committed, opened: row.opened, cancelled: row.cancelled }]),
  );
}

/** Deleghe dell'ultima versione della policy; null se la forma non si legge (nessuna vale). */
async function currentDelegations(db: Reader, organizationId: string): Promise<Delegation[] | null> {
  const [row] = await db.execute<{ document: unknown }>(sql`
    select document from policy_versions where organization_id = ${organizationId} order by version desc limit 1`);
  return row ? delegationsOf(row.document) : [];
}

export interface AgentTaskDelegation {
  useId: string;
  delegationId: string | null;
  policyVersion: number;
  outcome: 'allowed' | 'denied';
  code: string;
  committedCents: number;
  usedAt: string;
  takenOver: { by: string; at: string } | null;
  /** Aperto con la delega e non preso in carico: valgono ancora delega e tetto impegnato. */
  bound: boolean;
  /** Perché il battito non lo tocca adesso (solo se `bound`). */
  hold: DelegationHoldCode | null;
}

/**
 * Uso della delega per i compiti indicati, con la validità di adesso (`delegationHold` di core). Una lettura per i compiti
 * senza usi; al più quattro in tutto, qualunque sia il numero dei compiti.
 */
export async function readAgentTaskDelegations(
  db: Reader,
  input: { organizationId: string; taskIds: readonly string[]; now: Date },
): Promise<Map<string, AgentTaskDelegation>> {
  const result = new Map<string, AgentTaskDelegation>();
  if (input.taskIds.length === 0) return result;
  const ids = sql.join(
    input.taskIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const rows = [
    ...(await db.execute<{
      id: string;
      agent_task_id: string;
      delegation_id: string | null;
      policy_version: number;
      outcome: 'allowed' | 'denied';
      code: string;
      committed_cents: number;
      used_at: string | Date;
      agent_key: string;
      taken_by: string | null;
      taken_at: string | Date | null;
    }>(sql`
      select u.id, u.agent_task_id, u.delegation_id, u.policy_version, u.outcome, u.code, u.committed_cents, u.used_at,
        t.agent_key, k.taken_by, k.taken_at
      from delegation_uses u
      join agent_tasks t on t.organization_id = u.organization_id and t.id = u.agent_task_id
      left join agent_task_takeovers k on k.organization_id = u.organization_id and k.agent_task_id = u.agent_task_id
      where u.organization_id = ${input.organizationId} and u.agent_task_id in (${ids})`)),
  ];
  const isBound = (row: (typeof rows)[number]) => row.outcome === 'allowed' && row.taken_by === null;
  const context = rows.some(isBound)
    ? {
        delegations: await currentDelegations(db, input.organizationId),
        gates: await readDelegationGates(db, input.organizationId),
        usage: await readDelegationUsage(db, input),
      }
    : null;
  for (const row of rows) {
    const bound = isBound(row);
    result.set(row.agent_task_id, {
      useId: row.id,
      delegationId: row.delegation_id,
      policyVersion: row.policy_version,
      outcome: row.outcome,
      code: row.code,
      committedCents: row.committed_cents,
      usedAt: new Date(row.used_at).toISOString(),
      takenOver: row.taken_by !== null && row.taken_at !== null ? { by: row.taken_by, at: new Date(row.taken_at).toISOString() } : null,
      bound,
      hold:
        bound && context
          ? delegationHold({
              delegation: context.delegations?.find((d) => d.id === row.delegation_id) ?? null,
              gates: context.gates,
              cancelled: context.usage.get(row.delegation_id ?? '')?.cancelled ?? 0,
              taskAgentKey: row.agent_key,
              now: input.now,
            })
          : null,
    });
  }
  return result;
}

export interface HeldDelegatedTask {
  id: string;
  title: string;
  agentKey: string;
  hold: DelegationHoldCode;
  usedAt: string;
}

/** Compiti aperti con una delega, non conclusi né presi in carico, che il battito adesso non tocca; dal più recente. */
export async function readHeldDelegatedTasks(db: Reader, input: { organizationId: string; now: Date }): Promise<HeldDelegatedTask[]> {
  const finals = sql.join(
    FINAL_AGENT_TASK_STATUSES.map((status) => sql`${status}`),
    sql`, `,
  );
  const tasks = [
    ...(await db.execute<{ id: string; title: string; agent_key: string }>(sql`
      select t.id, t.title, t.agent_key
      from delegation_uses u
      join agent_tasks t on t.organization_id = u.organization_id and t.id = u.agent_task_id
      where u.organization_id = ${input.organizationId} and u.outcome = 'allowed' and t.status not in (${finals})
        and not exists (select 1 from agent_task_takeovers k where k.organization_id = u.organization_id and k.agent_task_id = u.agent_task_id)
      order by u.used_at desc, t.id`)),
  ];
  const states = await readAgentTaskDelegations(db, { ...input, taskIds: tasks.map((task) => task.id) });
  return tasks.flatMap((task) => {
    const state = states.get(task.id);
    return state?.hold ? [{ id: task.id, title: task.title, agentKey: task.agent_key, hold: state.hold, usedAt: state.usedAt }] : [];
  });
}

/**
 * Prima che il battito chieda o prenda in carico un aggiornamento: se il compito è legato a una delega, mette in fila con
 * policy e arresto (lock condiviso del governo, da prendere PRIMA di ogni riga) e dice perché non può, altrimenti null.
 */
export async function lockAndReadTaskHold(
  tx: Reader,
  input: { organizationId: string; taskId: string; now: Date },
): Promise<DelegationHoldCode | null> {
  const read = async () => (await readAgentTaskDelegations(tx, { organizationId: input.organizationId, taskIds: [input.taskId], now: input.now })).get(input.taskId);
  const first = await read();
  if (!first?.bound) return null;
  await lockGovernanceShared(tx, input.organizationId);
  // Riletto dopo il lock: una revoca confermata mentre si aspettava vince.
  return (await read())?.hold ?? null;
}

/**
 * Tetto del compito da rispettare PRIMA della chiamata, in decimillesimi di euro, per un compito aperto con una delega e
 * non preso in carico: tetto e impegnato (addebitato più prenotato di tutte le chiamate del compito, anche di un rapporto
 * in corso, rimaste `started` o chieste a mano). Gli altri compiti non sono nella mappa: per loro vale la regola di sempre.
 */
export async function readDelegatedTaskBudgets(
  db: Reader,
  organizationId: string,
  taskIds: readonly string[],
): Promise<Map<string, { capEur: bigint; committedEur: bigint }>> {
  if (taskIds.length === 0) return new Map();
  const ids = sql.join(
    taskIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const rows = await db.execute<{ task_id: string; cents: number; max: string | null; committed: string }>(sql`
    select t.id as task_id, u.committed_cents as cents, t.max_cost_eur::text as max,
      agent_task_model_committed(t.organization_id, t.id)::text as committed
    from delegation_uses u
    join agent_tasks t on t.organization_id = u.organization_id and t.id = u.agent_task_id
    where u.organization_id = ${organizationId} and u.outcome = 'allowed' and u.agent_task_id in (${ids})
      and not exists (select 1 from agent_task_takeovers k where k.organization_id = u.organization_id and k.agent_task_id = u.agent_task_id)`);
  return new Map(
    [...rows].map((row) => [
      row.task_id,
      { capEur: delegatedTaskCapEur(row.cents, row.max === null ? null : parseEurAmount(row.max)), committedEur: parseEurAmount(row.committed) },
    ]),
  );
}

/** Lo stesso tetto, dal rapporto della chiamata: solo per gli aggiornamenti chiesti dal battito. */
export async function readDelegatedReportBudget(
  db: Reader,
  organizationId: string,
  reportId: string,
): Promise<{ capEur: bigint; committedEur: bigint } | null> {
  const [report] = await db.execute<{ agent_task_id: string | null }>(sql`
    select agent_task_id from agent_reports
    where organization_id = ${organizationId} and id = ${reportId} and origin = 'heartbeat' and agent_task_id is not null`);
  if (!report?.agent_task_id) return null;
  return (await readDelegatedTaskBudgets(db, organizationId, [report.agent_task_id])).get(report.agent_task_id) ?? null;
}

/**
 * Presa in carico del proprietario: da qui il compito segue le regole di un compito suo (battito e tetto come li imposta
 * lui) anche se la delega non vale più. Una volta sola, irreversibile, con la versione del compito alzata e l'audit nella
 * stessa transazione. Impegnato e conteggi della delega non cambiano. Null se il compito non è dell'azienda.
 */
export async function takeOverAgentTask(
  db: Database,
  input: { organizationId: string; taskId: string; userId: string; expectedVersion: number; now: Date },
): Promise<AgentTaskRow | null> {
  const { organizationId, taskId } = input;
  return db.transaction(async (tx) => {
    const where = and(eq(agentTasks.organizationId, organizationId), eq(agentTasks.id, taskId));
    const [task] = await tx.select().from(agentTasks).where(where).for('update').limit(1);
    if (!task) return null;
    const [use] = await tx
      .select()
      .from(delegationUses)
      .where(and(eq(delegationUses.organizationId, organizationId), eq(delegationUses.agentTaskId, taskId), eq(delegationUses.outcome, 'allowed')))
      .limit(1);
    if (!use) throw new AgentTaskError('AGENT_TASK_NOT_DELEGATED', 'Il compito non è stato aperto con una delega: è già tuo.');
    const [taken] = await tx
      .select({ id: agentTaskTakeovers.id })
      .from(agentTaskTakeovers)
      .where(and(eq(agentTaskTakeovers.organizationId, organizationId), eq(agentTaskTakeovers.agentTaskId, taskId)))
      .limit(1);
    if (taken) throw new AgentTaskError('AGENT_TASK_ALREADY_TAKEN_OVER', 'Hai già preso in carico questo compito.');
    if (FINAL_AGENT_TASK_STATUSES.includes(task.status as AgentTaskStatus)) {
      throw new AgentTaskError('AGENT_TASK_CLOSED', 'Il compito è concluso: non c’è nulla da prendere in carico.');
    }
    if (task.version !== input.expectedVersion) {
      throw new AgentTaskError(
        'AGENT_TASK_VERSION_CONFLICT',
        `Il compito è alla versione ${task.version}, non ${input.expectedVersion}: rileggilo prima di prenderlo in carico.`,
        'expectedVersion',
        task.version,
      );
    }
    const nowIso = input.now.toISOString();
    const [updated] = await tx.update(agentTasks).set({ version: task.version + 1, updatedAt: nowIso }).where(where).returning();
    if (!updated) throw new Error('Compito non aggiornato');
    await tx.insert(agentTaskTakeovers).values({
      organizationId,
      agentTaskId: taskId,
      delegationUseId: use.id,
      taskVersion: updated.version,
      takenBy: input.userId,
      takenAt: nowIso,
    });
    await tx.insert(auditEvents).values({
      organizationId,
      kind: 'agent_task_taken_over',
      actorKind: 'owner',
      actorUserId: input.userId,
      details: { agentTaskId: taskId, taskVersion: updated.version, delegationUseId: use.id, delegationId: use.delegationId },
    });
    return updated;
  });
}

export interface DelegationUseListRow extends DelegationUseRow {
  taskTitle: string;
  taskStatus: string;
  takenOverAt: string | null;
}

/** Usi dal più recente, a pagine, con il compito e l'eventuale presa in carico. */
export async function listDelegationUses(
  db: Pick<Transaction, 'select'>,
  input: { organizationId: string; outcome?: string | undefined; code?: string | undefined; delegationId?: string | undefined; limit: number; offset: number },
): Promise<{ rows: DelegationUseListRow[]; total: number }> {
  const where = and(
    eq(delegationUses.organizationId, input.organizationId),
    input.outcome ? eq(delegationUses.outcome, input.outcome) : undefined,
    input.code ? eq(delegationUses.code, input.code) : undefined,
    input.delegationId ? eq(delegationUses.delegationId, input.delegationId) : undefined,
  );
  const rows = await db
    .select({ use: delegationUses, title: agentTasks.title, status: agentTasks.status, takenAt: agentTaskTakeovers.takenAt })
    .from(delegationUses)
    .innerJoin(agentTasks, and(eq(agentTasks.organizationId, delegationUses.organizationId), eq(agentTasks.id, delegationUses.agentTaskId)))
    .leftJoin(
      agentTaskTakeovers,
      and(eq(agentTaskTakeovers.organizationId, delegationUses.organizationId), eq(agentTaskTakeovers.agentTaskId, delegationUses.agentTaskId)),
    )
    .where(where)
    .orderBy(desc(delegationUses.usedAt), delegationUses.id)
    .limit(input.limit)
    .offset(input.offset);
  const [total] = await db.select({ n: sql<number>`count(*)::int` }).from(delegationUses).where(where);
  return {
    rows: rows.map((row) => ({ ...row.use, taskTitle: row.title, taskStatus: row.status, takenOverAt: row.takenAt })),
    total: total?.n ?? 0,
  };
}
