import { Inject, Injectable } from '@nestjs/common';
import {
  SCHEDULABLE_REPORT_TASK_KEYS,
  type AgentReportSchedulePreviewQuery,
  type AgentReportSchedulePreviewResponse,
  type AgentReportScheduleResponse,
  type AgentReportSchedulesResponse,
  type AgentReportScheduleUpdate,
  type SchedulableReportTaskKey,
  isAgentReportScheduleTask,
  PROPOSED_REPORT_SCHEDULES,
} from '@iconweave/contracts';
import { dueScheduleDate, findModelTask, REPORT_SCHEDULE_WINDOW_MINUTES, type ReportSchedule } from '@iconweave/core';
import {
  agentReportLockKey,
  type AgentReportScheduleRow,
  insertReportScheduleVersion,
  lastScheduleTurns,
  latestReportSchedule,
  loadReportSchedules,
  reportScheduleOf,
  schema,
  sql,
} from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { DatabaseService } from '../database/database.service.js';
import {
  minuteOfTime,
  nextRunOf,
  scheduleBlockers,
  scheduleEstimate,
  scheduleModel,
  scheduleTurnOf,
  timeOfMinute,
} from './agent-report-schedule-view.js';
import { AgentReportsService } from './agent-reports.service.js';

const SCHEDULE_NOT_FOUND = 'Pianificazione non prevista per questo compito.';

const scheduleDetails = (row: AgentReportScheduleRow | undefined) =>
  row ? { version: row.version, enabled: row.enabled, time: timeOfMinute(row.runMinute), weekdays: [...row.weekdays] } : null;

/**
 * Pianificazione dei rapporti degli agenti, vista e cambiata dal proprietario: una versione nuova a ogni salvataggio
 * (sola aggiunta), compare-and-set sulla versione, audit `agent_report_schedule_changed` nella stessa transazione,
 * sotto lo stesso lock consultivo delle richieste di rapporto del compito. Accendere richiede un tetto di spesa,
 * l'agente registrato e un modello assegnato. Prossima esecuzione e stima del mese vengono dalle regole pure, la stima
 * dal costo massimo della verifica preventiva: solo informazione, nulla si prenota qui.
 */
