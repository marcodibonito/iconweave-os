import {
  type BudgetCommitted,
  type BudgetDenyCode,
  type BudgetLimits,
  budgetLimitsOf,
  chainStepFits,
  comparisonCapAllows,
  decideBudget,
  delegatedTaskCallFits,
  formatEurAmount,
  type MaxCostResult,
  parseEurAmount,
  romeDayWindow,
  romeMonthWindow,
} from '@iconweave/core';
import { and, desc, eq, sql } from 'drizzle-orm';
import { readAgentBudgetCheck } from './agent-budget.js';
import { readChainReportBudget } from './commercial-chains.js';
import { readDelegatedReportBudget } from './delegations.js';
import type { Database } from './index.js';
import { modelBudgetVersions, modelCalls } from './generated/schema.js';
import { type ModelCallTarget, recordDeniedModelCall } from './model-calls.js';

// Tetto di spesa delle chiamate ai modelli (migrazione 0024, scheda D06): versioni del tetto in sola aggiunta, somme
// del mese e del giorno di Roma, prenotazione del costo massimo nella stessa transazione breve che crea la riga
// `started`, sotto un lock consultivo per azienda. Dalla 0071 la prenotazione rispetta anche il tetto mensile
// dell'agente della chiamata (`agent-budget.ts`), letto sotto lo stesso lock. Condiviso da porta dei modelli, API e worker.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** La connessione o una transazione aperta. */
type Executor = Pick<Transaction, 'select' | 'insert' | 'update' | 'execute'>;

export type ModelBudgetVersionRow = typeof modelBudgetVersions.$inferSelect;

/** Chiave del lock consultivo delle prenotazioni: la stessa del trigger `model_calls_budget_guard`. */
export const modelBudgetLockKey = (organizationId: string) => `iconweave:model-budget:${organizationId}`;

