import { Inject, Injectable } from '@nestjs/common';
import {
  AGENT_REPORT_NOT_COMPLETED,
  AGENT_REPORT_TASK_KEYS,
  AGENT_REPORT_VERDICT_VERSION_CONFLICT,
  type AgentCostQuery,
  type AgentCostResponse,
  type AgentReportResponse,
  type AgentReportVerdictUpdateRequest,
  isAgentReportTaskKey,
  type ListResponse,
  MANUAL_BASELINE_INVALID,
  MANUAL_BASELINE_VERSION_CONFLICT,
  type ManualBaselinesResponse,
  type ManualBaselineState,
  type ManualBaselineUpdateRequest,
  type ManualBaselineVersionResponse,
  type ManualBaselineVersionsQuery,
} from '@iconweave/contracts';
import { checkManualBaseline } from '@iconweave/core';
import {
  AGENT_COST_READ_TRANSACTION,
  and,
  eq,
  insertAgentReportVerdict,
  insertManualBaselineVersion,
  latestManualBaseline,
  latestManualBaselines,
  listAgentReportVerdicts,
  listManualBaselineVersions,
  lockAgentReportVerdict,
  lockManualBaseline,
  type ManualBaselineVersionRow,
  manualBaselineResponse,
  readAgentCostsIn,
  schema,
} from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { AgentReportsService } from './agent-reports.service.js';

const { agentReports, auditEvents } = schema;

const REPORT_NOT_FOUND = 'Rapporto non trovato.';
const TASK_NOT_FOUND = 'Compito non trovato: il riferimento manuale vale solo per i compiti dei rapporti.';
const NOT_COMPLETED = 'Si giudica solo un rapporto completato: questo non ha un testo da giudicare.';

const baselineState = (taskKey: ManualBaselineState['taskKey'], row: ManualBaselineVersionRow | undefined): ManualBaselineState => ({
  taskKey,
  current: row ? manualBaselineResponse(row) : null,
  version: row?.version ?? 0,
});

/**
 * Costo dei risultati degli agenti (migrazione 0041; baseline sezione 26). Due atti del proprietario, a versioni in
 * sola aggiunta con il compare-and-set sulla versione e l'audit nella stessa transazione: il giudizio su un rapporto
 * completato (`agent_report_verdict`) e il riferimento manuale di un compito (`manual_baseline_changed`, motivo
 * obbligatorio). Non sono azioni degli agenti: niente Governor né registro. Gli indicatori li calcolano le regole pure di
 * core dentro `readAgentCostsIn` (una transazione `repeatable read, read only`), mai salvati.
 */
