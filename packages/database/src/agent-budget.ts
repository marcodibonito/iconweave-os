import {
  AGENT_BUDGET_AGENT_KEYS,
  type AgentBudgetAgentKey,
  type AgentBudgetCheck,
  isAgentBudgetAgentKey,
  parseEurAmount,
  romeMonthWindow,
} from '@iconweave/core';
import { and, desc, eq, sql } from 'drizzle-orm';
import { agentBudgetVersions } from './generated/schema.js';
import type { Database } from './index.js';

// Tetto di spesa mensile per agente (migrazione 0071, puntata 86): versioni in sola aggiunta per azienda e agente,
// speso più prenotato del mese di Roma delle chiamate di ciascun agente. Il tetto dell'agente si legge sotto lo stesso
// lock consultivo del tetto generale (`iconweave:model-budget:<azienda>`) nella prenotazione della porta dei modelli
// (`reserveModelCall`) e il trigger `model_calls_agent_budget_guard` lo ricontrolla. Condiviso da porta, API e worker.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'select' | 'insert' | 'update' | 'execute'>;

export type AgentBudgetVersionRow = typeof agentBudgetVersions.$inferSelect;

/** Chiave del lock consultivo delle versioni di un agente: la stessa del trigger `agent_budget_versions_guard`. */
export const agentBudgetLockKey = (organizationId: string, agentKey: AgentBudgetAgentKey) => `iconweave:agent-budget:${organizationId}:${agentKey}`;

