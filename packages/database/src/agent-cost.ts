import {
  AGENT_REPORT_TASK_KEYS,
  type AgentCostIndicatorsResponse,
  type AgentCostResponse,
  type AgentReportTaskKey,
  type AgentReportVerdictResponse,
  type AgentReportVerdictValue,
  type ManualBaselineCurrency,
  type ManualBaselineVersionResponse,
} from '@iconweave/contracts';
import {
  AGENT_COST_MIN_SAMPLE,
  agentCostIndicators,
  agentCostPeriod,
  type AgentCostIndicators,
  type AgentCostTaskFacts,
  agentCostTotal,
  MODEL_CALL_INTERRUPTED_CODE,
  romeDate,
} from '@iconweave/core';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { agentReportVerdicts, manualBaselineVersions } from './generated/schema.js';
import type { Database } from './index.js';

// Giudizio del proprietario sui rapporti, riferimento manuale per compito e indicatori del costo degli agenti
// (migrazione 0041; baseline sezione 26). Giudizi e riferimenti sono versioni in sola aggiunta: il compare-and-set sulla
// versione attesa e l'audit li fa l'API nella stessa transazione, sotto i lock consultivi di qui. Gli indicatori li
// calcolano le regole pure di core (`agent-cost-rules.ts`) dai conteggi letti qui, in una transazione `repeatable read,
// read only` (`AGENT_COST_READ_TRANSACTION`): una sola funzione di lettura, `readAgentCostsIn`.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** La connessione o una transazione aperta. */
type Executor = Pick<Transaction, 'select' | 'selectDistinctOn' | 'insert' | 'execute'>;

export type AgentReportVerdictRow = typeof agentReportVerdicts.$inferSelect;
export type ManualBaselineVersionRow = typeof manualBaselineVersions.$inferSelect;

/** Transazione delle letture degli indicatori. */
export const AGENT_COST_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

const iso = (value: string): string => new Date(value).toISOString();

// ---------------------------------------------------------------------------------------------------------------
// Giudizio
// ---------------------------------------------------------------------------------------------------------------

/** Lock consultivo dei giudizi di un rapporto fino alla fine della transazione: due giudizi passano uno alla volta. */
export async function lockAgentReportVerdict(tx: Executor, organizationId: string, reportId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`iconweave:agent-report-verdict:${organizationId}:${reportId}`}))`);
}

export function verdictResponse(row: AgentReportVerdictRow): AgentReportVerdictResponse {
  return {
    id: row.id,
    version: row.version,
    verdict: row.verdict as AgentReportVerdictValue,
    note: row.note,
    decidedBy: row.decidedBy,
    decidedAt: iso(row.decidedAt),
  };
}

/** Giudizi di un rapporto, dal più recente; il primo è quello che vale. */
export async function listAgentReportVerdicts(
  db: Executor,
  organizationId: string,
  reportId: string,
  limit = 20,
): Promise<AgentReportVerdictRow[]> {
  return db
    .select()
    .from(agentReportVerdicts)
    .where(and(eq(agentReportVerdicts.organizationId, organizationId), eq(agentReportVerdicts.reportId, reportId)))
    .orderBy(desc(agentReportVerdicts.version))
    .limit(limit);
}

/** Ultimo giudizio di ogni rapporto indicato (una lettura per pagina dell'elenco). */
export async function latestAgentReportVerdicts(
  db: Executor,
  organizationId: string,
  reportIds: readonly string[],
): Promise<Map<string, AgentReportVerdictRow>> {
  const wanted = [...new Set(reportIds)];
  if (wanted.length === 0) return new Map();
  const rows = await db
    .selectDistinctOn([agentReportVerdicts.reportId])
    .from(agentReportVerdicts)
    .where(and(eq(agentReportVerdicts.organizationId, organizationId), inArray(agentReportVerdicts.reportId, wanted)))
    .orderBy(agentReportVerdicts.reportId, desc(agentReportVerdicts.version));
  return new Map(rows.map((row) => [row.reportId, row]));
}

/** Nuovo giudizio (l'ultimo + 1). Il database rifiuta un rapporto non completato e le versioni fuori fila. */
export async function insertAgentReportVerdict(
  db: Executor,
  input: {
    organizationId: string;
    reportId: string;
    userId: string;
    version: number;
    verdict: AgentReportVerdictValue;
    note: string | null;
    now: Date;
  },
): Promise<AgentReportVerdictRow> {
  const [row] = await db
    .insert(agentReportVerdicts)
    .values({
      organizationId: input.organizationId,
      reportId: input.reportId,
      version: input.version,
      verdict: input.verdict,
      note: input.note,
      decidedBy: input.userId,
      decidedAt: input.now.toISOString(),
    })
    .returning();
  if (!row) throw new Error('Giudizio non scritto');
  return row;
}

/**
 * Condizione SQL sull'ultimo giudizio di un rapporto (alias della tabella dei rapporti `agent_reports`): con un esito,
 * l'ultimo giudizio è quello; `none`, nessun giudizio.
 */
export function verdictFilterSql(organizationId: string, filter: AgentReportVerdictValue | 'none') {
  if (filter === 'none') {
    return sql`not exists (select 1 from agent_report_verdicts v
      where v.organization_id = ${organizationId} and v.report_id = agent_reports.id)`;
  }
  return sql`(select v.verdict from agent_report_verdicts v
      where v.organization_id = ${organizationId} and v.report_id = agent_reports.id
      order by v.version desc limit 1) = ${filter}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Riferimento manuale