@Injectable()
export class AgentReportSchedulesService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AgentReportsService) private readonly reports: AgentReportsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async list(owner: OwnerContext): Promise<AgentReportSchedulesResponse> {
    const now = this.clock.now();
    const [schedules, turns] = await Promise.all([
      loadReportSchedules(this.db, owner.organizationId),
      lastScheduleTurns(this.db, owner.organizationId),
    ]);
    const items: AgentReportScheduleResponse[] = [];
    let budgetConfigured = false;
    for (const taskKey of SCHEDULABLE_REPORT_TASK_KEYS) {
      const preflight = await this.reports.preflight(owner, taskKey);
      budgetConfigured = preflight.budget.configured;
      const row = schedules.get(taskKey);
      const turn = turns.get(taskKey);
      items.push(this.response(taskKey, row, turn ? scheduleTurnOf(turn) : null, preflight, now));
    }
    return { items, now: now.toISOString(), budgetConfigured };
  }

  async preview(owner: OwnerContext, taskKey: string, query: AgentReportSchedulePreviewQuery): Promise<AgentReportSchedulePreviewResponse> {
    if (!isAgentReportScheduleTask(taskKey)) throw notFound(SCHEDULE_NOT_FOUND);
    const now = this.clock.now();
    const preflight = await this.reports.preflight(owner, taskKey);
    const schedule: ReportSchedule = { enabled: true, minute: minuteOfTime(query.time), weekdays: query.weekdays };
    const { enableBlockers, warnings } = scheduleBlockers(preflight);
    return {
      taskKey,
      time: query.time,
      weekdays: [...query.weekdays],
      nextRun: query.weekdays.length > 0 ? nextRunOf(now, schedule) : null,
      estimate: scheduleEstimate(now, query.weekdays.length > 0 ? schedule : { ...schedule, enabled: false }, preflight.budget.maxCostEur),
      model: scheduleModel(preflight),
      enableBlockers,
      warnings,
    };
  }

  async update(owner: OwnerContext, taskKey: string, body: AgentReportScheduleUpdate): Promise<AgentReportScheduleResponse> {
    if (!isAgentReportScheduleTask(taskKey)) throw notFound(SCHEDULE_NOT_FOUND);
    const { organizationId } = owner;
    if (body.enabled) {
      // Fuori dalla transazione: la verifica preventiva legge soltanto; il turno ricontrolla comunque tetto e agente.
      const { enableBlockers } = scheduleBlockers(await this.reports.preflight(owner, taskKey));
      if (enableBlockers.length > 0) {
        throw new DomainError(
          'AGENT_REPORT_SCHEDULE_BLOCKED',
          'La pianificazione non si accende adesso: manca il tetto di spesa, l’agente o il modello assegnato.',
          'enabled',
          undefined,
          undefined,
          { blockers: enableBlockers },
        );
      }
    }
    const now = this.clock.now();
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${agentReportLockKey(organizationId, taskKey)}))`);
      const current = await latestReportSchedule(tx, organizationId, taskKey);
      const version = current?.version ?? 0;
      if (version !== body.expectedVersion) {
        throw new DomainError(
          'AGENT_REPORT_SCHEDULE_VERSION_CONFLICT',
          `La pianificazione è alla versione ${version}, non ${body.expectedVersion}: rileggila prima di salvare.`,
          'expectedVersion',
          undefined,
          undefined,
          { currentVersion: version },
        );
      }
      const row = await insertReportScheduleVersion(tx, {
        organizationId,
        taskKey,
        version: version + 1,
        enabled: body.enabled,
        minute: minuteOfTime(body.time),
        weekdays: body.weekdays,
        reason: body.reason,
        userId: owner.userId,
        now,
      });
      await tx.insert(schema.auditEvents).values({
        organizationId,
        kind: 'agent_report_schedule_changed',
        actorKind: 'owner',
        actorUserId: owner.userId,
        reason: body.reason,
        details: { taskKey, scheduleId: row.id, before: scheduleDetails(current), after: scheduleDetails(row) },
      });
    });
    const list = await this.list(owner);
    const item = list.items.find((i) => i.taskKey === taskKey);
    if (!item) throw notFound(SCHEDULE_NOT_FOUND);
    return item;
  }

  private response(
    taskKey: SchedulableReportTaskKey,
    row: AgentReportScheduleRow | undefined,
    lastTurn: AgentReportScheduleResponse['lastTurn'],
    preflight: Awaited<ReturnType<AgentReportsService['preflight']>>,
    now: Date,
  ): AgentReportScheduleResponse {
    const task = findModelTask(taskKey);
    const proposed = PROPOSED_REPORT_SCHEDULES[taskKey];
    const schedule: ReportSchedule = row ? reportScheduleOf(row) : { enabled: false, minute: minuteOfTime(proposed.time), weekdays: [] };
    const { enableBlockers, warnings } = scheduleBlockers(preflight);
    return {
      taskKey,
      taskLabel: task?.label ?? taskKey,
      agentKey: preflight.agentKey,
      version: row?.version ?? 0,
      enabled: row?.enabled ?? false,
      time: row ? timeOfMinute(row.runMinute) : null,
      weekdays: row ? [...row.weekdays] : [],
      reason: row?.reason ?? null,
      createdBy: row?.createdBy ?? null,
      createdAt: row ? new Date(row.createdAt).toISOString() : null,
      proposed: { enabled: proposed.enabled, time: proposed.time, weekdays: [...proposed.weekdays] },
      windowMinutes: REPORT_SCHEDULE_WINDOW_MINUTES,
      timeZone: 'Europe/Rome',
      nextRun: nextRunOf(now, schedule),
      dueNow: dueScheduleDate(now, schedule),
      lastTurn,
      estimate: scheduleEstimate(now, schedule, preflight.budget.maxCostEur),
      model: scheduleModel(preflight),
      canEnable: enableBlockers.length === 0,
      enableBlockers,
      warnings,
    };
  }
}
