import { type AgentReportSkipCode, type AgentReportTaskKey, isAgentReportTaskKey } from '@iconweave/contracts';
import { agentBudgetAllows, findModelTask, isAgentBudgetAgentKey, type ReportSchedule } from '@iconweave/core';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { AgentReportError, type AgentReportSend, requestAgentReport } from './agent-reports.js';
import { agentReportSchedules, agentReportScheduleTurns, agentReports, organizationControls } from './generated/schema.js';
import type { Database } from './index.js';
import { readAgentBudgetCheck } from './agent-budget.js';
import { agentReportMaxCost } from './agent-task-heartbeat.js';
import { budgetLimitsFromRow, latestModelBudget } from './model-budget.js';

// Pianificazione dei rapporti degli agenti (migrazione 0025), condivisa da API (lettura e modifica del proprietario) e
// worker (giro ogni minuto). Le versioni sono in sola aggiunta; il turno del giorno crea il rapporto con
// `requestAgentReport` (stessa funzione e stessa transazione dei rapporti chiesti a mano) oppure si segna saltato con il
// motivo, una riga per compito e giorno riscritta solo quando il motivo cambia.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'select' | 'insert' | 'update' | 'execute'>;

export type AgentReportScheduleRow = typeof agentReportSchedules.$inferSelect;
export type AgentReportScheduleTurnRow = typeof agentReportScheduleTurns.$inferSelect;

/** Riga della versione ⇒ regola pura (`report-schedule-rules` di core). */
export function reportScheduleOf(row: Pick<AgentReportScheduleRow, 'enabled' | 'runMinute' | 'weekdays'>): ReportSchedule {
  return { enabled: row.enabled, minute: row.runMinute, weekdays: [...row.weekdays] };
}

/** Ultima versione della pianificazione di un compito, oppure undefined (mai salvata: spenta). */
export async function latestReportSchedule(db: Executor, organizationId: string, taskKey: string): Promise<AgentReportScheduleRow | undefined> {
  const [row] = await db
    .select()
    .from(agentReportSchedules)
    .where(and(eq(agentReportSchedules.organizationId, organizationId), eq(agentReportSchedules.taskKey, taskKey)))
    .orderBy(desc(agentReportSchedules.version))
    .limit(1);
  return row;
}

/** Ultima versione per compito dell'azienda. */
export async function loadReportSchedules(db: Executor, organizationId: string): Promise<Map<AgentReportTaskKey, AgentReportScheduleRow>> {
  const rows = await db.execute<{ id: string }>(sql`
    select distinct on (task_key) id from agent_report_schedules
    where organization_id = ${organizationId}
    order by task_key, version desc`);
  const ids = [...rows].map((row) => row.id);
  const result = new Map<AgentReportTaskKey, AgentReportScheduleRow>();
  if (ids.length === 0) return result;
  const full = await db
    .select()
    .from(agentReportSchedules)
    .where(and(eq(agentReportSchedules.organizationId, organizationId), inArray(agentReportSchedules.id, ids)));
  for (const row of full) if (isAgentReportTaskKey(row.taskKey)) result.set(row.taskKey, row);
  return result;
}

/** Ultime versioni ACCESE di tutte le aziende (giro del worker): una lettura. */
export async function enabledReportSchedules(db: Executor): Promise<AgentReportScheduleRow[]> {
  const rows = await db.execute<{ id: string; organization_id: string }>(sql`
    select id, organization_id from (
      select distinct on (organization_id, task_key) id, organization_id, enabled from agent_report_schedules
      order by organization_id, task_key, version desc
    ) latest where enabled`);
  const list = [...rows];
  if (list.length === 0) return [];
  return db
    .select()
    .from(agentReportSchedules)
    .where(inArray(agentReportSchedules.id, list.map((row) => row.id)));
}

export interface InsertReportScheduleInput {
  organizationId: string;
  taskKey: AgentReportTaskKey;
  version: number;
  enabled: boolean;
  minute: number;
  weekdays: readonly number[];
  reason: string | null;
  userId: string;
  now: Date;
}