/** Lock consultivo per azienda fino alla fine della transazione: le prenotazioni concorrenti passano una alla volta. */
export async function lockModelBudget(tx: Executor, organizationId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${modelBudgetLockKey(organizationId)}))`);
}

/** Ultima versione del tetto dell'azienda, oppure undefined (nessun tetto: ogni chiamata è negata). */
export async function latestModelBudget(db: Executor, organizationId: string): Promise<ModelBudgetVersionRow | undefined> {
  const [row] = await db
    .select()
    .from(modelBudgetVersions)
    .where(eq(modelBudgetVersions.organizationId, organizationId))
    .orderBy(desc(modelBudgetVersions.version))
    .limit(1);
  return row;
}

/** Riga della versione ⇒ tetto per la decisione pura (importi esatti). */
export function budgetLimitsFromRow(row: ModelBudgetVersionRow): BudgetLimits {
  return budgetLimitsOf({
    versionId: row.id,
    version: row.version,
    monthlyLimitEur: row.monthlyLimitEur,
    dailyLimitEur: row.dailyLimitEur,
    perCallLimitEur: row.perCallLimitEur,
    usdEurRate: row.usdEurRate,
    alertThresholds: [...row.alertThresholds],
  });
}

/** Spesa di una finestra (mese o giorno), in decimillesimi di euro. */
export interface BudgetWindowUsage {
  /** Costo in euro delle chiamate chiuse nella finestra. */
  spent: bigint;
  /** Prenotazioni delle chiamate ancora `started` iniziate nella finestra. */
  reserved: bigint;
  /** spent + reserved. */
  committed: bigint;
}

export interface ModelBudgetUsage {
  month: BudgetWindowUsage & { label: string; start: Date; end: Date };
  day: BudgetWindowUsage & { label: string; start: Date; end: Date };
  /** Chiamate ancora `started` con una prenotazione maggiore di zero (di qualunque periodo). */
  openReservations: { count: number; reserved: bigint; oldestStartedAt: string | null };
}

type UsageRow = {
  month_spent: string;
  month_reserved: string;
  day_spent: string;
  day_reserved: string;
  open_count: number;
  open_reserved: string;
  open_oldest: string | Date | null;
};

/**
 * Somme del mese e del giorno di Roma che contengono `now`, in una lettura aggregata: chiamate chiuse al costo in euro
 * (righe precedenti al tetto, senza costo in euro, contano zero), chiamate ancora `started` alla prenotazione, sempre
 * contata anche se vecchia (una chiamata mai chiusa resta prenotata). Finestre per istante d'inizio della chiamata.
 */
export async function readModelBudgetUsage(db: Executor, input: { organizationId: string; now: Date }): Promise<ModelBudgetUsage> {
  const month = romeMonthWindow(input.now);
  const day = romeDayWindow(input.now);
  const [row] = await db.execute<UsageRow>(sql`
    select
      coalesce(sum(cost_eur) filter (where status <> 'started' and started_at >= ${month.start.toISOString()}::timestamptz and started_at < ${month.end.toISOString()}::timestamptz), 0)::text as month_spent,
      coalesce(sum(reserved_eur) filter (where status = 'started' and started_at >= ${month.start.toISOString()}::timestamptz and started_at < ${month.end.toISOString()}::timestamptz), 0)::text as month_reserved,
      coalesce(sum(cost_eur) filter (where status <> 'started' and started_at >= ${day.start.toISOString()}::timestamptz and started_at < ${day.end.toISOString()}::timestamptz), 0)::text as day_spent,
      coalesce(sum(reserved_eur) filter (where status = 'started' and started_at >= ${day.start.toISOString()}::timestamptz and started_at < ${day.end.toISOString()}::timestamptz), 0)::text as day_reserved,
      (count(*) filter (where status = 'started' and reserved_eur > 0))::int as open_count,
      coalesce(sum(reserved_eur) filter (where status = 'started'), 0)::text as open_reserved,
      min(started_at) filter (where status = 'started' and reserved_eur > 0) as open_oldest
    from model_calls
    where organization_id = ${input.organizationId}
      and (status = 'started' or (started_at >= ${month.start.toISOString()}::timestamptz and started_at < ${month.end.toISOString()}::timestamptz))`);
  const units = (text: string | undefined) => parseEurAmount(text ?? '0');
  const window = (spent: bigint, reserved: bigint) => ({ spent, reserved, committed: spent + reserved });
  const oldest = row?.open_oldest ?? null;
  return {
    month: { ...month, ...window(units(row?.month_spent), units(row?.month_reserved)) },
    day: { ...day, ...window(units(row?.day_spent), units(row?.day_reserved)) },
    openReservations: {
      count: row?.open_count ?? 0,
      reserved: units(row?.open_reserved),
      oldestStartedAt: oldest === null ? null : new Date(oldest).toISOString(),
    },
  };
}

export type ModelReservation =
  | {
      status: 'reserved';
      callId: string;
      limits: BudgetLimits;
      /** Decimillesimi di euro prenotati (al centesimo). */
      reservationEur: bigint;
    }
  | {
      status: 'denied';
      callId: string;
      /**
       * `TASK_BUDGET_REACHED`: tetto del compito aperto con una delega (puntata 80), solo per il battito;
       * `CHAIN_BUDGET_REACHED`: residuo del tetto della catena commerciale (puntata 82), solo per i suoi passi.
       */
      code: BudgetDenyCode | 'TASK_BUDGET_REACHED' | 'CHAIN_BUDGET_REACHED';
      /** Versione del tetto letta, se c'era. */
      limits: BudgetLimits | null;
      reservationEur: bigint | null;
    }
  | {
      /** Confronto tra modelli: la chiamata non ci sta nel tetto del confronto; nessuna riga scritta, nessuna rete. */
      status: 'skipped';
      /** Nessuna riga nel registro. */
      callId: null;
      code: 'COMPARISON_CAP_REACHED';
      limits: BudgetLimits;
      reservationEur: bigint;
      /** Speso più prenotato del confronto prima di questa chiamata, in decimillesimi di euro. */
      comparisonCommittedEur: bigint;
    };

/**
 * Speso più prenotato delle chiamate di un confronto tra modelli (migrazione 0026), in decimillesimi di euro: costo in
 * euro delle chiamate chiuse, prenotazione di quelle ancora `started`. Lo stesso conto del trigger
 * `model_calls_comparison_guard`.
 */
export async function readComparisonCommitted(db: Executor, input: { organizationId: string; comparisonId: string }): Promise<bigint> {
  const [row] = await db.execute<{ committed: string }>(sql`
    select coalesce(sum(case when m.status = 'started' then coalesce(m.reserved_eur, 0) else coalesce(m.cost_eur, 0) end), 0)::text as committed
    from model_calls m
    join model_comparison_items i on i.organization_id = m.organization_id and i.id = m.comparison_item_id
    where m.organization_id = ${input.organizationId} and i.comparison_id = ${input.comparisonId}`);
  return parseEurAmount(row?.committed ?? '0');
}

/**
 * Prenotazione di un tentativo: in una transazione breve, sotto il lock consultivo dell'azienda, rilegge l'ultima
 * versione del tetto e le somme del mese e del giorno, calcola il costo massimo con il cambio di quella versione
 * (`cost`), decide con `decideBudget` e scrive la riga: `started` con prenotazione e versione, oppure `denied` con il
 * codice `BUDGET_*` (nessuna chiamata di rete). La transazione si chiude prima di chiamare il fornitore.
 */
export async function reserveModelCall(
  db: Database,
  input: {
    organizationId: string;
    agentKey: string;
    taskKey: string;
    target: ModelCallTarget;
    now: Date;
    cost: (usdEurRate: bigint) => MaxCostResult;
    /**
     * Chiamata di un confronto tra modelli: tetto del confronto in decimillesimi di euro. Sotto lo stesso lock, se speso
     * più prenotato del confronto più la prenotazione supera il tetto, la chiamata non parte (`skipped`).
     */
    comparison?: { comparisonId: string; capEur: bigint };
  },
): Promise<ModelReservation> {
  const { organizationId, target, now } = input;
  return db.transaction(async (tx) => {
    await lockModelBudget(tx, organizationId);
    const row = await latestModelBudget(tx, organizationId);
    const limits = row ? budgetLimitsFromRow(row) : null;
    let committed: BudgetCommitted = { month: 0n, day: 0n };
    if (limits) {
      const usage = await readModelBudgetUsage(tx, { organizationId, now });
      committed = { month: usage.month.committed, day: usage.day.committed };
    }
    // Tetto mensile dell'agente (migrazione 0071), sotto lo stesso lock: controllato da `decideBudget` dopo i generali.
    // Le chiamate dei confronti (`benchmark`) non sono di nessun agente: `readAgentBudgetCheck` dà null.
    const agent = limits ? await readAgentBudgetCheck(tx, { organizationId, agentKey: input.agentKey, now }) : null;
    const decision = decideBudget({ limits, cost: limits ? input.cost(limits.usdEurRate) : null, committed, agent });
    if (input.comparison && limits && decision.reservationEur !== null) {
      const comparisonCommittedEur = await readComparisonCommitted(tx, { organizationId, comparisonId: input.comparison.comparisonId });
      if (!comparisonCapAllows({ capEur: input.comparison.capEur, committedEur: comparisonCommittedEur, reservationEur: decision.reservationEur })) {
        return { status: 'skipped', callId: null, code: 'COMPARISON_CAP_REACHED', limits, reservationEur: decision.reservationEur, comparisonCommittedEur };
      }
    }
    if (!decision.allowed) {
      const callId = await recordDeniedModelCall(tx, {
        organizationId,
        agentKey: input.agentKey,
        taskKey: input.taskKey,
        denyCode: decision.code,
        target,
        budgetVersionId: limits?.versionId ?? null,
        now,
      });
      return { status: 'denied', callId, code: decision.code, limits, reservationEur: decision.reservationEur };
    }
    if (!limits) throw new Error('Prenotazione ammessa senza tetto');
    // Battito di un compito aperto con una delega: la chiamata parte solo se ci sta tutta nel tetto del compito, sotto lo
    // stesso lock (anche il trigger `model_calls_task_cap_guard`). Vale per ogni tentativo, riserva compresa.
    const taskBudget = target.agentReportId ? await readDelegatedReportBudget(tx, organizationId, target.agentReportId) : null;
    if (taskBudget && !delegatedTaskCallFits({ ...taskBudget, reservationEur: decision.reservationEur })) {
      const callId = await recordDeniedModelCall(tx, {
        organizationId,
        agentKey: input.agentKey,
        taskKey: input.taskKey,
        denyCode: 'TASK_BUDGET_REACHED',
        target,
        now,
      });
      return { status: 'denied', callId, code: 'TASK_BUDGET_REACHED', limits, reservationEur: decision.reservationEur };
    }
    // Passo di una catena commerciale (puntata 82): la chiamata parte solo se la prenotazione sta nel residuo del tetto
    // della catena, sotto lo stesso lock (anche il trigger `model_calls_chain_cap_guard`).
    const chainBudget = target.agentReportId ? await readChainReportBudget(tx, organizationId, target.agentReportId) : null;
    if (chainBudget && !chainStepFits({ capEur: chainBudget.capEur, committedEur: chainBudget.committedEur, stepMaxEur: decision.reservationEur })) {
      const callId = await recordDeniedModelCall(tx, {
        organizationId,
        agentKey: input.agentKey,
        taskKey: input.taskKey,
        denyCode: 'CHAIN_BUDGET_REACHED',
        target,
        now,
      });
      return { status: 'denied', callId, code: 'CHAIN_BUDGET_REACHED', limits, reservationEur: decision.reservationEur };
    }
    const [created] = await tx
      .insert(modelCalls)
      .values({
        organizationId,
        agentKey: input.agentKey,
        agentId: target.agentId,
        taskKey: input.taskKey,
        dataClass: target.dataClass,
        assignmentId: target.assignmentId,
        entryId: target.entryId,
        route: target.route,
        modelId: target.modelId,
        region: target.region,
        overrideId: target.overrideId,
        attempt: target.attempt,
        comparisonItemId: target.comparisonItemId ?? null,
        agentReportId: target.agentReportId ?? null,
        status: 'started',
        startedAt: now.toISOString(),
        budgetVersionId: limits.versionId,
        reservedEur: formatEurAmount(decision.reservationEur),
      })
      .returning({ id: modelCalls.id });
    if (!created) throw new Error('Riga del registro delle chiamate non scritta');
    return { status: 'reserved', callId: created.id, limits, reservationEur: decision.reservationEur };
  });
}

/**
 * Nuova versione del tetto (l'ultima + 1) con l'autore: il compare-and-set sulla versione attesa lo fa chi chiama
 * (l'API, nella stessa transazione dell'audit). Il database rifiuta valori fuori regola e versioni fuori fila.
 */
export async function insertModelBudgetVersion(
  db: Executor,
  input: {
    organizationId: string;
    userId: string;
    version: number;
    monthlyLimitEur: string;
    dailyLimitEur: string;
    perCallLimitEur: string;
    usdEurRate: string;
    alertThresholds: readonly number[];
    reason: string;
    now: Date;
  },
): Promise<ModelBudgetVersionRow> {
  const [row] = await db
    .insert(modelBudgetVersions)
    .values({
      organizationId: input.organizationId,
      version: input.version,
      monthlyLimitEur: input.monthlyLimitEur,
      dailyLimitEur: input.dailyLimitEur,
      perCallLimitEur: input.perCallLimitEur,
      usdEurRate: input.usdEurRate,
      alertThresholds: [...input.alertThresholds],
      reason: input.reason,
      createdBy: input.userId,
      createdAt: input.now.toISOString(),
    })
    .returning();
  if (!row) throw new Error('Versione del tetto non scritta');
  return row;
}

/** Versioni del tetto dell'azienda, dalla più recente, a pagine. */
export async function listModelBudgetVersions(
  db: Executor,
  input: { organizationId: string; limit: number; offset: number },
): Promise<{ rows: ModelBudgetVersionRow[]; total: number }> {
  const rows = await db
    .select()
    .from(modelBudgetVersions)
    .where(eq(modelBudgetVersions.organizationId, input.organizationId))
    .orderBy(desc(modelBudgetVersions.version))
    .limit(input.limit)
    .offset(input.offset);
  const [total] = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from model_budget_versions where organization_id = ${input.organizationId}`,
  );
  return { rows, total: total?.n ?? 0 };
}

/** Versione del tetto per identificativo, nella stessa azienda. */
export async function findModelBudgetVersion(db: Executor, organizationId: string, id: string): Promise<ModelBudgetVersionRow | undefined> {
  const [row] = await db
    .select()
    .from(modelBudgetVersions)
    .where(and(eq(modelBudgetVersions.organizationId, organizationId), eq(modelBudgetVersions.id, id)))
    .limit(1);
  return row;
}