// ---------------------------------------------------------------------------------------------------------------

/** Lock consultivo dei riferimenti di un compito fino alla fine della transazione. */
export async function lockManualBaseline(tx: Executor, organizationId: string, taskKey: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`iconweave:manual-baseline:${organizationId}:${taskKey}`}))`);
}

export function manualBaselineResponse(row: ManualBaselineVersionRow): ManualBaselineVersionResponse {
  return {
    id: row.id,
    taskKey: row.taskKey as AgentReportTaskKey,
    version: row.version,
    minutesPerResult: row.minutesPerResult,
    hourlyCost: row.hourlyCost,
    currency: row.currency as ManualBaselineCurrency,
    sample: row.sample,
    reason: row.reason,
    createdBy: row.createdBy,
    createdAt: iso(row.createdAt),
  };
}

/** Ultima versione del riferimento di ogni compito dell'azienda. */
export async function latestManualBaselines(db: Executor, organizationId: string): Promise<Map<string, ManualBaselineVersionRow>> {
  const rows = await db
    .selectDistinctOn([manualBaselineVersions.taskKey])
    .from(manualBaselineVersions)
    .where(eq(manualBaselineVersions.organizationId, organizationId))
    .orderBy(manualBaselineVersions.taskKey, desc(manualBaselineVersions.version));
  return new Map(rows.map((row) => [row.taskKey, row]));
}

/** Ultima versione del riferimento di un compito, oppure undefined (non dichiarato). */
export async function latestManualBaseline(db: Executor, organizationId: string, taskKey: string): Promise<ManualBaselineVersionRow | undefined> {
  const [row] = await db
    .select()
    .from(manualBaselineVersions)
    .where(and(eq(manualBaselineVersions.organizationId, organizationId), eq(manualBaselineVersions.taskKey, taskKey)))
    .orderBy(desc(manualBaselineVersions.version))
    .limit(1);
  return row;
}

/** Nuova versione (l'ultima + 1) con l'autore. Il database rifiuta valori fuori regola e versioni fuori fila. */
export async function insertManualBaselineVersion(
  db: Executor,
  input: {
    organizationId: string;
    userId: string;
    taskKey: string;
    version: number;
    minutesPerResult: number;
    hourlyCost: string | null;
    currency: string;
    sample: string;
    reason: string;
    now: Date;
  },
): Promise<ManualBaselineVersionRow> {
  const [row] = await db
    .insert(manualBaselineVersions)
    .values({
      organizationId: input.organizationId,
      taskKey: input.taskKey,
      version: input.version,
      minutesPerResult: input.minutesPerResult,
      hourlyCost: input.hourlyCost,
      currency: input.currency,
      sample: input.sample,
      reason: input.reason,
      createdBy: input.userId,
      createdAt: input.now.toISOString(),
    })
    .returning();
  if (!row) throw new Error('Versione del riferimento manuale non scritta');
  return row;
}

/** Versioni del riferimento di un compito, dalla più recente, a pagine. */
export async function listManualBaselineVersions(
  db: Executor,
  input: { organizationId: string; taskKey: string; limit: number; offset: number },
): Promise<{ rows: ManualBaselineVersionRow[]; total: number }> {
  const where = and(eq(manualBaselineVersions.organizationId, input.organizationId), eq(manualBaselineVersions.taskKey, input.taskKey));
  const rows = await db.select().from(manualBaselineVersions).where(where).orderBy(desc(manualBaselineVersions.version)).limit(input.limit).offset(input.offset);
  const [total] = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from manual_baseline_versions where organization_id = ${input.organizationId} and task_key = ${input.taskKey}`,
  );
  return { rows, total: Number(total?.n ?? 0) };
}

