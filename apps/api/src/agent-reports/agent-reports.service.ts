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
  type AgentReportResumeResponse,
  type AgentReportSubjectKind,
  type AgentReportTaskKey,
  entryConnectionState,
  isAgentReportTaskKey,
  type ListResponse,
  reportSubjectKind,
  type ModelCandidateRejection,
  type ModelDataRegion,
  type ModelDenyCodeValue,
  type ModelPriceCurrencyValue,
  MAIL_TRIAGE_TASK,
  type MailTriageBatchPreflightResponse,
  type MailTriageBatchResponse,
  CFO_COMMENTARY_MAX_YEAR,
  CFO_COMMENTARY_MIN_YEAR,
  REPORT_SUBJECT_FIELD,
  reportNeedsPeriod,
  WEEKLY_REVIEW_TASK,
  isInitiativeOpinionTaskKey,
  type AgentTaskUpdateFacts,
  agentTaskUpdateFactsSchema,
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
  parseEurAmount,
  reportModelTiming,
  romeDate,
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
  MailTriageSubjectMissing,
  MailTriageSubjectNotPending,
  OfferDraftCatalogEmpty,
  OfferDraftCatalogTooLarge,
  OfferDraftSubjectClosed,
  OfferDraftSubjectMissing,
  OfferEstimateSubjectClosed,
  OfferEstimateSubjectMissing,
  OfferReviewMarginNotAvailable,
  OfferReviewSubjectClosed,
  OfferReviewSubjectMissing,
  planMailTriageBatch,
  loadModelCallFacts,
  loadModelProviderStatus,
  type ModelCatalogEntryRow,
  or,
  readCfoCommentaryFacts,
  readLeadQualificationFacts,
  readMailTriageFacts,
  readAgentBudgetCheck,
  readModelBudgetUsage,
  readOfferDraftFacts,
  readOfferEstimateFacts,
  readOfferAssessmentFacts,
  readOfferReviewFacts,
  latestAgentReportVerdicts,
  listAgentReportVerdicts,
  taskProposalResponses,
  readResumedBy,
  requestAgentReport,
  resumeAgentReport,
  requestMailTriageBatch,
  schema,
  verdictFilterSql,
  verdictResponse,
  countWeeklyReviewInitiatives,
  InitiativeDossierSubjectClosed,
  InitiativeDossierSubjectMissing,
  readInitiativeDossierFacts,
  AgentTaskSubjectAgentMismatch,
  AgentTaskSubjectClosed,
  AgentTaskSubjectMissing,
  readAgentTaskActionProposals,
  readAgentTaskUpdateFacts,
  readInitiativeReviewFacts,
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
  'Per questo compito non si chiede un rapporto: oggi solo il briefing del mattino del CEO (ceo.briefing), il rapporto della sera del CEO (ceo.evening_report), il rapporto tecnico del CTO (cto.system_report), la qualificazione di un lead (cmo.lead_qualification), lo smistamento di un candidato della posta (cmo.mail_triage) e la bozza d’offerta di una trattativa (cmo.offer_draft) del CMO, la stima di una trattativa del CTO (cto.offer_estimate), il parere del CFO sull’offerta di una trattativa (cfo.offer_review) e la valutazione del CEO sull’offerta di una trattativa (ceo.offer_assessment) il commento del CFO ai numeri del cruscotto di un anno (cfo.commentary) la rassegna settimanale della ricerca (rnd.weekly_review), il dossier di un’iniziativa dell’R&D (rnd.initiative_dossier) e i pareri sull’iniziativa di CMO, CTO e CFO (cmo.initiative_review, cto.initiative_review, cfo.initiative_review) con la raccomandazione del CEO (ceo.initiative_recommendation), le proposte di compito del CEO (ceo.task_planning) e gli aggiornamenti degli agenti su un compito (<agente>.task_update).';
