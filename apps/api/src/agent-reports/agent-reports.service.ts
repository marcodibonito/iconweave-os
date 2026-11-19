import { Inject, Injectable } from '@nestjs/common';
import {
  AGENT_REPORT_MESSAGE_COUNT,
  AGENT_REPORT_QUEUED_EXPIRY_SECONDS,
  AGENT_REPORT_TASKS,
  type AgentReportDataGroup,
  type AgentReportCreateRequest,
  type AgentReportListItem,
  type AgentReportListQuery,
  type AgentReportPreflightCandidate,
  type AgentReportPreflightResponse,
  type AgentReportResponse,
  entryConnectionState,
  isAgentReportTaskKey,
  type ListResponse,
  reportSubjectKind,
  type ModelCandidateRejection,
  type ModelDataRegion,
  type ModelDenyCodeValue,
  type ModelPriceCurrencyValue,
} from '@iconweave/contracts';
import {
  ALLOWED_REGIONS,
  budgetRemaining,
  decideBudget,
  decideModelCall,
  findModelTask,
  formatEurAmount,
  maxCallCostEur,
  modelRegion,
} from '@iconweave/core';
import {
  AgentReportError,
  type AgentReportRow,
  and,
  budgetLimitsFromRow,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  LeadQualificationSubjectMissing,
  latestModelBudget,
  loadModelCallFacts,
  loadModelProviderStatus,
  type ModelCatalogEntryRow,
  or,
  readLeadQualificationFacts,
  readModelBudgetUsage,
  requestAgentReport,
  schema,
} from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { isoOrNull, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { QueueService } from '../imports/queue.service.js';
import { formatPrice, routeConnections } from '../models/model-view.js';
import { modelEntryOf, preflightBlockers, routeStateOf, toListItem, toReportResponse, willUseOf } from './agent-report-view.js';

const { agentReports, agents, modelCatalogEntries: catalog } = schema;

const REPORT_NOT_FOUND = 'Rapporto non trovato.';
const TASK_NOT_ALLOWED =
  'Per questo compito non si chiede un rapporto: oggi solo il briefing del mattino del CEO (ceo.briefing), il rapporto tecnico del CTO (cto.system_report) e la qualificazione di un lead del CMO (cmo.lead_qualification).';
const LEAD_NOT_FOUND = 'Lead non trovato.';
const SUBJECT_REQUIRED = 'Per la qualificazione serve il lead (leadId).';
const SUBJECT_NOT_ALLOWED = 'Questo compito non riguarda un lead: leadId non si indica.';

/** Il lead del compito: obbligatorio per i compiti con un soggetto, vietato per gli altri. */
function subjectOf(taskKey: Parameters<typeof reportSubjectKind>[0], leadId: string | undefined): string | null {
  const kind = reportSubjectKind(taskKey);
  if (kind === 'lead' && !leadId) throw new DomainError('AGENT_REPORT_SUBJECT_REQUIRED', SUBJECT_REQUIRED, 'leadId');
  if (kind === null && leadId) throw new DomainError('AGENT_REPORT_SUBJECT_NOT_ALLOWED', SUBJECT_NOT_ALLOWED, 'leadId');
  return kind === 'lead' ? (leadId ?? null) : null;
}

/**
 * Rapporti degli agenti visti dal proprietario: richiesta (riga `queued` e lavoro pg-boss nella stessa transazione),
 * elenco, scheda con i dati inviati esatti e il rapporto, e la verifica preventiva che dice chi lo scriverebbe e se
 * partirebbe. L'API non chiama mai un modello: lo fa il worker, dalla porta d'ingresso dei modelli.
 */
@Injectable()
export class AgentReportsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(QueueService) private readonly queue: QueueService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async request(owner: OwnerContext, body: AgentReportCreateRequest): Promise<AgentReportResponse> {
    if (!isAgentReportTaskKey(body.taskKey)) throw new DomainError('AGENT_REPORT_TASK_NOT_ALLOWED', TASK_NOT_ALLOWED, 'taskKey');
    const send = await this.queue.readyAgentReports();
    let row: AgentReportRow;
    try {
      row = await requestAgentReport(this.db, send, {
        organizationId: owner.organizationId,
        userId: owner.userId,
        taskKey: body.taskKey,
        leadId: subjectOf(body.taskKey, body.leadId),
        now: this.clock.now(),
      });
    } catch (error) {
      if (error instanceof AgentReportError) {
        if (error.code === 'AGENT_REPORT_PENDING') {
          throw new DomainError(error.code, error.message, undefined, undefined, undefined, { reportId: error.reportId });
        }
        if (error.code === 'AGENT_REPORT_SUBJECT_NOT_FOUND') throw new DomainError(error.code, LEAD_NOT_FOUND, 'leadId');
        if (error.code === 'AGENT_REPORT_SUBJECT_REQUIRED' || error.code === 'AGENT_REPORT_SUBJECT_NOT_ALLOWED') {
          throw new DomainError(error.code, error.message, 'leadId');
        }
        throw new DomainError(error.code, error.message, 'taskKey');
      }
      throw error;
    }
    return this.respond(row);
  }

  private async agentKeys(organizationId: string): Promise<Map<string, string>> {
    const rows = await this.db.select({ id: agents.id, key: agents.key }).from(agents).where(eq(agents.organizationId, organizationId));
    return new Map(rows.map((row) => [row.id, row.key]));
  }

  private async entries(organizationId: string, ids: readonly (string | null)[]): Promise<Map<string, ModelCatalogEntryRow>> {
    const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
    if (wanted.length === 0) return new Map();
    const rows = await this.db
      .select()
      .from(catalog)
      .where(and(eq(catalog.organizationId, organizationId), inArray(catalog.id, wanted)));
    return new Map(rows.map((row) => [row.id, row]));
  }

  private async respond(row: AgentReportRow): Promise<AgentReportResponse> {
    const [keys, entries] = await Promise.all([this.agentKeys(row.organizationId), this.entries(row.organizationId, [row.modelEntryId])]);
    return toReportResponse(row, keys.get(row.agentId) ?? '?', row.modelEntryId ? (entries.get(row.modelEntryId) ?? null) : null);
  }

  async list(owner: OwnerContext, query: AgentReportListQuery): Promise<ListResponse<AgentReportListItem>> {
    const where = and(
      eq(agentReports.organizationId, owner.organizationId),
      query.taskKey ? eq(agentReports.taskKey, query.taskKey) : undefined,
      query.status ? eq(agentReports.status, query.status) : undefined,
      query.origin ? eq(agentReports.origin, query.origin) : undefined,
      query.leadId ? eq(agentReports.leadId, query.leadId) : undefined,
    );
    const [rows, [total], keys] = await Promise.all([
      this.db
        .select()
        .from(agentReports)
        .where(where)
        .orderBy(desc(agentReports.requestedAt), desc(agentReports.id))
        .limit(query.limit)
        .offset(query.offset),
      this.db.select({ n: count() }).from(agentReports).where(where),
      this.agentKeys(owner.organizationId),
    ]);
    const entries = await this.entries(
      owner.organizationId,
      rows.map((row) => row.modelEntryId),
    );
    return {
      items: rows.map((row) => toListItem(row, keys.get(row.agentId) ?? '?', row.modelEntryId ? (entries.get(row.modelEntryId) ?? null) : null)),
      total: total?.n ?? 0,
      limit: query.limit,
      offset: query.offset,
    };
  }

  async get(owner: OwnerContext, id: string): Promise<AgentReportResponse> {
    if (!isUuid(id)) throw notFound(REPORT_NOT_FOUND);
    const [row] = await this.db
      .select()
      .from(agentReports)
      .where(and(eq(agentReports.organizationId, owner.organizationId), eq(agentReports.id, id)))
      .limit(1);
    if (!row) throw notFound(REPORT_NOT_FOUND);
    return this.respond(row);
  }

  /**
   * Prima di partire: chi lo scriverebbe e dove, se partirebbe e, se no, perché. Stesse letture e stessa decisione
   * della porta d'ingresso (`loadModelCallFacts`, `decideModelCall`); i dati del rapporto non si leggono qui.
   */
  async preflight(owner: OwnerContext, taskKey: string, leadIdParam?: string): Promise<AgentReportPreflightResponse> {
    const task = isAgentReportTaskKey(taskKey) ? findModelTask(taskKey) : null;
    if (!isAgentReportTaskKey(taskKey) || !task) throw new DomainError('AGENT_REPORT_TASK_NOT_ALLOWED', TASK_NOT_ALLOWED, 'taskKey');
    const leadId = subjectOf(taskKey, leadIdParam);
    const { organizationId } = owner;
    const now = this.clock.now();
    const queuedLimit = new Date(now.getTime() - AGENT_REPORT_QUEUED_EXPIRY_SECONDS * 1000).toISOString();
    // Dati del soggetto: letti con la stessa funzione del worker (transazione di sola lettura, forma chiusa), per
    // mostrarli prima di chiedere. Lead di un'altra azienda o inesistente ⇒ 404.
    let subjectFacts: Record<string, unknown> | null = null;
    if (leadId !== null) {
      try {
        subjectFacts = AGENT_REPORT_TASKS[taskKey].factsSchema.parse(
          await readLeadQualificationFacts(this.db, { organizationId, leadId, now }),
        ) as Record<string, unknown>;
      } catch (error) {
        if (error instanceof LeadQualificationSubjectMissing) throw notFound(LEAD_NOT_FOUND);
        throw error;
      }
    }
    const [facts, statusRows, budgetRow, usage, [pendingRow]] = await Promise.all([
      loadModelCallFacts(this.db, { organizationId, agentKey: task.agentKey, now }),
      loadModelProviderStatus(this.db, organizationId),
      latestModelBudget(this.db, organizationId),
      readModelBudgetUsage(this.db, { organizationId, now }),
      // Rapporto in corso, come lo vedrebbe la richiesta: quelli rimasti a metà (lease o coda scaduti) non contano,
      // perché la richiesta li chiude prima di accodare.
      this.db
        .select({ id: agentReports.id, status: agentReports.status, requestedAt: agentReports.requestedAt })
        .from(agentReports)
        .where(
          and(
            eq(agentReports.organizationId, organizationId),
            eq(agentReports.taskKey, taskKey),
            leadId === null ? isNull(agentReports.leadId) : eq(agentReports.leadId, leadId),
            or(
              and(eq(agentReports.status, 'running'), gte(agentReports.leaseUntil, now.toISOString())),
              and(eq(agentReports.status, 'queued'), gte(agentReports.requestedAt, queuedLimit)),
            ),
          ),
        )
        .limit(1),
    ]);
    const routes = routeConnections(statusRows, isoOrNull);
    const assignment = facts.assignment;
    const base = {
      agentKey: task.agentKey,
      taskKey,
      assignment,
      entries: facts.entries,
      overrides: facts.overrides,
      now,
    };
    const real = decideModelCall({ ...base, emergencyStopActive: facts.emergencyStopActive, agent: facts.agent });
    // Senza arresto: che cosa resterebbe da sistemare anche dopo la ripresa, e quale voce verrebbe usata.
    const probe = decideModelCall({ ...base, emergencyStopActive: false, agent: facts.agent });
    const entryRows = await this.entries(organizationId, assignment ? [assignment.primaryEntryId, assignment.fallbackEntryId] : []);

    const slots = assignment
      ? [
          { role: 'primary' as const, entryId: assignment.primaryEntryId },
          ...(assignment.fallbackEntryId && assignment.fallbackEntryId !== assignment.primaryEntryId
            ? [{ role: 'fallback' as const, entryId: assignment.fallbackEntryId }]
            : []),
        ]
      : [];
    // Tetto di spesa: stima massima del compito (richiesta più grande ammessa dal worker, token d'uscita del compito)
    // e decisione pura con l'impegnato di adesso, come farebbe la prenotazione della porta d'ingresso.
    const limits = budgetRow ? budgetLimitsFromRow(budgetRow) : null;
    const spec = AGENT_REPORT_TASKS[taskKey];
    const committed = { month: usage.month.committed, day: usage.day.committed };
    const budgetOf = (row: ModelCatalogEntryRow): AgentReportPreflightCandidate['budget'] => {
      if (!limits) return { maxCostEur: null, allowed: false, denyCode: 'BUDGET_NOT_SET' };
      const cost = maxCallCostEur(
        { route: row.route, inputPricePerMTok: row.inputPricePerMtok, outputPricePerMTok: row.outputPricePerMtok, priceCurrency: row.priceCurrency },
        { inputBytes: spec.maxInputBytes, messageCount: AGENT_REPORT_MESSAGE_COUNT, maxOutputTokens: spec.maxOutputTokens },
        limits.usdEurRate,
      );
      const decision = decideBudget({ limits, cost, committed });
      return {
        maxCostEur: cost.ok ? formatEurAmount(cost.reservationEur) : null,
        allowed: decision.allowed,
        denyCode: decision.allowed ? null : decision.code,
      };
    };
    const candidates: AgentReportPreflightCandidate[] = slots.map(({ role, entryId }) => {
      const row = entryRows.get(entryId) ?? null;
      const entry = row ? modelEntryOf(row) : null;
      const connection = entryConnectionState(
        { route: row?.route ?? '', endpoint: entry?.endpoint ?? null },
        row ? routes.find((r) => r.route === row.route) : null,
      );
      const chosen = probe.allowed ? probe.candidates.find((c) => c.role === role) : undefined;
      const rejected = probe.rejected.find((r) => r.role === role);
      const region = (chosen?.region ?? rejected?.region ?? (row ? modelRegion(row.route, row.modelId, row.routeConfig) : null)) as ModelDataRegion | null;
      return {
        role,
        entry:
          row && entry
            ? {
                ...entry,
                active: row.active,
                inputPricePerMTok: formatPrice(row.inputPricePerMtok),
                outputPricePerMTok: formatPrice(row.outputPricePerMtok),
                priceCurrency: row.priceCurrency as ModelPriceCurrencyValue,
                pricesAsOf: row.pricesAsOf,
                structuredOutput: (row.capabilities as { structured_output?: unknown } | null)?.structured_output === true,
              }
            : null,
        region,
        status: chosen ? (chosen.forcedBy ? 'forced' : 'allowed') : 'denied',
        denyCode: chosen ? null : ((rejected?.code ?? (probe.allowed ? 'MODEL_INACTIVE' : null)) as ModelCandidateRejection | null),
        connection,
        routeState: routeStateOf(connection),
        budget: row ? budgetOf(row) : null,
      };
    });
    const firstUse = willUseOf(candidates);
    const budgetCandidate = candidates.find((c) => c.role === (firstUse ?? 'primary'));
    // Senza decisione ammessa (per esempio agente inattivo) le voci restano «scartate» senza un codice proprio.
    const blockers = preflightBlockers({
      emergencyStopActive: facts.emergencyStopActive,
      agentExists: facts.agent !== null,
      probe,
      candidates,
      pending: pendingRow !== undefined,
    });
    return {
      taskKey,
      taskLabel: task.label,
      agentKey: task.agentKey,
      dataClass: task.dataClass,
      allowedRegions: [...ALLOWED_REGIONS[task.dataClass]],
      emergencyStopActive: facts.emergencyStopActive,
      agent: { exists: facts.agent !== null, active: facts.agent?.active ?? false },
      decision: { allowed: real.allowed, denyCode: real.allowed ? null : (real.code as ModelDenyCodeValue) },
      candidates,
      willUse: probe.allowed ? willUseOf(candidates) : null,
      pending: pendingRow
        ? { id: pendingRow.id, status: pendingRow.status as 'queued' | 'running', requestedAt: new Date(pendingRow.requestedAt).toISOString() }
        : null,
      dataGroups: [...AGENT_REPORT_TASKS[taskKey].dataGroups] as AgentReportDataGroup[],
      subject: leadId === null ? null : { kind: 'lead', id: leadId },
      facts: subjectFacts,
      budget: {
        configured: limits !== null,
        maxCostEur: budgetCandidate?.budget?.maxCostEur ?? null,
        monthRemainingEur: limits ? formatEurAmount(budgetRemaining(limits.monthlyEur, usage.month.committed)) : null,
        dayRemainingEur: limits ? formatEurAmount(budgetRemaining(limits.dailyEur, usage.day.committed)) : null,
        perCallLimitEur: limits ? formatEurAmount(limits.perCallEur) : null,
      },
      blockers,
      canStart: blockers.length === 0,
    };
  }
}