@Injectable()
export class AgentCostService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AgentReportsService) private readonly reports: AgentReportsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /**
   * Nuovo giudizio: rapporto dell'azienda (altrimenti 404) e completato (altrimenti 409 `AGENT_REPORT_NOT_COMPLETED`),
   * versione letta sotto il lock del rapporto, versione sbagliata ⇒ 409 su `expectedVersion`; audit con la nota come
   * motivo, il prima e il dopo. Risponde con la scheda del rapporto.
   */
  async verdict(owner: OwnerContext, id: string, body: AgentReportVerdictUpdateRequest): Promise<AgentReportResponse> {
    if (!isUuid(id)) throw notFound(REPORT_NOT_FOUND);
    const { organizationId } = owner;
    const now = this.clock.now();
    await this.db.transaction(async (tx) => {
      const [report] = await tx
        .select({ id: agentReports.id, status: agentReports.status, taskKey: agentReports.taskKey })
        .from(agentReports)
        .where(and(eq(agentReports.organizationId, organizationId), eq(agentReports.id, id)))
        .for('share');
      if (!report) throw notFound(REPORT_NOT_FOUND);
      if (report.status !== 'completed') {
        throw new DomainError(AGENT_REPORT_NOT_COMPLETED, NOT_COMPLETED, undefined, undefined, undefined, { status: report.status });
      }
      await lockAgentReportVerdict(tx, organizationId, id);
      const [latest] = await listAgentReportVerdicts(tx, organizationId, id, 1);
      const version = latest?.version ?? 0;
      if (version !== body.expectedVersion) {
        throw new DomainError(
          AGENT_REPORT_VERDICT_VERSION_CONFLICT,
          `Il giudizio di questo rapporto è alla versione ${version}, non ${body.expectedVersion}: rileggilo prima di salvare.`,
          'expectedVersion',
          undefined,
          undefined,
          { currentVersion: version },
        );
      }
      const row = await insertAgentReportVerdict(tx, {
        organizationId,
        reportId: id,
        userId: owner.userId,
        version: version + 1,
        verdict: body.verdict,
        note: body.note,
        now,
      });
      await tx.insert(auditEvents).values({
        organizationId,
        kind: 'agent_report_verdict',
        actorKind: 'owner',
        actorUserId: owner.userId,
        reason: body.note,
        details: {
          reportId: id,
          taskKey: report.taskKey,
          verdictId: row.id,
          version: row.version,
          before: latest ? latest.verdict : null,
          after: row.verdict,
        },
      });
    });
    return this.reports.get(owner, id);
  }

  async baselines(owner: OwnerContext): Promise<ManualBaselinesResponse> {
    const latest = await latestManualBaselines(this.db, owner.organizationId);
    return { items: AGENT_REPORT_TASK_KEYS.map((taskKey) => baselineState(taskKey, latest.get(taskKey))) };
  }

  /**
   * Nuova versione del riferimento di un compito: compito dei rapporti (altrimenti 404), valori controllati con
   * `checkManualBaseline` (422 `MANUAL_BASELINE_INVALID` col campo), versione letta sotto il lock del compito, versione
   * sbagliata ⇒ 409 `MANUAL_BASELINE_VERSION_CONFLICT` su `expectedVersion`; audit con il motivo nella stessa transazione.
   */
  async updateBaseline(owner: OwnerContext, taskKey: string, body: ManualBaselineUpdateRequest): Promise<ManualBaselineState> {
    if (!isAgentReportTaskKey(taskKey)) throw notFound(TASK_NOT_FOUND);
    const checked = checkManualBaseline(body);
    if (!checked.ok) throw new DomainError(MANUAL_BASELINE_INVALID, checked.message, checked.field);
    const { organizationId } = owner;
    const now = this.clock.now();
    const row = await this.db.transaction(async (tx) => {
      await lockManualBaseline(tx, organizationId, taskKey);
      const current = await latestManualBaseline(tx, organizationId, taskKey);
      const version = current?.version ?? 0;
      if (version !== body.expectedVersion) {
        throw new DomainError(
          MANUAL_BASELINE_VERSION_CONFLICT,
          `Il riferimento manuale di questo compito è alla versione ${version}, non ${body.expectedVersion}: rileggilo prima di salvare.`,
          'expectedVersion',
          undefined,
          undefined,
          { currentVersion: version },
        );
      }
      const inserted = await insertManualBaselineVersion(tx, {
        organizationId,
        userId: owner.userId,
        taskKey,
        version: version + 1,
        minutesPerResult: body.minutesPerResult,
        hourlyCost: body.hourlyCost,
        currency: body.currency,
        sample: body.sample,
        reason: body.reason,
        now,
      });
      const figures = (value: ManualBaselineVersionRow) => ({
        minutesPerResult: value.minutesPerResult,
        hourlyCost: value.hourlyCost,
        currency: value.currency,
        sample: value.sample,
      });
      await tx.insert(auditEvents).values({
        organizationId,
        kind: 'manual_baseline_changed',
        actorKind: 'owner',
        actorUserId: owner.userId,
        reason: body.reason,
        details: { taskKey, manualBaselineVersionId: inserted.id, version: inserted.version, before: current ? figures(current) : null, after: figures(inserted) },
      });
      return inserted;
    });
    return baselineState(taskKey, row);
  }

  async baselineVersions(owner: OwnerContext, taskKey: string, query: ManualBaselineVersionsQuery): Promise<ListResponse<ManualBaselineVersionResponse>> {
    if (!isAgentReportTaskKey(taskKey)) throw notFound(TASK_NOT_FOUND);
    const { rows, total } = await listManualBaselineVersions(this.db, {
      organizationId: owner.organizationId,
      taskKey,
      limit: query.limit,
      offset: query.offset,
    });
    return { items: rows.map(manualBaselineResponse), total, limit: query.limit, offset: query.offset };
  }

  costs(owner: OwnerContext, query: AgentCostQuery): Promise<AgentCostResponse> {
    const now = this.clock.now();
    return this.db.transaction(
      (tx) => readAgentCostsIn(tx, { organizationId: owner.organizationId, year: query.year, month: query.month, now }),
      AGENT_COST_READ_TRANSACTION,
    );
  }
}