// ---------------------------------------------------------------------------------------------------------------
// Indicatori
// ---------------------------------------------------------------------------------------------------------------

type ReportCountRow = {
  task_key: string;
  manual: number;
  scheduled: number;
  completed: number;
  denied: number;
  failed: number;
  active: number;
  accepted: number;
  rework: number;
  rejected: number;
  verdicts_given: number;
};

type CallCostRow = {
  task_key: string;
  calls: number;
  charged: string;
  reserved: string;
  interrupted_calls: number;
  interrupted: string;
};

const indicatorsResponse = (value: AgentCostIndicators): AgentCostIndicatorsResponse => value;

/**
 * Indicatori del costo degli agenti per compito e del periodo (anno, o mese se indicato) nel fuso di Roma, per data di
 * richiesta del rapporto. Conteggi dei rapporti per origine ed esito, giudicati per ultimo giudizio, giudizi dati (ogni
 * versione, interventi del proprietario), chiamate distinte dei rapporti del periodo con l'addebitato (`cost_eur`) e il
 * prenotato ancora aperto (`reserved_eur` delle chiamate `started`), esclusi i confronti tra modelli; riferimento in
 * vigore oggi. Va chiamata dentro una transazione `repeatable read, read only`.
 */
export async function readAgentCostsIn(
  tx: Executor,
  input: { organizationId: string; year?: number | undefined; month?: number | undefined; now: Date },
): Promise<AgentCostResponse> {
  const { organizationId, now } = input;
  const currentYear = Number(romeDate(now).slice(0, 4));
  const year = input.year ?? currentYear;
  const month = input.month ?? null;
  const period = agentCostPeriod(year, month);
  const [fromYear, fromMonth] = period.from.split('-').map(Number) as [number, number];
  const [untilYear, untilMonth] = period.until.split('-').map(Number) as [number, number];
  const inPeriod = sql`r.organization_id = ${organizationId}
    and r.requested_at >= make_timestamptz(${fromYear}, ${fromMonth}, 1, 0, 0, 0, 'Europe/Rome')
    and r.requested_at < make_timestamptz(${untilYear}, ${untilMonth}, 1, 0, 0, 0, 'Europe/Rome')`;

  const counts = await tx.execute<ReportCountRow>(sql`
    with latest as (
      select distinct on (v.report_id) v.report_id, v.verdict
      from agent_report_verdicts v
      where v.organization_id = ${organizationId}
      order by v.report_id, v.version desc
    ), given as (
      select v.report_id, count(*)::int as n
      from agent_report_verdicts v
      where v.organization_id = ${organizationId}
      group by v.report_id
    )
    select r.task_key,
      count(*) filter (where r.origin = 'manual')::int as manual,
      count(*) filter (where r.origin = 'scheduled')::int as scheduled,
      count(*) filter (where r.status = 'completed')::int as completed,
      count(*) filter (where r.status = 'denied')::int as denied,
      count(*) filter (where r.status = 'failed')::int as failed,
      count(*) filter (where r.status in ('queued', 'running'))::int as active,
      count(*) filter (where r.status = 'completed' and l.verdict = 'accepted')::int as accepted,
      count(*) filter (where r.status = 'completed' and l.verdict = 'rework')::int as rework,
      count(*) filter (where r.status = 'completed' and l.verdict = 'rejected')::int as rejected,
      coalesce(sum(g.n), 0)::int as verdicts_given
    from agent_reports r
    left join latest l on l.report_id = r.id
    left join given g on g.report_id = r.id
    where ${inPeriod}
    group by r.task_key`);

  // Una chiamata conta una volta, anche se comparisse in due rapporti; i confronti tra modelli restano fuori.
  const costs = await tx.execute<CallCostRow>(sql`
    with calls as (
      select distinct r.task_key, c.id, c.cost_eur, c.reserved_eur, c.status, c.error_code
      from agent_reports r
      cross join lateral unnest(r.model_call_ids) as u(call_id)
      join model_calls c on c.organization_id = r.organization_id and c.id = u.call_id and c.agent_key <> 'benchmark'
      where ${inPeriod}
    )
    select task_key, count(*)::int as calls,
      coalesce(sum(cost_eur), 0)::numeric(18, 4)::text as charged,
      coalesce(sum(reserved_eur) filter (where status = 'started'), 0)::numeric(18, 4)::text as reserved,
      count(*) filter (where status = 'failed' and error_code = ${MODEL_CALL_INTERRUPTED_CODE})::int as interrupted_calls,
      coalesce(sum(cost_eur) filter (where status = 'failed' and error_code = ${MODEL_CALL_INTERRUPTED_CODE}), 0)::numeric(18, 4)::text
        as interrupted
    from calls
    group by task_key`);

  const baselines = await latestManualBaselines(tx, organizationId);
  const countByTask = new Map([...counts].map((row) => [row.task_key, row]));
  const costByTask = new Map([...costs].map((row) => [row.task_key, row]));

  const facts: AgentCostTaskFacts[] = AGENT_REPORT_TASK_KEYS.map((taskKey) => {
    const row = countByTask.get(taskKey);
    const cost = costByTask.get(taskKey);
    const baseline = baselines.get(taskKey);
    return {
      taskKey,
      requestedManual: Number(row?.manual ?? 0),
      requestedScheduled: Number(row?.scheduled ?? 0),
      completed: Number(row?.completed ?? 0),
      denied: Number(row?.denied ?? 0),
      failed: Number(row?.failed ?? 0),
      active: Number(row?.active ?? 0),
      accepted: Number(row?.accepted ?? 0),
      rework: Number(row?.rework ?? 0),
      rejected: Number(row?.rejected ?? 0),
      verdictsGiven: Number(row?.verdicts_given ?? 0),
      calls: Number(cost?.calls ?? 0),
      chargedEur: cost?.charged ?? '0.0000',
      reservedEur: cost?.reserved ?? '0.0000',
      interruptedCalls: Number(cost?.interrupted_calls ?? 0),
      interruptedEur: cost?.interrupted ?? '0.0000',
      baseline: baseline ? { minutesPerResult: baseline.minutesPerResult, hourlyCost: baseline.hourlyCost } : null,
    };
  });

  return {
    year,
    month,
    currentYear,
    period,
    computedAt: now.toISOString(),
    minSample: AGENT_COST_MIN_SAMPLE,
    tasks: facts.map((task) => {
      const baseline = baselines.get(task.taskKey);
      return {
        taskKey: task.taskKey as AgentReportTaskKey,
        ...indicatorsResponse(agentCostIndicators(task)),
        baseline: baseline ? manualBaselineResponse(baseline) : null,
      };
    }),
    total: indicatorsResponse(agentCostTotal(facts)),
  };
}