/** Versione nuova (il trigger vuole l'ultima + 1). */
export async function insertReportScheduleVersion(db: Executor, input: InsertReportScheduleInput): Promise<AgentReportScheduleRow> {
  const [row] = await db
    .insert(agentReportSchedules)
    .values({
      organizationId: input.organizationId,
      taskKey: input.taskKey,
      version: input.version,
      enabled: input.enabled,
      runMinute: input.minute,
      weekdays: [...input.weekdays],
      reason: input.reason,
      createdBy: input.userId,
      createdAt: input.now.toISOString(),
    })
    .returning();
  if (!row) throw new Error('Versione della pianificazione non salvata');
  return row;
}

/** Turno di un compito e giorno, oppure undefined. */
export async function loadScheduleTurn(
  db: Executor,
  input: { organizationId: string; taskKey: string; scheduledFor: string },
): Promise<AgentReportScheduleTurnRow | undefined> {
  const [row] = await db
    .select()
    .from(agentReportScheduleTurns)
    .where(
      and(
        eq(agentReportScheduleTurns.organizationId, input.organizationId),
        eq(agentReportScheduleTurns.taskKey, input.taskKey),
        eq(agentReportScheduleTurns.scheduledFor, input.scheduledFor),
      ),
    )
    .limit(1);
  return row;
}

/** Ultimo turno per compito dell'azienda, con lo stato del suo rapporto (se creato). */
export async function lastScheduleTurns(
  db: Executor,
  organizationId: string,
): Promise<
  Map<
    string,
    AgentReportScheduleTurnRow & {
      report: { id: string; status: string; outcomeCode: string | null; output: unknown } | null;
    }
  >
> {
  const rows = await db.execute<{ id: string }>(sql`
    select distinct on (task_key) id from agent_report_schedule_turns
    where organization_id = ${organizationId}
    order by task_key, scheduled_for desc`);
  const ids = [...rows].map((row) => row.id);
  const result = new Map<string, AgentReportScheduleTurnRow & { report: { id: string; status: string; outcomeCode: string | null; output: unknown } | null }>();
  if (ids.length === 0) return result;
  const full = await db
    .select({
      turn: agentReportScheduleTurns,
      reportId: agentReports.id,
      reportStatus: agentReports.status,
      reportOutcome: agentReports.outcomeCode,
      reportOutput: agentReports.output,
    })
    .from(agentReportScheduleTurns)
    .leftJoin(
      agentReports,
      and(eq(agentReports.organizationId, agentReportScheduleTurns.organizationId), eq(agentReports.id, agentReportScheduleTurns.reportId)),
    )
    .where(and(eq(agentReportScheduleTurns.organizationId, organizationId), inArray(agentReportScheduleTurns.id, ids)));
  for (const row of full) {
    result.set(row.turn.taskKey, {
      ...row.turn,
      report: row.reportId
        ? { id: row.reportId, status: row.reportStatus as string, outcomeCode: row.reportOutcome, output: row.reportOutput }
        : null,
    });
  }
  return result;
}

/** Esito di un turno dovuto. */
export type ScheduledTurnResult =
  | { status: 'created'; reportId: string }
  /** `changed`: la riga del turno è stata scritta adesso (motivo nuovo); false se il motivo era già quello. */
  | { status: 'skipped'; code: AgentReportSkipCode; changed: boolean }
  /** Il rapporto del giorno esiste già (un altro worker, un riavvio): niente da fare. */
  | { status: 'already' }
  /** La pianificazione letta non è più quella in uso: si rilegge al prossimo giro. */
  | { status: 'changed' };

/**
 * Turno dovuto di un compito (il giorno lo dice la regola pura `dueScheduleDate`): crea il rapporto pianificato con
 * `requestAgentReport` (riga, turno e lavoro nella stessa transazione), oppure segna il turno saltato con il motivo:
 * arresto di emergenza attivo, tetto di spesa assente, rapporto dello stesso compito in coda o in corso, agente non
 * registrato. Ripetibile: due giri (o due worker) sullo stesso turno creano al più un rapporto (indice unico).
 */
