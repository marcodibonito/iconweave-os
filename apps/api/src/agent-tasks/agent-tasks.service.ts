import { Inject, Injectable } from '@nestjs/common';
import {
  agentTaskUpdateTaskKey,
  type AgentTaskAgentKey,
  type AgentTaskChildResponse,
  type AgentTaskClosureAcceptRequest,
  type AgentTaskClosureDeclineRequest,
  type AgentTaskCreateRequest,
  type AgentTaskDelegationResponse,
  type AgentTaskDetailResponse,
  type AgentTaskHeartbeatResponse,
  type AgentTaskHeartbeatState,
  type AgentTaskHeartbeatUpdateRequest,
  type AgentTaskHeartbeatVersionListResponse,
  type AgentTaskHeartbeatVersionResponse,
  type AgentTaskHeartbeatVersionsQuery,
  type AgentTaskLastUpdate,
  type AgentTaskListQuery,
  type AgentTaskListResponse,
  type AgentTaskNoteCreateRequest,
  type AgentTaskNoteListQuery,
  type AgentTaskNoteListResponse,
  type AgentTaskNoteResponse,
  type AgentTaskOrigin,
  type AgentTaskQuestionsAnswerRequest,
  type AgentTaskResponse,
  type AgentTaskStatus,
  type AgentTaskSummaryResponse,
  type AgentTaskTimelineQuery,
  type AgentTaskTimelineResponse,
  type AgentTaskTakeOverRequest,
  type AgentTaskTransitionRequest,
  type AgentTaskUpdateFailures,
  type AgentTaskUpdateRequest,
  HEARTBEAT_INTERVAL_VALUES,
  type HeartbeatIntervalValue,
  type HeartbeatSkipCodeValue,
} from '@iconweave/contracts';
import {
  AGENT_TASK_TRANSITIONS,
  agentTaskDaysToDeadline,
  agentTaskOverdue,
  formatEurAmount,
  HEARTBEAT_TASK_STATUSES,
  heartbeatBeatsInMonth,
  heartbeatMonthEstimate,
  isFinalAgentTaskStatus,
  isHeartbeatInterval,
  MANUAL_UPDATE_STATUSES,
  heartbeatSkipStillValid,
  heartbeatStoppedByFailures,
  heartbeatWaitsForAnswers,
  nextHeartbeatAt,
  parseEurAmount,
  REASON_REQUIRED_STATUSES,
  reportSpendingCostEur,
} from '@iconweave/core';
import {
  acceptAgentTaskClosure,
  addAgentTaskNote,
  AgentTaskError,
  agentTaskHistory,
  agentTaskLinkOf,
  agentTaskLinkTitles,
  type AgentTaskDelegation,
  type AgentTaskRow,
  type AgentTaskHeartbeatVersionRow,
  agentUpdateSpending,
  and,
  budgetLimitsFromRow,
  count,
  agentTaskMessageSummary,
  countAgentTaskNotes,
  countWaitingMessages,
  describeAgentTaskNotes,
  type AgentTaskUpdateFailuresRow,
  latestHeartbeatMessages,
  readAgentTaskUpdateFailures,
  listAgentTaskTimeline,
  waitingMessagesTaskFilter,
  countProposedAgentTasks,
  countAgentTaskChildren,
  createAgentTask,
  answerAgentTaskQuestions,
  countOverdueAgentTasks,
  declineAgentTaskClosure,
  delegationOutcomesOfTasks,
  inArray,
  isNull,
  listAgentTaskChildren,
  desc,
  eq,
  heartbeatTasks,
  lastAgentTaskUpdates,
  latestHeartbeatVersion,
  latestModelBudget,
  listAgentTaskNotes,
  listHeartbeatVersions,
  loadAgentTask,
  loadHeartbeatSkips,
  pendingAgentTaskClosures,
  overdueTaskFilter,
  readAgentTaskQuestionTexts,
  readOpenAgentTaskQuestions,
  proposalIssuesOfTasks,
  proposalsOfTasks,
  readAgentTaskClosureDetail,
  readAgentTaskDelegations,
  readAgentTaskSpending,
  schema,
  setAgentTaskHeartbeat,
  takeOverAgentTask,
  transitionAgentTask,
  updateAgentTask,
} from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, invalidReference, notFound } from '../common/domain-error.js';
import { iso, isoOrNull, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const { agentTasks } = schema;
const TASK_NOT_FOUND = 'Compito non trovato.';

const EMPTY_SPENDING = { chargedEur: '0.0000', reservedEur: '0.0000' };

/** Errore del pacchetto del database ⇒ risposta dell'API (collegamento inesistente ⇒ 422 sul campo). */
function mapTaskError(error: unknown): never {
  if (error instanceof AgentTaskError) {
    if (error.code === 'AGENT_TASK_LINK_NOT_FOUND') throw invalidReference(error.field ?? 'link', error.message);
    throw new DomainError(
      error.code,
      error.message,
      error.field ?? undefined,
      undefined,
      undefined,
      error.currentVersion === null ? undefined : { currentVersion: error.currentVersion },
    );
  }
  throw error;
}

function delegationOf(row: AgentTaskRow, delegation: AgentTaskDelegation | undefined): AgentTaskDelegationResponse | null {
  if (!delegation) return null;
  const { bound, code, ...rest } = delegation;
  const open = !isFinalAgentTaskStatus(row.status as AgentTaskStatus);
  return { ...rest, code: code as AgentTaskDelegationResponse['code'], hold: open ? rest.hold : null, canTakeOver: bound && open };
}

function lastUpdateOf(
  row: { id: string; status: string; origin: string; requestedAt: string; finishedAt: string | null } | undefined,
): AgentTaskLastUpdate | null {
  if (!row) return null;
  return {
    id: row.id,
    status: row.status as AgentTaskLastUpdate['status'],
    origin: row.origin === 'heartbeat' ? 'heartbeat' : 'manual',
    requestedAt: iso(row.requestedAt),
    finishedAt: isoOrNull(row.finishedAt),
  };
}

/**
 * Compiti affidati dal proprietario agli agenti, note e battito (migrazione 0060). Solo il proprietario crea, modifica,
 * cambia stato e scrive note; gli agenti rispondono con aggiornamenti sulla strada dei rapporti (`POST /agent-reports`
 * con `agentTaskId`). Un compito di un'altra azienda non si trova (404).
 */
@Injectable()
export class AgentTasksService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Righe ⇒ risposte, con collegamenti, note, spesa e ultimo aggiornamento in poche letture per pagina. */
  private async responses(organizationId: string, rows: readonly AgentTaskRow[]): Promise<AgentTaskResponse[]> {
    const ids = rows.map((row) => row.id);
    const now = this.clock.now();
    const ceoIds = rows.filter((row) => row.origin === 'ceo').map((row) => row.id);
    const [titles, notes, waiting, spending, updates, proposals, delegations, childCounts, closures, openQuestions] = await Promise.all([
      agentTaskLinkTitles(this.db, organizationId, rows),
      countAgentTaskNotes(this.db, organizationId, ids),
      countWaitingMessages(this.db, organizationId, ids),
      readAgentTaskSpending(this.db, organizationId, ids),
      lastAgentTaskUpdates(this.db, organizationId, ids),
      proposalsOfTasks(this.db, organizationId, ceoIds),
      readAgentTaskDelegations(this.db, { organizationId, taskIds: ceoIds, now }),
      countAgentTaskChildren(this.db, organizationId, ids),
      pendingAgentTaskClosures(this.db, organizationId, ids),
      readOpenAgentTaskQuestions(this.db, organizationId, { taskIds: ids }),
    ]);
    // Problemi delle proposte del CEO in attesa (puntata 105): calcolati alla lettura, mai salvati.
    const issues = await proposalIssuesOfTasks(this.db, organizationId, rows, proposals);
    const closurePending = new Set(closures.map((closure) => closure.taskId));
    const questionsOpen = new Set(openQuestions.map((open) => open.taskId));
    return rows.map((row) => {
      const link = agentTaskLinkOf(row);
      const spent = spending.get(row.id) ?? EMPTY_SPENDING;
      const max = row.maxCostEur === null ? null : parseEurAmount(row.maxCostEur);
      return {
        id: row.id,
        origin: row.origin as AgentTaskOrigin,
        agentKey: row.agentKey as AgentTaskAgentKey,
        title: row.title,
        description: row.description,
        deadline: row.deadline,
        daysToDeadline: agentTaskDaysToDeadline(row.deadline, now),
        overdue: agentTaskOverdue(row.status as AgentTaskStatus, row.deadline, now),
        maxCostEur: row.maxCostEur,
        link: link ? { ...link, title: titles.get(link.id) ?? null } : null,
        heartbeatEnabled: row.heartbeatEnabled,
        mayProposeEmail: row.mayProposeEmail,
        status: row.status as AgentTaskStatus,
        version: row.version,
        createdBy: row.createdBy,
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
        noteCount: notes.get(row.id) ?? 0,
        waitingMessages: waiting.get(row.id) ?? 0,
        spending: {
          maxCostEur: max === null ? null : formatEurAmount(max),
          chargedEur: spent.chargedEur,
          reservedEur: spent.reservedEur,
          reached: max !== null && parseEurAmount(spent.chargedEur) + parseEurAmount(spent.reservedEur) >= max,
        },
        lastUpdate: lastUpdateOf(updates.get(row.id)),
        proposedBy: proposals.get(row.id) ?? null,
        proposalIssues: issues.get(row.id) ?? null,
        delegation: delegationOf(row, delegations.get(row.id)),
        parentTaskId: row.parentTaskId,
        childCounts: childCounts.get(row.id) ?? { total: 0, open: 0, byStatus: { proposed: 0, open: 0, in_progress: 0, blocked: 0, done: 0, rejected: 0, cancelled: 0 } },
        closurePending: closurePending.has(row.id),
        questionsOpen: questionsOpen.has(row.id),
      };
    });
  }

  async list(owner: OwnerContext, query: AgentTaskListQuery): Promise<AgentTaskListResponse> {
    // Chiusure proposte in attesa: lo stesso insieme del riepilogo, dalla stessa regola (nessuna copia in SQL).
    const closures = query.closure === 'pending' ? await pendingAgentTaskClosures(this.db, owner.organizationId) : null;
    // Domande senza risposta: lo stesso insieme dell'avviso Telegram e del riepilogo.
    const questions = query.questions === 'open' ? await readOpenAgentTaskQuestions(this.db, owner.organizationId) : null;
    if (closures?.length === 0 || questions?.length === 0) return { items: [], total: 0, limit: query.limit, offset: query.offset };
    const where = and(
      eq(agentTasks.organizationId, owner.organizationId),
      query.status ? eq(agentTasks.status, query.status) : undefined,
      query.agentKey ? eq(agentTasks.agentKey, query.agentKey) : undefined,
      query.origin ? eq(agentTasks.origin, query.origin) : undefined,
      query.waiting === 'true' ? waitingMessagesTaskFilter() : undefined,
      query.parentTaskId ? eq(agentTasks.parentTaskId, query.parentTaskId) : undefined,
      closures ? inArray(agentTasks.id, closures.map((closure) => closure.taskId)) : undefined,
      questions ? inArray(agentTasks.id, questions.map((open) => open.taskId)) : undefined,
      query.overdue === 'true' ? overdueTaskFilter(this.clock.now()) : undefined,
      query.topLevel === 'true' ? isNull(agentTasks.parentTaskId) : undefined,
    );
    const [rows, [total]] = await Promise.all([
      this.db.select().from(agentTasks).where(where).orderBy(desc(agentTasks.updatedAt), desc(agentTasks.id)).limit(query.limit).offset(query.offset),
      this.db.select({ n: count() }).from(agentTasks).where(where),
    ]);
    return { items: await this.responses(owner.organizationId, rows), total: total?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  /**
   * Padre e figli di un compito (puntata 88), letti adesso: il padre con titolo, agente e stato; i figli con la loro spesa e
   * l'ultimo aggiornamento; la spesa del compito più quella dei figli, sommata in decimillesimi esatti dalle stesse fonti.
   */
  private async family(organizationId: string, row: AgentTaskRow, own: AgentTaskResponse['spending']) {
    const [parentRow, childRows] = await Promise.all([
      row.parentTaskId === null ? Promise.resolve(null) : loadAgentTask(this.db, organizationId, row.parentTaskId),
      listAgentTaskChildren(this.db, organizationId, row.id),
    ]);
    const childIds = childRows.map((child) => child.id);
    const [spending, updates, delegated] = await Promise.all([
      readAgentTaskSpending(this.db, organizationId, childIds),
      lastAgentTaskUpdates(this.db, organizationId, childIds),
      delegationOutcomesOfTasks(this.db, organizationId, childIds),
    ]);
    let charged = parseEurAmount(own.chargedEur);
    let reserved = parseEurAmount(own.reservedEur);
    const children: AgentTaskChildResponse[] = childRows.map((child) => {
      const spent = spending.get(child.id) ?? EMPTY_SPENDING;
      charged += parseEurAmount(spent.chargedEur);
      reserved += parseEurAmount(spent.reservedEur);
      const max = child.maxCostEur === null ? null : parseEurAmount(child.maxCostEur);
      return {
        id: child.id,
        origin: child.origin as AgentTaskOrigin,
        agentKey: child.agentKey as AgentTaskAgentKey,
        title: child.title,
        status: child.status as AgentTaskStatus,
        createdAt: iso(child.createdAt),
        spending: {
          maxCostEur: max === null ? null : formatEurAmount(max),
          chargedEur: spent.chargedEur,
          reservedEur: spent.reservedEur,
          reached: max !== null && parseEurAmount(spent.chargedEur) + parseEurAmount(spent.reservedEur) >= max,
        },
        lastUpdate: lastUpdateOf(updates.get(child.id)),
        openedByDelegation: delegated.get(child.id) === true,
      };
    });
    return {
      parent: parentRow
        ? { id: parentRow.id, title: parentRow.title, agentKey: parentRow.agentKey as AgentTaskAgentKey, status: parentRow.status as AgentTaskStatus }
        : null,
      children,
      familySpending: { chargedEur: formatEurAmount(charged), reservedEur: formatEurAmount(reserved), children: children.length },
    };
  }

  private async detail(organizationId: string, row: AgentTaskRow): Promise<AgentTaskDetailResponse> {
    const [[base], history, heartbeat, skips, updates, messages, failuresByTask, closure, [questions]] = await Promise.all([
      this.responses(organizationId, [row]),
      agentTaskHistory(this.db, organizationId, row.id),
      latestHeartbeatVersion(this.db, organizationId),
      loadHeartbeatSkips(this.db, organizationId, [row.id]),
      lastAgentTaskUpdates(this.db, organizationId, [row.id]),
      latestHeartbeatMessages(this.db, organizationId, [row.id]),
      readAgentTaskUpdateFailures(this.db, organizationId, [row.id]),
      readAgentTaskClosureDetail(this.db, organizationId, row.id),
      readOpenAgentTaskQuestions(this.db, organizationId, { taskIds: [row.id] }),
    ]);
    const questionTexts = questions ? await readAgentTaskQuestionTexts(this.db, organizationId, questions.latestReportId) : [];
    const status = row.status as AgentTaskStatus;
    const final = isFinalAgentTaskStatus(status);
    const family = await this.family(organizationId, row, (base as AgentTaskResponse).spending);
    const interval = heartbeat?.enabled && heartbeat.intervalCode && isHeartbeatInterval(heartbeat.intervalCode) ? heartbeat.intervalCode : null;
    const active = interval !== null && row.heartbeatEnabled && HEARTBEAT_TASK_STATUSES.includes(status);
    const last = updates.get(row.id);
    const failures = failuresByTask.get(row.id);
    const skip = skips[0];
    const waitsForAnswers = heartbeatWaitsForAnswers(questions);
    const heartbeatState: AgentTaskHeartbeatState = {
      companyEnabled: interval !== null,
      interval,
      active,
      nextAt:
        active && interval
          ? (nextHeartbeatAt(
              this.clock.now(),
              last ? new Date(last.requestedAt) : null,
              interval,
              messages.get(row.id) ?? null,
              failures?.count ?? 0,
              waitsForAnswers,
            )?.toISOString() ?? null)
          : null,
      failures: active ? failuresOf(failures) : null,
      waitsForAnswers: active && waitsForAnswers,
      // Un salto per gli errori o per le domande che non vale più non si dice, anche prima che il giro svuoti la riga.
      skip: skip?.skipCode && heartbeatSkipStillValid(skip.skipCode, { failures: failures?.count ?? 0, waitsForAnswers }) ? { code: skip.skipCode as HeartbeatSkipCodeValue, since: iso(skip.since) } : null,
    };
    return {
      ...(base as AgentTaskResponse),
      transitions: history.map((entry) => ({
        id: entry.id,
        version: entry.version,
        fromStatus: (entry.fromStatus as AgentTaskStatus | null) ?? null,
        toStatus: entry.toStatus as AgentTaskStatus,
        reason: entry.reason,
        actorUserId: entry.actorUserId,
        actorAgentKey: entry.actorAgentKey,
        createdAt: iso(entry.createdAt),
        closureReportId: entry.closureReportId,
      })),
      allowedTransitions: AGENT_TASK_TRANSITIONS[status].map((to) => ({ to, reasonRequired: REASON_REQUIRED_STATUSES.includes(to) })),
      editable: !final,
      notesOpen: !final,
      updateAllowed: MANUAL_UPDATE_STATUSES.includes(status),
      updateTaskKey: agentTaskUpdateTaskKey(row.agentKey as AgentTaskAgentKey),
      heartbeat: heartbeatState,
      ...family,
      canHaveChildren: row.parentTaskId === null && !final,
      closure,
      openQuestions: questions ? { reportId: questions.latestReportId, askedAt: questions.askedAt, questions: questionTexts } : null,
    };
  }

  private async load(owner: OwnerContext, id: string): Promise<AgentTaskRow> {
    if (!isUuid(id)) throw notFound(TASK_NOT_FOUND);
    const row = await loadAgentTask(this.db, owner.organizationId, id);
    if (!row) throw notFound(TASK_NOT_FOUND);
    return row;
  }

  async get(owner: OwnerContext, id: string): Promise<AgentTaskDetailResponse> {
    return this.detail(owner.organizationId, await this.load(owner, id));
  }

  async create(owner: OwnerContext, body: AgentTaskCreateRequest): Promise<AgentTaskDetailResponse> {
    try {
      const row = await createAgentTask(this.db, {
        organizationId: owner.organizationId,
        userId: owner.userId,
        now: this.clock.now(),
        agentKey: body.agentKey,
        title: body.title,
        description: body.description,
        deadline: body.deadline ?? null,
        maxCostEur: body.maxCostEur ?? null,
        heartbeatEnabled: body.heartbeatEnabled,
        mayProposeEmail: body.mayProposeEmail,
        initiativeId: body.initiativeId ?? null,
        opportunityId: body.opportunityId ?? null,
        leadId: body.leadId ?? null,
        clientId: body.clientId ?? null,
        parentTaskId: body.parentTaskId ?? null,
      });
      return this.detail(owner.organizationId, row);
    } catch (error) {
      return mapTaskError(error);
    }
  }

  async update(owner: OwnerContext, id: string, body: AgentTaskUpdateRequest): Promise<AgentTaskDetailResponse> {
    await this.load(owner, id);
    const { expectedVersion, ...patch } = body;
    try {
      const row = await updateAgentTask(this.db, {
        organizationId: owner.organizationId,
        taskId: id,
        now: this.clock.now(),
        expectedVersion,
        patch: Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)),
      });
      if (!row) throw notFound(TASK_NOT_FOUND);
      return this.detail(owner.organizationId, row);
    } catch (error) {
      return mapTaskError(error);
    }
  }

  async transition(owner: OwnerContext, id: string, body: AgentTaskTransitionRequest): Promise<AgentTaskDetailResponse> {
    await this.load(owner, id);
    try {
      const row = await transitionAgentTask(this.db, {
        organizationId: owner.organizationId,
        taskId: id,
        userId: owner.userId,
        now: this.clock.now(),
        to: body.to,
        expectedVersion: body.expectedVersion,
        reason: body.reason ?? null,
        ...(body.heartbeatEnabled === undefined ? {} : { heartbeatEnabled: body.heartbeatEnabled }),
        ...(body.mayProposeEmail === undefined ? {} : { mayProposeEmail: body.mayProposeEmail }),
      });
      if (!row) throw notFound(TASK_NOT_FOUND);
      return this.detail(owner.organizationId, row);
    } catch (error) {
      return mapTaskError(error);
    }
  }

  /** Il proprietario accetta la chiusura proposta dall'agente: il compito passa a concluso (puntata 91). */
  async acceptClosure(owner: OwnerContext, id: string, body: AgentTaskClosureAcceptRequest): Promise<AgentTaskDetailResponse> {
    await this.load(owner, id);
    try {
      const row = await acceptAgentTaskClosure(this.db, {
        organizationId: owner.organizationId,
        taskId: id,
        userId: owner.userId,
        reportId: body.reportId,
        expectedVersion: body.expectedVersion,
        now: this.clock.now(),
      });
      if (!row) throw notFound(TASK_NOT_FOUND);
      return this.detail(owner.organizationId, row);
    } catch (error) {
      return mapTaskError(error);
    }
  }

  /** «Non ancora»: che cosa manca diventa un messaggio che aspetta una risposta; il compito resta com'è (puntata 91). */
  async declineClosure(owner: OwnerContext, id: string, body: AgentTaskClosureDeclineRequest): Promise<AgentTaskDetailResponse> {
    await this.load(owner, id);
    try {
      const note = await declineAgentTaskClosure(this.db, {
        organizationId: owner.organizationId,
        taskId: id,
        userId: owner.userId,
        reportId: body.reportId,
        expectedVersion: body.expectedVersion,
        reason: body.reason,
        now: this.clock.now(),
      });
      if (!note) throw notFound(TASK_NOT_FOUND);
      return this.detail(owner.organizationId, await this.load(owner, id));
    } catch (error) {
      return mapTaskError(error);
    }
  }

  /** Presa in carico di un compito aperto con una delega: una volta sola, irreversibile, con l'audit. */
  async takeOver(owner: OwnerContext, id: string, body: AgentTaskTakeOverRequest): Promise<AgentTaskDetailResponse> {
    await this.load(owner, id);
    try {
      const row = await takeOverAgentTask(this.db, {
        organizationId: owner.organizationId,
        taskId: id,
        userId: owner.userId,
        expectedVersion: body.expectedVersion,
        now: this.clock.now(),
      });
      if (!row) throw notFound(TASK_NOT_FOUND);
      return this.detail(owner.organizationId, row);
    } catch (error) {
      return mapTaskError(error);
    }
  }

  /**
   * Conteggi per la voce «Compiti» e per la Home: compiti proposti dal CEO in attesa di decisione e, dalla puntata 87,
   * messaggi del proprietario in attesa di risposta (in tutto, da oltre 24 ore, e chiusi senza risposta negli ultimi 7
   * giorni); dalla 91 le chiusure proposte, dalla 98 le domande senza risposta e i compiti scaduti.
   */
  async summary(owner: OwnerContext): Promise<AgentTaskSummaryResponse> {
    const now = this.clock.now();
    const [proposed, messages, closures, questions, overdue] = await Promise.all([
      countProposedAgentTasks(this.db, owner.organizationId),
      agentTaskMessageSummary(this.db, owner.organizationId, now),
      pendingAgentTaskClosures(this.db, owner.organizationId),
      readOpenAgentTaskQuestions(this.db, owner.organizationId),
      countOverdueAgentTasks(this.db, owner.organizationId, now),
    ]);
    return {
      proposed,
      waitingMessages: messages.waiting,
      waitingMessagesOverdue: messages.overdue,
      closedWithoutAnswerRecent: messages.closedRecent,
      closuresPending: closures.length,
      questionsOpen: questions.length,
      overdue,
    };
  }

  async notes(owner: OwnerContext, id: string, query: AgentTaskNoteListQuery): Promise<AgentTaskNoteListResponse> {
    const task = await this.load(owner, id);
    const { items, total } = await listAgentTaskNotes(this.db, { organizationId: owner.organizationId, taskId: id, limit: query.limit, offset: query.offset });
    const described = await describeAgentTaskNotes(this.db, owner.organizationId, task.status as AgentTaskStatus, items);
    return { items: described, total, limit: query.limit, offset: query.offset };
  }

  /** Cronologia del compito: messaggi del proprietario e aggiornamenti dell'agente in ordine di tempo (puntata 87). */
  async timeline(owner: OwnerContext, id: string, query: AgentTaskTimelineQuery): Promise<AgentTaskTimelineResponse> {
    const task = await this.load(owner, id);
    const { items, total } = await listAgentTaskTimeline(this.db, {
      organizationId: owner.organizationId,
      taskId: id,
      taskStatus: task.status as AgentTaskStatus,
      limit: query.limit,
      offset: query.offset,
    });
    return { items, total, limit: query.limit, offset: query.offset };
  }

  async addNote(owner: OwnerContext, id: string, body: AgentTaskNoteCreateRequest): Promise<AgentTaskNoteResponse> {
    const task = await this.load(owner, id);
    try {
      const row = await addAgentTaskNote(this.db, {
        organizationId: owner.organizationId,
        taskId: id,
        userId: owner.userId,
        body: body.body,
        now: this.clock.now(),
        replyToReportId: body.replyToReportId ?? null,
        expectsAnswer: body.expectsAnswer,
      });
      if (!row) throw notFound(TASK_NOT_FOUND);
      const [described] = await describeAgentTaskNotes(this.db, owner.organizationId, task.status as AgentTaskStatus, [row]);
      return described as AgentTaskNoteResponse;
    } catch (error) {
      return mapTaskError(error);
    }
  }

  /**
   * Risposte alle domande dell'ultimo aggiornamento (puntata 98): diventano un messaggio del proprietario. Le domande le
   * rilegge il database, mai il client; due risposte in corsa ⇒ una sola vince, l'altra 409.
   */
  async answerQuestions(owner: OwnerContext, id: string, body: AgentTaskQuestionsAnswerRequest): Promise<AgentTaskNoteResponse> {
    const task = await this.load(owner, id);
    try {
      const row = await answerAgentTaskQuestions(this.db, {
        organizationId: owner.organizationId,
        taskId: id,
        userId: owner.userId,
        reportId: body.reportId,
        answers: body.answers,
        note: body.note ?? null,
        now: this.clock.now(),
      });
      if (!row) throw notFound(TASK_NOT_FOUND);
      const [described] = await describeAgentTaskNotes(this.db, owner.organizationId, task.status as AgentTaskStatus, [row]);
      return described as AgentTaskNoteResponse;
    } catch (error) {
      return mapTaskError(error);
    }
  }

  // -------------------------------------------------------------------------------------------------------------
  // Battito
  // -------------------------------------------------------------------------------------------------------------

  async heartbeat(owner: OwnerContext): Promise<AgentTaskHeartbeatResponse> {
    const { organizationId } = owner;
    const now = this.clock.now();
    const [current, tasks, skips, budgetRow] = await Promise.all([
      latestHeartbeatVersion(this.db, organizationId),
      heartbeatTasks(this.db, organizationId),
      loadHeartbeatSkips(this.db, organizationId),
      latestModelBudget(this.db, organizationId),
    ]);
    const failing = await readAgentTaskUpdateFailures(
      this.db,
      organizationId,
      skips.filter((skip) => skip.skipCode === 'UPDATES_FAILING').map((skip) => skip.agentTaskId),
    );
    const questions = await readOpenAgentTaskQuestions(this.db, organizationId, {
      taskIds: skips.filter((skip) => skip.skipCode === 'QUESTIONS_PENDING').map((skip) => skip.agentTaskId),
    });
    const waitsForAnswers = new Set(questions.filter(heartbeatWaitsForAnswers).map((row) => row.taskId));
    const interval = current?.intervalCode && isHeartbeatInterval(current.intervalCode) ? current.intervalCode : null;
    const limits = budgetRow ? budgetLimitsFromRow(budgetRow) : null;
    // Costo massimo di un aggiornamento per agente sulla voce che il giro del worker userebbe adesso (puntata 111): la
    // prima, principale o riserva, che ci sta nei tetti; se nessuna ci sta, la principale. Solo informativo: il tetto di
    // un compito delegato non conta qui.
    const costByAgent = new Map<AgentTaskAgentKey, bigint | null>();
    for (const agentKey of new Set(tasks.map((task) => task.agentKey as AgentTaskAgentKey))) {
      const outcome = await agentUpdateSpending(this.db, { organizationId, agentKey, limits, now });
      costByAgent.set(agentKey, outcome?.state === 'checked' ? reportSpendingCostEur(outcome.spending) : null);
    }
    const beats = interval ? heartbeatBeatsInMonth(now, interval) : 0;
    const costs = tasks.map((task) => costByAgent.get(task.agentKey as AgentTaskAgentKey) ?? null);
    const month = interval ? heartbeatMonthEstimate(costs, beats) : null;
    const titles = new Map(tasks.map((task) => [task.id, task]));
    // I salti dei compiti non più guardati dal battito restano nel registro ma non si mostrano.
    const skipTasks = skips.filter((skip) => !titles.has(skip.agentTaskId));
    const extra = skipTasks.length
      ? await Promise.all(skipTasks.map((skip) => loadAgentTask(this.db, organizationId, skip.agentTaskId)))
      : [];
    for (const row of extra) if (row) titles.set(row.id, row);
    return {
      version: current?.version ?? 0,
      enabled: current?.enabled ?? false,
      interval,
      reason: current?.reason ?? null,
      createdBy: current?.createdBy ?? null,
      createdAt: current ? iso(current.createdAt) : null,
      intervals: [...HEARTBEAT_INTERVAL_VALUES],
      activeTasks: tasks.length,
      estimate: {
        interval,
        beatsPerTask: beats,
        monthEur: month === null ? null : formatEurAmount(month),
        tasks: tasks.map((task, index) => ({
          taskId: task.id,
          title: task.title,
          agentKey: task.agentKey as AgentTaskAgentKey,
          maxCostEur: costs[index] == null ? null : formatEurAmount(costs[index] as bigint),
        })),
      },
      skipped: skips.flatMap((skip) => {
        const task = titles.get(skip.agentTaskId);
        if (!task || !skip.skipCode || !HEARTBEAT_TASK_STATUSES.includes(task.status as AgentTaskStatus)) return [];
        const failures = failing.get(task.id);
        if (!heartbeatSkipStillValid(skip.skipCode, { failures: failures?.count ?? 0, waitsForAnswers: waitsForAnswers.has(task.id) })) return [];
        return [
          {
            taskId: task.id,
            title: task.title,
            agentKey: task.agentKey as AgentTaskAgentKey,
            code: skip.skipCode as HeartbeatSkipCodeValue,
            since: iso(skip.since),
            failures: failuresOf(failures),
          },
        ];
      }),
      now: now.toISOString(),
    };
  }

  async setHeartbeat(owner: OwnerContext, body: AgentTaskHeartbeatUpdateRequest): Promise<AgentTaskHeartbeatResponse> {
    try {
      await setAgentTaskHeartbeat(this.db, {
        organizationId: owner.organizationId,
        userId: owner.userId,
        now: this.clock.now(),
        expectedVersion: body.expectedVersion,
        enabled: body.enabled,
        interval: body.interval,
        reason: body.reason,
      });
    } catch (error) {
      return mapTaskError(error);
    }
    return this.heartbeat(owner);
  }

  async heartbeatVersions(owner: OwnerContext, query: AgentTaskHeartbeatVersionsQuery): Promise<AgentTaskHeartbeatVersionListResponse> {
    const { items, total } = await listHeartbeatVersions(this.db, { organizationId: owner.organizationId, limit: query.limit, offset: query.offset });
    return { items: items.map(versionResponse), total, limit: query.limit, offset: query.offset };
  }
}

function failuresOf(row: AgentTaskUpdateFailuresRow | undefined): AgentTaskUpdateFailures | null {
  if (!row) return null;
  return {
    count: row.count,
    stopped: heartbeatStoppedByFailures(row.count),
    lastOutcomeCode: row.lastOutcomeCode,
    lastReportId: row.lastReportId,
    lastAt: row.lastAt.toISOString(),
  };
}

function versionResponse(row: AgentTaskHeartbeatVersionRow): AgentTaskHeartbeatVersionResponse {
  return {
    id: row.id,
    version: row.version,
    enabled: row.enabled,
    interval: (row.intervalCode as HeartbeatIntervalValue | null) ?? null,
    reason: row.reason,
    createdBy: row.createdBy,
    createdAt: iso(row.createdAt),
  };
}