const PERIOD_NOT_ALLOWED = 'Questo compito non riguarda un anno: year non si indica.';
const SUBJECT_NOT_FOUND: Readonly<Record<AgentReportSubjectKind, string>> = {
  lead: 'Lead non trovato.',
  mail_candidate: 'Candidato della posta non trovato.',
  opportunity: 'Trattativa non trovata.',
  initiative: 'Iniziativa non trovata.',
  agent_task: 'Compito non trovato.',
};
const SUBJECT_REQUIRED: Readonly<Record<AgentReportSubjectKind, string>> = {
  lead: 'Per la qualificazione serve il lead (leadId).',
  mail_candidate: 'Per lo smistamento serve il candidato della posta (mailCandidateId).',
  opportunity: 'Per la bozza d’offerta, la stima, il parere del CFO e la valutazione del CEO serve la trattativa (opportunityId).',
  initiative: 'Per il dossier dell’R&D e per i pareri sull’iniziativa serve l’iniziativa (initiativeId).',
  agent_task: 'Per l’aggiornamento dell’agente serve il compito (agentTaskId).',
};
const SUBJECT_NOT_ALLOWED: Readonly<Record<AgentReportSubjectKind, string>> = {
  lead: 'Questo compito non riguarda un lead: leadId non si indica.',
  mail_candidate: 'Questo compito non riguarda un candidato della posta: mailCandidateId non si indica.',
  opportunity: 'Questo compito non riguarda una trattativa: opportunityId non si indica.',
  initiative: 'Questo compito non riguarda un’iniziativa: initiativeId non si indica.',
  agent_task: 'Questo rapporto non riguarda un compito: agentTaskId non si indica.',
};
const SUBJECT_NOT_PENDING = 'Il candidato è già stato accettato o scartato: non si smista più.';
const SUBJECT_CLOSED: Readonly<Partial<Record<AgentReportSubjectKind, string>>> = {
  opportunity: 'La trattativa è chiusa (vinta o persa): niente bozza d’offerta, stima, parere né valutazione.',
  initiative: 'L’iniziativa è conclusa, respinta o annullata: niente dossier né pareri.',
  agent_task: 'Il compito è concluso, respinto o annullato: niente aggiornamenti.',
};

/** Soggetto del rapporto (lead, candidato della posta, trattativa o iniziativa) indicato nella richiesta. */
export interface ReportSubjectIds {
  leadId?: string | undefined;
  mailCandidateId?: string | undefined;
  opportunityId?: string | undefined;
  initiativeId?: string | undefined;
  /** Compito dell'aggiornamento dell'agente (`<agente>.task_update`). */
  agentTaskId?: string | undefined;
  /** Anno del rapporto: solo per il commento del CFO (predefinito l'anno in corso a Roma). */
  year?: number | undefined;
}

const subjectIdOf = (kind: AgentReportSubjectKind, ids: ReportSubjectIds): string | undefined =>
  kind === 'lead'
    ? ids.leadId
    : kind === 'mail_candidate'
      ? ids.mailCandidateId
      : kind === 'opportunity'
        ? ids.opportunityId
        : kind === 'initiative'
          ? ids.initiativeId
          : ids.agentTaskId;

type Subject = { kind: AgentReportSubjectKind; id: string } | null;

/** Il soggetto del compito: obbligatorio per i compiti con un soggetto (quello giusto), vietato per gli altri. */
function subjectOf(taskKey: AgentReportTaskKey, ids: ReportSubjectIds): Subject {
  const kind = reportSubjectKind(taskKey);
  const given: Array<[AgentReportSubjectKind, string | undefined]> = [
    ['lead', ids.leadId],
    ['mail_candidate', ids.mailCandidateId],
    ['opportunity', ids.opportunityId],
    ['initiative', ids.initiativeId],
    ['agent_task', ids.agentTaskId],
  ];
  for (const [other, id] of given) {
    if (other !== kind && id) throw new DomainError('AGENT_REPORT_SUBJECT_NOT_ALLOWED', SUBJECT_NOT_ALLOWED[other], REPORT_SUBJECT_FIELD[other]);
  }
  if (kind === null) return null;
  const id = subjectIdOf(kind, ids);
  if (!id) throw new DomainError('AGENT_REPORT_SUBJECT_REQUIRED', SUBJECT_REQUIRED[kind], REPORT_SUBJECT_FIELD[kind]);
  return { kind, id };
}