export async function runScheduledReportTurn(
  db: Database,
  send: AgentReportSend,
  input: { schedule: AgentReportScheduleRow; scheduledFor: string; now: Date },
): Promise<ScheduledTurnResult> {
  const { schedule, scheduledFor, now } = input;
  const { organizationId, taskKey } = schedule;
  const existing = await loadScheduleTurn(db, { organizationId, taskKey, scheduledFor });
  if (existing?.status === 'created') return { status: 'already' };
  const [control] = await db
    .select({ active: organizationControls.emergencyStopActive })
    .from(organizationControls)
    .where(eq(organizationControls.organizationId, organizationId))
    .limit(1);
  if (control?.active) return skipTurn(db, { schedule, scheduledFor, now, code: 'EMERGENCY_STOP' });
  const budgetRow = await latestModelBudget(db, organizationId);
  if (!budgetRow) return skipTurn(db, { schedule, scheduledFor, now, code: 'BUDGET_NOT_SET' });
  // Tetto mensile dell'agente del compito (puntata 86): se il costo massimo del rapporto non ci sta più (o il tetto è
  // zero), il turno salta col motivo invece di chiamare. Costo non calcolabile ⇒ si controlla con zero (la porta dei
  // modelli decide comunque al momento della chiamata).
  const agentKey = findModelTask(taskKey)?.agentKey;
  if (isAgentBudgetAgentKey(agentKey) && isAgentReportTaskKey(taskKey)) {
    const check = await readAgentBudgetCheck(db, { organizationId, agentKey, now });
    if (check && check.limitEur !== null) {
      const cost = await agentReportMaxCost(db, { organizationId, agentKey, taskKey, limits: budgetLimitsFromRow(budgetRow) });
      const reservation = cost.state === 'ok' && cost.cost?.ok ? cost.cost.reservationEur : 0n;
      if (!agentBudgetAllows(check, reservation)) return skipTurn(db, { schedule, scheduledFor, now, code: 'AGENT_BUDGET_REACHED' });
    }
  }
  try {
    const row = await requestAgentReport(db, send, { organizationId, taskKey, now, origin: 'scheduled', scheduledFor, scheduleId: schedule.id });
    return { status: 'created', reportId: row.id };
  } catch (error) {
    if (!(error instanceof AgentReportError)) throw error;
    switch (error.code) {
      case 'AGENT_REPORT_PENDING':
        return skipTurn(db, { schedule, scheduledFor, now, code: 'REPORT_PENDING' });
      case 'AGENT_REPORT_AGENT_MISSING':
        return skipTurn(db, { schedule, scheduledFor, now, code: 'AGENT_MISSING' });
      case 'AGENT_REPORT_NOTHING_TO_REVIEW':
        return skipTurn(db, { schedule, scheduledFor, now, code: 'NOTHING_TO_REVIEW' });
      case 'AGENT_REPORT_ALREADY_SCHEDULED':
        return { status: 'already' };
      case 'AGENT_REPORT_SCHEDULE_CHANGED':
        return { status: 'changed' };
      default:
        throw error;
    }
  }
}

/**
 * Turno saltato: una riga per compito e giorno. Nasce al primo salto; poi si riscrive solo se il motivo (o la versione
 * della pianificazione) cambia; mai dopo che il turno è stato creato.
 */
async function skipTurn(
  db: Database,
  input: { schedule: AgentReportScheduleRow; scheduledFor: string; now: Date; code: AgentReportSkipCode },
): Promise<ScheduledTurnResult> {
  const nowIso = input.now.toISOString();
  const written = await db
    .insert(agentReportScheduleTurns)
    .values({
      organizationId: input.schedule.organizationId,
      taskKey: input.schedule.taskKey,
      scheduledFor: input.scheduledFor,
      scheduleId: input.schedule.id,
      status: 'skipped',
      skipCode: input.code,
      firstAt: nowIso,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: [agentReportScheduleTurns.organizationId, agentReportScheduleTurns.taskKey, agentReportScheduleTurns.scheduledFor],
      set: { skipCode: input.code, scheduleId: input.schedule.id, updatedAt: nowIso },
      setWhere: sql`${agentReportScheduleTurns.status} = 'skipped' and (${agentReportScheduleTurns.skipCode} is distinct from ${input.code}
        or ${agentReportScheduleTurns.scheduleId} is distinct from ${input.schedule.id}::uuid)`,
    })
    .returning({ id: agentReportScheduleTurns.id });
  return { status: 'skipped', code: input.code, changed: written.length > 0 };
}