/** Lock consultivo per azienda e agente fino alla fine della transazione: il compare-and-set della versione. */
export async function lockAgentBudget(tx: Executor, organizationId: string, agentKey: AgentBudgetAgentKey): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${agentBudgetLockKey(organizationId, agentKey)}))`);
}

/** Ultima versione del tetto dell'agente, oppure undefined (nessuna versione: vale solo il tetto generale). */
export async function latestAgentBudget(db: Pick<Executor, 'select'>, organizationId: string, agentKey: AgentBudgetAgentKey): Promise<AgentBudgetVersionRow | undefined> {
  const [row] = await db
    .select()
    .from(agentBudgetVersions)
    .where(and(eq(agentBudgetVersions.organizationId, organizationId), eq(agentBudgetVersions.agentKey, agentKey)))
    .orderBy(desc(agentBudgetVersions.version))
    .limit(1);
  return row;
}

/** Ultima versione di ciascun agente dell'azienda (una lettura); gli agenti senza versioni non compaiono. */
export async function latestAgentBudgets(db: Pick<Executor, 'execute'>, organizationId: string): Promise<Map<AgentBudgetAgentKey, AgentBudgetVersionRow>> {
  const rows = await db.execute<{
    id: string;
    organization_id: string;
    agent_key: string;
    version: number;
    monthly_limit_eur: string | null;
    reason: string;
    created_by: string;
    created_at: string | Date;
  }>(sql`
    select distinct on (agent_key) id, organization_id, agent_key, version, monthly_limit_eur::text as monthly_limit_eur, reason, created_by, created_at
    from agent_budget_versions where organization_id = ${organizationId}
    order by agent_key, version desc`);
  const result = new Map<AgentBudgetAgentKey, AgentBudgetVersionRow>();
  for (const row of rows) {
    if (!isAgentBudgetAgentKey(row.agent_key)) continue;
    result.set(row.agent_key, {
      id: row.id,
      organizationId: row.organization_id,
      agentKey: row.agent_key,
      version: row.version,
      monthlyLimitEur: row.monthly_limit_eur,
      reason: row.reason,
      createdBy: row.created_by,
      createdAt: new Date(row.created_at).toISOString(),
    });
  }
  return result;
}

/** Tetto della versione in decimillesimi, oppure null (nessun tetto proprio). */
export const agentBudgetLimitOf = (row: Pick<AgentBudgetVersionRow, 'monthlyLimitEur'> | undefined): bigint | null =>
  row?.monthlyLimitEur === null || row?.monthlyLimitEur === undefined ? null : parseEurAmount(row.monthlyLimitEur);

/** Spesa del mese di un agente, in decimillesimi di euro. */
export interface AgentMonthUsage {
  spent: bigint;
  reserved: bigint;
  committed: bigint;
}

/**
 * Speso (costo delle chiamate chiuse) e prenotato (chiamate ancora `started`) del mese di Roma che contiene `now`, per
 * ciascuno dei cinque agenti, in una lettura aggregata: lo stesso conto del trigger `model_calls_agent_budget_guard`
 * (finestra per istante d'inizio della chiamata). Le chiamate dei confronti (`benchmark`) non sono di nessun agente.
 */
export async function readAgentBudgetUsage(
  db: Pick<Executor, 'execute'>,
  input: { organizationId: string; now: Date; agentKey?: AgentBudgetAgentKey },
): Promise<{ month: ReturnType<typeof romeMonthWindow>; byAgent: Map<AgentBudgetAgentKey, AgentMonthUsage> }> {
  const month = romeMonthWindow(input.now);
  const keys = input.agentKey ? [input.agentKey] : [...AGENT_BUDGET_AGENT_KEYS];
  const rows = await db.execute<{ agent_key: string; spent: string; reserved: string }>(sql`
    select agent_key,
      coalesce(sum(cost_eur) filter (where status <> 'started'), 0)::text as spent,
      coalesce(sum(reserved_eur) filter (where status = 'started'), 0)::text as reserved
    from model_calls
    where organization_id = ${input.organizationId}
      and agent_key in (${sql.join(keys.map((key) => sql`${key}`), sql`, `)})
      and started_at >= ${month.start.toISOString()}::timestamptz and started_at < ${month.end.toISOString()}::timestamptz
    group by agent_key`);
  const byAgent = new Map<AgentBudgetAgentKey, AgentMonthUsage>();
  for (const key of keys) byAgent.set(key, { spent: 0n, reserved: 0n, committed: 0n });
  for (const row of rows) {
    if (!isAgentBudgetAgentKey(row.agent_key)) continue;
    const spent = parseEurAmount(row.spent);
    const reserved = parseEurAmount(row.reserved);
    byAgent.set(row.agent_key, { spent, reserved, committed: spent + reserved });
  }
  return { month, byAgent };
}

/**
 * Tetto dell'agente per la decisione pura (`decideBudget`): null se la chiave non è di uno dei cinque agenti (confronti
 * tra modelli) o se l'agente non ha versioni; altrimenti il tetto in vigore (anche null: nessun tetto proprio) e
 * l'impegnato del mese. Va letto sotto il lock del tetto generale per decidere una prenotazione.
 */
export async function readAgentBudgetCheck(
  db: Pick<Executor, 'select' | 'execute'>,
  input: { organizationId: string; agentKey: string; now: Date },
): Promise<(AgentBudgetCheck & { versionId: string }) | null> {
  if (!isAgentBudgetAgentKey(input.agentKey)) return null;
  const row = await latestAgentBudget(db, input.organizationId, input.agentKey);
  if (!row) return null;
  const limitEur = agentBudgetLimitOf(row);
  if (limitEur === null) return { versionId: row.id, limitEur: null, committedEur: 0n };
  const usage = await readAgentBudgetUsage(db, { organizationId: input.organizationId, now: input.now, agentKey: input.agentKey });
  return { versionId: row.id, limitEur, committedEur: usage.byAgent.get(input.agentKey)?.committed ?? 0n };
}

/**
 * Nuova versione del tetto dell'agente (l'ultima + 1) con l'autore: il compare-and-set sulla versione attesa lo fa chi
 * chiama (l'API, sotto `lockAgentBudget`, nella stessa transazione dell'audit). Il database rifiuta valori fuori regola e
 * versioni fuori fila.
 */
export async function insertAgentBudgetVersion(
  db: Executor,
  input: {
    organizationId: string;
    agentKey: AgentBudgetAgentKey;
    userId: string;
    version: number;
    monthlyLimitEur: string | null;
    reason: string;
    now: Date;
  },
): Promise<AgentBudgetVersionRow> {
  const [row] = await db
    .insert(agentBudgetVersions)
    .values({
      organizationId: input.organizationId,
      agentKey: input.agentKey,
      version: input.version,
      monthlyLimitEur: input.monthlyLimitEur,
      reason: input.reason,
      createdBy: input.userId,
      createdAt: input.now.toISOString(),
    })
    .returning();
  if (!row) throw new Error('Versione del tetto dell’agente non scritta');
  return row;
}

/** Versioni del tetto di un agente, dalla più recente, a pagine. */
export async function listAgentBudgetVersions(
  db: Pick<Executor, 'select' | 'execute'>,
  input: { organizationId: string; agentKey: AgentBudgetAgentKey; limit: number; offset: number },
): Promise<{ rows: AgentBudgetVersionRow[]; total: number }> {
  const where = and(eq(agentBudgetVersions.organizationId, input.organizationId), eq(agentBudgetVersions.agentKey, input.agentKey));
  const rows = await db.select().from(agentBudgetVersions).where(where).orderBy(desc(agentBudgetVersions.version)).limit(input.limit).offset(input.offset);
  const [total] = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from agent_budget_versions where organization_id = ${input.organizationId} and agent_key = ${input.agentKey}`,
  );
  return { rows, total: total?.n ?? 0 };
}