/**
 * Anno del rapporto: per il commento del CFO quello indicato o, se manca, l'anno in corso a Roma (come il cruscotto);
 * per gli altri compiti nessuno (indicarlo ⇒ 422 sul campo `year`). Fuori da 2000–2099 ⇒ 422 sul campo `year` (nel
 * corpo; nell'indirizzo lo schema risponde già 400 con il campo).
 */
function periodOf(taskKey: AgentReportTaskKey, year: number | undefined, now: Date): number | null {
  if (!reportNeedsPeriod(taskKey)) {
    if (year !== undefined) throw new DomainError('AGENT_REPORT_PERIOD_NOT_ALLOWED', PERIOD_NOT_ALLOWED, 'year');
    return null;
  }
  const period = year ?? Number(romeDate(now).slice(0, 4));
  if (period < CFO_COMMENTARY_MIN_YEAR || period > CFO_COMMENTARY_MAX_YEAR) {
    throw new DomainError('AGENT_REPORT_PERIOD_INVALID', `Anno non valido: tra il ${CFO_COMMENTARY_MIN_YEAR} e il ${CFO_COMMENTARY_MAX_YEAR}.`, 'year');
  }
  return period;
}

/** Testo decimale in euro (anche negativo, come i residui oltre il tetto) ⇒ decimillesimi. */
const eurUnits = (text: string): bigint => (text.startsWith('-') ? -parseEurAmount(text.slice(1)) : parseEurAmount(text));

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
    const subject = subjectOf(body.taskKey, body);
    const now = this.clock.now();
    const periodYear = periodOf(body.taskKey, body.year, now);
    const send = await this.queue.readyAgentReports();
    let row: AgentReportRow;
    try {
      row = await requestAgentReport(this.db, send, {
        organizationId: owner.organizationId,
        userId: owner.userId,
        taskKey: body.taskKey,
        leadId: subject?.kind === 'lead' ? subject.id : null,
        mailCandidateId: subject?.kind === 'mail_candidate' ? subject.id : null,
        opportunityId: subject?.kind === 'opportunity' ? subject.id : null,
        initiativeId: subject?.kind === 'initiative' ? subject.id : null,
        agentTaskId: subject?.kind === 'agent_task' ? subject.id : null,
        periodYear,
        now,
      });
    } catch (error) {
      if (error instanceof AgentReportError) {
        if (error.code === 'AGENT_REPORT_PENDING') {
          throw new DomainError(error.code, error.message, undefined, undefined, undefined, { reportId: error.reportId });
        }
        const field = subject ? REPORT_SUBJECT_FIELD[subject.kind] : 'taskKey';
        if (error.code === 'AGENT_REPORT_SUBJECT_NOT_FOUND' && subject) throw new DomainError(error.code, SUBJECT_NOT_FOUND[subject.kind], field);
        if (error.code === 'AGENT_REPORT_SUBJECT_NOT_PENDING') throw new DomainError(error.code, SUBJECT_NOT_PENDING, field);
        if (error.code === 'AGENT_REPORT_SUBJECT_CLOSED') {
          throw new DomainError(error.code, (subject && SUBJECT_CLOSED[subject.kind]) ?? error.message, field);
        }
        if (error.code === 'AGENT_REPORT_SUBJECT_MARGIN_NOT_AVAILABLE') throw new DomainError(error.code, error.message, field);
        if (error.code === 'AGENT_REPORT_NOTHING_TO_REVIEW') throw new DomainError(error.code, error.message, 'taskKey');
        if (error.code === 'AGENT_REPORT_SUBJECT_NOT_OPEN' || error.code === 'AGENT_REPORT_SUBJECT_AGENT_MISMATCH') {
          throw new DomainError(error.code, error.message, field);
        }
        // Codici del solo battito: non arrivano da una richiesta a mano.
        if (
          error.code === 'AGENT_REPORT_HEARTBEAT_NOT_DUE' ||
          error.code === 'AGENT_REPORT_HEARTBEAT_OFF' ||
          error.code === 'AGENT_REPORT_DELEGATION_NOT_VALID'
        ) {
          throw error;
        }
        if (error.code === 'AGENT_REPORT_PERIOD_REQUIRED' || error.code === 'AGENT_REPORT_PERIOD_NOT_ALLOWED' || error.code === 'AGENT_REPORT_PERIOD_INVALID') {
          throw new DomainError(error.code, error.message, 'year');
        }
        if (error.code === 'AGENT_REPORT_SUBJECT_REQUIRED' || error.code === 'AGENT_REPORT_SUBJECT_NOT_ALLOWED') {
          throw new DomainError(error.code, error.message, field);
        }
        throw new DomainError(error.code, error.message, 'taskKey');
      }
      throw error;
    }
    return this.respond(row);
  }

  /**
   * Ripresa di un rapporto interrotto (puntata 65): un rapporto nuovo, a mano, con lo stesso compito e lo stesso
   * soggetto, collegato a quello interrotto (`resumes_report_id`), accodato nella stessa transazione. Mai un nuovo
   * tentativo automatico: lo chiede il proprietario. Una sola ripresa per rapporto (anche in corsa: l'indice unico).
   */
  async resume(owner: OwnerContext, id: string): Promise<AgentReportResumeResponse> {
    if (!isUuid(id)) throw notFound(REPORT_NOT_FOUND);
    const send = await this.queue.readyAgentReports();
    try {
      const row = await resumeAgentReport(this.db, send, {
        organizationId: owner.organizationId,
        reportId: id,
        userId: owner.userId,
        now: this.clock.now(),
      });
      if (!row) throw notFound(REPORT_NOT_FOUND);
      return { reportId: row.id, resumesReportId: id };
    } catch (error) {
      if (error instanceof AgentReportError) {
        if (error.code === 'AGENT_REPORT_NOT_INTERRUPTED') {
          throw new DomainError(error.code, 'Si chiede di nuovo solo un rapporto interrotto (worker fermato, perso o lease scaduto).');
        }
        if (error.code === 'AGENT_REPORT_ALREADY_RESUMED' || error.code === 'AGENT_REPORT_PENDING') {
          const extra = error.reportId ? { reportId: error.reportId } : undefined;
          const message =
            error.code === 'AGENT_REPORT_ALREADY_RESUMED'
              ? 'Il rapporto è già stato chiesto di nuovo.'
              : 'C’è già un rapporto dello stesso compito in coda o in preparazione: aspetta il suo esito.';
          throw new DomainError(error.code, message, undefined, undefined, undefined, extra);
        }
        // Il soggetto non c'è più, è chiuso o non è più in attesa: lo stesso rifiuto della richiesta a mano.
        throw new DomainError(error.code, error.message);
      }
      throw error;
    }
  }

  /**
   * Lotto dello smistamento della posta: un rapporto per ogni candidato in attesa il cui ultimo smistamento non è
   * completato né in corso, dal più recente, al più `MAIL_TRIAGE_BATCH_MAX`, tutti nella stessa transazione con i loro
   * lavori. Come la richiesta di uno solo, accoda soltanto: il tetto di spesa vale poi per ogni chiamata.
   */
  async requestMailTriageBatch(owner: OwnerContext): Promise<MailTriageBatchResponse> {
    const send = await this.queue.readyAgentReports();
    try {
      const result = await requestMailTriageBatch(this.db, send, {
        organizationId: owner.organizationId,
        userId: owner.userId,
        now: this.clock.now(),
      });
      return { created: result.rows.length, reportIds: result.rows.map((row) => row.id), skipped: result.skipped, limit: result.limit };
    } catch (error) {
      if (error instanceof AgentReportError) throw new DomainError(error.code, error.message, 'taskKey');
      throw error;
    }
  }

  /** Prima del lotto: chi smisterebbe e dove, quanti partirebbero, quanti no e perché, costo massimo per candidato e in tutto. */
  async mailTriageBatchPreflight(owner: OwnerContext): Promise<MailTriageBatchPreflightResponse> {
    const [preflight, plan] = await Promise.all([
      this.preflightOf(owner, MAIL_TRIAGE_TASK, null, null, []),
      planMailTriageBatch(this.db, { organizationId: owner.organizationId }),
    ]);
    const eligible = plan.eligibleIds.length;
    const perCandidate = preflight.budget.maxCostEur;
    const total = perCandidate === null ? null : eurUnits(perCandidate) * BigInt(eligible);
    const within = (remaining: string | null): boolean | null => (total === null || remaining === null ? null : total <= eurUnits(remaining));
    const blockers = [...preflight.blockers, ...(eligible === 0 ? (['NOTHING_TO_TRIAGE'] as const) : [])];
    return {
      preflight,
      eligible,
      eligibleTotal: plan.eligibleTotal,
      skipped: plan.skipped,
      limit: plan.limit,
      maxCostPerCandidateEur: perCandidate,
      maxCostTotalEur: total === null ? null : formatEurAmount(total),
      totalWithinMonth: within(preflight.budget.monthRemainingEur),
      totalWithinDay: within(preflight.budget.dayRemainingEur),
      ...(preflight.budget.agentRemainingEur !== undefined ? { totalWithinAgentMonth: within(preflight.budget.agentRemainingEur ?? null) } : {}),
      blockers,
      canStart: blockers.length === 0,
    };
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

  /** Scheda del rapporto con i giudizi del proprietario (dal più recente). */
  async respond(row: AgentReportRow): Promise<AgentReportResponse> {
    const [keys, entries, verdicts, proposals, resumed] = await Promise.all([
      this.agentKeys(row.organizationId),
      this.entries(row.organizationId, [row.modelEntryId]),
      row.status === 'completed' ? listAgentReportVerdicts(this.db, row.organizationId, row.id) : Promise.resolve([]),
      // Proposte di compito del CEO con il loro esito, scritte dal codice alla chiusura del rapporto: dalla pianificazione
      // e, dalla puntata 88, i sotto-compiti proposti nell'aggiornamento di un suo compito (con l'esito della delega).
      row.status === 'completed' && (row.taskKey === 'ceo.task_planning' || row.taskKey === 'ceo.task_update')
        ? taskProposalResponses(this.db, row.organizationId, row.id)
        : Promise.resolve([]),
      readResumedBy(this.db, row.organizationId, [row]),
    ]);
    const actions = row.agentTaskId !== null ? await readAgentTaskActionProposals(this.db, row.organizationId, [row.id]) : new Map();
    return toReportResponse(
      row,
      keys.get(row.agentId) ?? '?',
      row.modelEntryId ? (entries.get(row.modelEntryId) ?? null) : null,
      verdicts.map(verdictResponse),
      proposals,
      resumed.get(row.id)?.id ?? null,
      actions.get(row.id) ?? null,
    );
  }

  async list(owner: OwnerContext, query: AgentReportListQuery): Promise<ListResponse<AgentReportListItem>> {
    const where = and(
      eq(agentReports.organizationId, owner.organizationId),
      query.taskKey ? eq(agentReports.taskKey, query.taskKey) : undefined,
      query.status ? eq(agentReports.status, query.status) : undefined,
      query.origin ? eq(agentReports.origin, query.origin) : undefined,
      query.leadId ? eq(agentReports.leadId, query.leadId) : undefined,
      query.mailCandidateId ? eq(agentReports.mailCandidateId, query.mailCandidateId) : undefined,
      query.opportunityId ? eq(agentReports.opportunityId, query.opportunityId) : undefined,
      query.initiativeId ? eq(agentReports.initiativeId, query.initiativeId) : undefined,
      query.agentTaskId ? eq(agentReports.agentTaskId, query.agentTaskId) : undefined,
      query.year !== undefined ? eq(agentReports.periodYear, query.year) : undefined,
      query.verdict ? verdictFilterSql(owner.organizationId, query.verdict) : undefined,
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
    const [entries, verdicts, resumed] = await Promise.all([
      this.entries(
        owner.organizationId,
        rows.map((row) => row.modelEntryId),
      ),
      latestAgentReportVerdicts(
        this.db,
        owner.organizationId,
        rows.filter((row) => row.status === 'completed').map((row) => row.id),
      ),
      readResumedBy(this.db, owner.organizationId, rows),
    ]);
    const actions = await readAgentTaskActionProposals(
      this.db,
      owner.organizationId,
      rows.filter((row) => row.agentTaskId !== null).map((row) => row.id),
    );
    return {
      items: rows.map((row) => {
        const verdict = verdicts.get(row.id);
        return toListItem(
          row,
          keys.get(row.agentId) ?? '?',
          row.modelEntryId ? (entries.get(row.modelEntryId) ?? null) : null,
          verdict ? verdictResponse(verdict) : null,
          resumed.get(row.id)?.id ?? null,
          actions.get(row.id) ?? null,
        );
      }),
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
  async preflight(owner: OwnerContext, taskKey: string, ids: ReportSubjectIds = {}): Promise<AgentReportPreflightResponse> {
    if (!isAgentReportTaskKey(taskKey) || !findModelTask(taskKey)) throw new DomainError('AGENT_REPORT_TASK_NOT_ALLOWED', TASK_NOT_ALLOWED, 'taskKey');
    const subject = subjectOf(taskKey, ids);
    const { organizationId } = owner;
    const now = this.clock.now();
    const periodYear = periodOf(taskKey, ids.year, now);
    // Dati del soggetto: letti con la stessa funzione del worker (transazione di sola lettura, forma chiusa), per
    // mostrarli prima di chiedere. Soggetto di un'altra azienda o inesistente ⇒ 404. Candidato già deciso ⇒ niente dati
    // e il motivo tra gli ostacoli.
    let subjectFacts: Record<string, unknown> | null = null;
    const subjectBlockers: AgentReportPreflightResponse['blockers'] = [];
    let margin: AgentReportPreflightResponse['margin'] = null;
    try {
      if (periodYear !== null) {
        // Commento del CFO: i numeri del cruscotto dell'anno, con la stessa funzione del worker.
        subjectFacts = AGENT_REPORT_TASKS[taskKey].factsSchema.parse(
          await readCfoCommentaryFacts(this.db, { organizationId, now, year: periodYear }),
        ) as Record<string, unknown>;
      } else if (subject?.kind === 'lead') {
        subjectFacts = AGENT_REPORT_TASKS[taskKey].factsSchema.parse(
          await readLeadQualificationFacts(this.db, { organizationId, leadId: subject.id, now }),
        ) as Record<string, unknown>;
      } else if (subject?.kind === 'mail_candidate') {
        subjectFacts = AGENT_REPORT_TASKS[taskKey].factsSchema.parse(
          await readMailTriageFacts(this.db, { organizationId, candidateId: subject.id, now }),
        ) as Record<string, unknown>;
      } else if (subject?.kind === 'opportunity' && taskKey === 'cfo.offer_review') {
        subjectFacts = AGENT_REPORT_TASKS[taskKey].factsSchema.parse(
          await readOfferReviewFacts(this.db, { organizationId, opportunityId: subject.id, now }),
        ) as Record<string, unknown>;
        const offer = subjectFacts.offer as { version?: unknown } | undefined;
        margin = { available: true, version: typeof offer?.version === 'number' ? offer.version : null, reasons: [] };
      } else if (subject?.kind === 'opportunity' && taskKey === 'ceo.offer_assessment') {
        // Stessi errori del parere del CFO: la valutazione riparte dai suoi dati.
        subjectFacts = AGENT_REPORT_TASKS[taskKey].factsSchema.parse(
          await readOfferAssessmentFacts(this.db, { organizationId, opportunityId: subject.id, now }),
        ) as Record<string, unknown>;
        const offer = subjectFacts.offer as { version?: unknown } | undefined;
        margin = { available: true, version: typeof offer?.version === 'number' ? offer.version : null, reasons: [] };
      } else if (subject?.kind === 'opportunity' && taskKey === 'cto.offer_estimate') {
        subjectFacts = AGENT_REPORT_TASKS[taskKey].factsSchema.parse(
          await readOfferEstimateFacts(this.db, { organizationId, opportunityId: subject.id, now }),
        ) as Record<string, unknown>;
      } else if (subject?.kind === 'initiative' && isInitiativeOpinionTaskKey(taskKey)) {
        // Pareri sull'iniziativa: la base del dossier più i dati del compito, con gli stessi errori.
        subjectFacts = AGENT_REPORT_TASKS[taskKey].factsSchema.parse(
          await readInitiativeReviewFacts(this.db, { organizationId, initiativeId: subject.id, taskKey, now }),
        ) as Record<string, unknown>;
      } else if (subject?.kind === 'initiative') {
        subjectFacts = AGENT_REPORT_TASKS[taskKey].factsSchema.parse(
          await readInitiativeDossierFacts(this.db, { organizationId, initiativeId: subject.id, now }),
        ) as Record<string, unknown>;
      } else if (subject?.kind === 'opportunity') {
        subjectFacts = AGENT_REPORT_TASKS[taskKey].factsSchema.parse(
          await readOfferDraftFacts(this.db, { organizationId, opportunityId: subject.id, now }),
        ) as Record<string, unknown>;
      } else if (subject?.kind === 'agent_task') {
        // Aggiornamento sul compito: i dati del worker; una proposta non ancora accettata non si aggiorna.
        const facts = agentTaskUpdateFactsSchema.parse(
          await readAgentTaskUpdateFacts(this.db, { organizationId, agentTaskId: subject.id, now, agentKey: taskKey.split('.')[0] as AgentTaskUpdateFacts['agentKey'] }),
        );
        subjectFacts = facts as unknown as Record<string, unknown>;
        if (facts.task.status === 'proposed') subjectBlockers.push('SUBJECT_NOT_OPEN');
      }
    } catch (error) {
      if (
        subject &&
        (error instanceof LeadQualificationSubjectMissing ||
          error instanceof MailTriageSubjectMissing ||
          error instanceof OfferDraftSubjectMissing ||
          error instanceof OfferEstimateSubjectMissing ||
          error instanceof OfferReviewSubjectMissing ||
          error instanceof InitiativeDossierSubjectMissing ||
          error instanceof AgentTaskSubjectMissing)
      ) {
        throw notFound(SUBJECT_NOT_FOUND[subject.kind]);
      }
      if (error instanceof MailTriageSubjectNotPending) subjectBlockers.push('SUBJECT_NOT_PENDING');
      else if (
        error instanceof OfferDraftSubjectClosed ||
        error instanceof OfferEstimateSubjectClosed ||
        error instanceof OfferReviewSubjectClosed ||
        error instanceof InitiativeDossierSubjectClosed ||
        error instanceof AgentTaskSubjectClosed
      ) {
        subjectBlockers.push('SUBJECT_CLOSED');
      } else if (error instanceof AgentTaskSubjectAgentMismatch) {
        subjectBlockers.push('SUBJECT_AGENT_MISMATCH');
      } else if (error instanceof OfferReviewMarginNotAvailable) {
        subjectBlockers.push('MARGIN_NOT_AVAILABLE');
        margin = { ...error.state, reasons: [...error.state.reasons] };
      } else if (error instanceof OfferDraftCatalogEmpty) {
        subjectBlockers.push('CATALOG_EMPTY');
      } else if (error instanceof OfferDraftCatalogTooLarge) {
        subjectBlockers.push('CATALOG_TOO_LARGE');
      } else {
        throw error;
      }
    }
    // Rassegna della ricerca: senza iniziative della settimana non c'è niente da guardare (stessa funzione della richiesta).
    if (taskKey === WEEKLY_REVIEW_TASK && (await countWeeklyReviewInitiatives(this.db, organizationId, now)) === 0) {
      subjectBlockers.push('NOTHING_TO_REVIEW');
    }
    return { ...(await this.preflightOf(owner, taskKey, subject, subjectFacts, subjectBlockers)), periodYear, margin };
  }

  /**
   * Verifica preventiva del compito, con il soggetto già controllato (o nessuno: compiti senza soggetto e lotto dello
   * smistamento) e i suoi dati già letti.
   */
  private async preflightOf(
    owner: OwnerContext,
    taskKey: AgentReportTaskKey,
    subject: Subject,
    subjectFacts: Record<string, unknown> | null,
    subjectBlockers: AgentReportPreflightResponse['blockers'],
  ): Promise<AgentReportPreflightResponse> {
    const task = findModelTask(taskKey);
    if (!task) throw new DomainError('AGENT_REPORT_TASK_NOT_ALLOWED', TASK_NOT_ALLOWED, 'taskKey');
    const { organizationId } = owner;
    const now = this.clock.now();
    const queuedLimit = new Date(now.getTime() - AGENT_REPORT_QUEUED_EXPIRY_SECONDS * 1000).toISOString();
    const leadId = subject?.kind === 'lead' ? subject.id : null;
    const mailCandidateId = subject?.kind === 'mail_candidate' ? subject.id : null;
    const opportunityId = subject?.kind === 'opportunity' ? subject.id : null;
    const initiativeId = subject?.kind === 'initiative' ? subject.id : null;
    const agentTaskId = subject?.kind === 'agent_task' ? subject.id : null;
    const [facts, statusRows, budgetRow, usage, agentBudget, [pendingRow]] = await Promise.all([
      loadModelCallFacts(this.db, { organizationId, agentKey: task.agentKey, now }),
      loadModelProviderStatus(this.db, organizationId),
      latestModelBudget(this.db, organizationId),
      readModelBudgetUsage(this.db, { organizationId, now }),
      // Tetto mensile dell'agente (puntata 86): null senza versioni (vale solo il generale).
      readAgentBudgetCheck(this.db, { organizationId, agentKey: task.agentKey, now }),
      // Rapporto in corso, come lo vedrebbe la richiesta: quelli rimasti a metà (lease o coda scaduti) non contano,
      // perché la richiesta li chiude prima di accodare.
      this.db
        .select({ id: agentReports.id, status: agentReports.status, requestedAt: agentReports.requestedAt })
        .from(agentReports)
        .where(
          and(
            eq(agentReports.organizationId, organizationId),
            // Su un compito ne è in corso al più uno, qualunque sia l'agente (il responsabile può cambiare).
            agentTaskId === null ? eq(agentReports.taskKey, taskKey) : eq(agentReports.agentTaskId, agentTaskId),
            agentTaskId === null ? isNull(agentReports.agentTaskId) : undefined,
            leadId === null ? isNull(agentReports.leadId) : eq(agentReports.leadId, leadId),
            mailCandidateId === null ? isNull(agentReports.mailCandidateId) : eq(agentReports.mailCandidateId, mailCandidateId),
            opportunityId === null ? isNull(agentReports.opportunityId) : eq(agentReports.opportunityId, opportunityId),
            initiativeId === null ? isNull(agentReports.initiativeId) : eq(agentReports.initiativeId, initiativeId),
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
      const decision = decideBudget({ limits, cost, committed, agent: agentBudget });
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
    blockers.push(...subjectBlockers);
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
      subject,
      periodYear: null,
      facts: subjectFacts,
      budget: {
        configured: limits !== null,
        maxCostEur: budgetCandidate?.budget?.maxCostEur ?? null,
        monthRemainingEur: limits ? formatEurAmount(budgetRemaining(limits.monthlyEur, usage.month.committed)) : null,
        dayRemainingEur: limits ? formatEurAmount(budgetRemaining(limits.dailyEur, usage.day.committed)) : null,
        perCallLimitEur: limits ? formatEurAmount(limits.perCallEur) : null,
        // Solo con un tetto proprio dell'agente (puntata 86): senza, la risposta resta quella di prima.
        ...(agentBudget !== null && agentBudget.limitEur !== null
          ? {
              agentLimitEur: formatEurAmount(agentBudget.limitEur),
              agentRemainingEur: formatEurAmount(budgetRemaining(agentBudget.limitEur, agentBudget.committedEur)),
            }
          : {}),
      },
      // Tempi della chiamata dalle strade delle voci assegnate (la più lenta: la riserva può essere locale) e lease.
      ...reportModelTiming(slots.map(({ entryId }) => entryRows.get(entryId)?.route ?? '').filter((route) => route !== '')),
      blockers,
      canStart: blockers.length === 0,
    };
  }
}
