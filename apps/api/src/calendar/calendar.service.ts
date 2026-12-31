import { Inject, Injectable } from '@nestjs/common';
import {
  CALENDAR_AGENT_KEY,
  CALENDAR_EVENT_STATES,
  CALENDAR_LIST_PAGE_SIZE,
  CALENDAR_OPERATIONS,
  CALENDAR_QUEUED_EXPIRY_SECONDS,
  CALENDAR_RESOURCE,
  CALENDAR_RUN_STALE_SECONDS,
  CALENDAR_SYNC_QUEUE,
  type CalendarConnectionResponse,
  type CalendarDeadlineListQuery,
  type CalendarDeadlineStatusResponse,
  type CalendarEventState,
  type CalendarManualChangeKind,
  type CalendarOutcomeCode,
  type CalendarSyncEnqueueResponse,
  type CalendarSyncListQuery,
  type CalendarSyncRunResponse,
  type CalendarSyncStatus,
  type CalendarSyncTrigger,
  type CalendarWarning,
  type DeadlineKind,
  type DeadlineStatus,
  type ImportPermissionCheck,
  type ListResponse,
} from '@iconweave/contracts';
import {
  ABSENT_FINGERPRINT,
  type CalendarDeadline,
  calendarEventId,
  calendarWritePayload,
  desiredCalendarEvent,
  eventFingerprint,
  type JsonObject,
} from '@iconweave/core';
import {
  activeCalendarSyncRuns,
  and,
  asc,
  type CalendarSyncRunRow,
  count,
  desc,
  enqueueCalendarSyncRun,
  eq,
  inArray,
  isNull,
  or,
  schema,
  sql,
} from '@iconweave/database';
import { evaluate } from '@iconweave/governor';
import { loadContext } from '@iconweave/integrations';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { notFound } from '../common/domain-error.js';
import { iso, isoOrNull, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { QueueService } from '../imports/queue.service.js';

const { calendarSyncRuns, calendarEventLinks, deadlines, externalActionLedger } = schema;

type LinkRow = typeof calendarEventLinks.$inferSelect;
type DeadlineRow = typeof deadlines.$inferSelect;

export function toCalendarRunResponse(row: CalendarSyncRunRow): CalendarSyncRunResponse {
  return {
    id: row.id,
    agentKey: CALENDAR_AGENT_KEY,
    trigger: row.trigger as CalendarSyncTrigger,
    requestedBy: row.requestedBy,
    status: row.status as CalendarSyncStatus,
    outcomeCode: row.outcomeCode as CalendarOutcomeCode | null,
    ruleCode: row.ruleCode,
    message: row.message,
    requestedAt: iso(row.requestedAt),
    startedAt: isoOrNull(row.startedAt),
    finishedAt: isoOrNull(row.finishedAt),
    counts: {
      deadlinesExamined: row.deadlinesExamined,
      eventsCreated: row.eventsCreated,
      eventsUpdated: row.eventsUpdated,
      eventsCancelled: row.eventsCancelled,
      eventsUnchanged: row.eventsUnchanged,
      manualChangesRestored: row.manualChangesRestored,
      actionsReconciled: row.actionsReconciled,
      actionsUncertain: row.actionsUncertain,
      writeErrors: row.writeErrors,
      writesDeferred: row.writesDeferred,
    },
    warnings: row.warnings as CalendarWarning[],
  };
}

/**
 * Stato di una scadenza rispetto al calendario, calcolato e mai salvato: dal collegamento (ultimo stato scritto con
 * esito certo, azione in volo, errore) confrontato con l'evento che la scadenza vuole oggi.
 */
export function calendarStateOf(deadline: Pick<DeadlineRow, 'id' | 'kind' | 'title' | 'dueOn' | 'noticeDays' | 'status'>, link: LinkRow | null): CalendarEventState {
  const desired = desiredCalendarEvent({
    ...deadline,
    kind: deadline.kind as CalendarDeadline['kind'],
    status: deadline.status as CalendarDeadline['status'],
  });
  if (!link) return desired ? 'to_write' : 'synced';
  if (link.status === 'uncertain') return 'uncertain';
  if (link.status === 'error') return 'error';
  if (link.status === 'pending' || link.pendingActionId) return 'to_write';
  const expectedState = desired ? 'present' : 'absent';
  const expectedFingerprint = desired ? eventFingerprint(desired) : ABSENT_FINGERPRINT;
  if (link.eventState !== expectedState || link.writtenFingerprint !== expectedFingerprint) return 'to_write';
  return link.status === 'restored' ? 'restored' : 'synced';
}

function toDeadlineStatus(
  deadline: DeadlineRow,
  link: LinkRow | null,
  ledgerStatus: string | null,
): CalendarDeadlineStatusResponse {
  return {
    deadlineId: deadline.id,
    title: deadline.title,
    kind: deadline.kind as DeadlineKind,
    dueOn: deadline.dueOn,
    deadlineStatus: deadline.status as DeadlineStatus,
    eventExpected: deadline.status === 'open',
    state: calendarStateOf(deadline, link),
    eventId: link?.eventId ?? calendarEventId(deadline.id),
    writtenState: (link?.eventState as 'present' | 'absent' | null | undefined) ?? null,
    writtenAt: isoOrNull(link?.writtenAt ?? null),
    ledgerId: link?.lastLedgerId ?? null,
    ledgerStatus,
    lastRunId: link?.lastRunId ?? null,
    manualChange:
      link?.manualChangeKind && link.manualChangeAt
        ? { kind: link.manualChangeKind as CalendarManualChangeKind, detectedAt: iso(link.manualChangeAt) }
        : null,
    error: link?.errorCode ? { code: link.errorCode, message: link.errorMessage } : null,
  };
}

const RUN_NOT_FOUND = 'Sincronizzazione del calendario non trovata.';
const DEADLINE_NOT_FOUND = 'Scadenza non trovata.';

/** Esiti che dicono qualcosa sulla configurazione del worker (gli altri si fermano prima del fornitore). */
const CONFIGURATION_OUTCOMES: CalendarOutcomeCode[] = [
  'NOT_CONFIGURED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'CALENDAR_NOT_FOUND',
  'RATE_LIMITED',
  'NOT_SENT',
  'NETWORK',
  'TIMEOUT',
  'SERVER_ERROR',
  'RESPONSE_INVALID',
  'REQUEST_REJECTED',
  'UNCERTAIN',
];

/** Payload d'esempio per valutare il permesso senza eseguire: stessa forma di quelli del worker, senza invitati. */
function samplePayload(operationType: string): JsonObject {
  const sampleId = '00000000-0000-4000-8000-000000000000';
  const eventId = calendarEventId(sampleId);
  if (operationType === 'calendar.events.list') {
    return { calendarId: CALENDAR_RESOURCE, from: '2026-01-01', to: '2026-01-02', pageToken: null, limit: CALENDAR_LIST_PAGE_SIZE };
  }
  if (operationType === 'calendar.event.get') return { calendarId: CALENDAR_RESOURCE, eventId };
  const desired = desiredCalendarEvent({ id: sampleId, kind: 'manual', title: 'Verifica', dueOn: '2026-01-01', noticeDays: 0, status: 'open' });
  if (!desired) return {};
  if (operationType === 'calendar.event.cancel') return calendarWritePayload('cancel', CALENDAR_RESOURCE, desired);
  return calendarWritePayload(operationType === 'calendar.event.update' ? 'update' : 'create', CALENDAR_RESOURCE, desired);
}

/**
 * Calendario delle scadenze visto dal proprietario: richiesta della sincronizzazione (accodata per il worker),
 * registro, stato del collegamento e stato di ogni scadenza. L'API non conosce le credenziali né l'identificativo del
 * calendario e non chiama Google: scrive il worker, tramite il Tool Gateway e il registro delle azioni.
 */
@Injectable()
export class CalendarService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(QueueService) private readonly queue: QueueService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async enqueue(owner: OwnerContext): Promise<CalendarSyncEnqueueResponse> {
    const send = await this.queue.ready(CALENDAR_SYNC_QUEUE);
    const { run, alreadyActive } = await enqueueCalendarSyncRun(
      this.db,
      {
        organizationId: owner.organizationId,
        trigger: 'manual',
        requestedBy: owner.userId,
        now: this.clock.now(),
        staleSeconds: CALENDAR_RUN_STALE_SECONDS,
        queuedExpirySeconds: CALENDAR_QUEUED_EXPIRY_SECONDS,
      },
      send,
    );
    return { run: toCalendarRunResponse(run), alreadyActive };
  }

  async listRuns(owner: OwnerContext, query: CalendarSyncListQuery): Promise<ListResponse<CalendarSyncRunResponse>> {
    const where = and(
      eq(calendarSyncRuns.organizationId, owner.organizationId),
      query.status ? eq(calendarSyncRuns.status, query.status) : undefined,
    );
    const [total] = await this.db.select({ n: count() }).from(calendarSyncRuns).where(where);
    const rows = await this.db
      .select()
      .from(calendarSyncRuns)
      .where(where)
      .orderBy(desc(calendarSyncRuns.requestedAt), desc(calendarSyncRuns.id))
      .limit(query.limit)
      .offset(query.offset);
    return { items: rows.map(toCalendarRunResponse), total: total?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  async getRun(owner: OwnerContext, id: string): Promise<CalendarSyncRunResponse> {
    if (!isUuid(id)) throw notFound(RUN_NOT_FOUND);
    const [row] = await this.db
      .select()
      .from(calendarSyncRuns)
      .where(and(eq(calendarSyncRuns.organizationId, owner.organizationId), eq(calendarSyncRuns.id, id)))
      .limit(1);
    if (!row) throw notFound(RUN_NOT_FOUND);
    return toCalendarRunResponse(row);
  }

  /** Scadenze del perimetro (aperte, più quelle con un collegamento), con lo stato calcolato. */
  private async perimeter(organizationId: string, deadlineId?: string) {
    return this.db
      .select({ deadline: deadlines, link: calendarEventLinks, ledgerStatus: externalActionLedger.status })
      .from(deadlines)
      .leftJoin(
        calendarEventLinks,
        and(eq(calendarEventLinks.organizationId, deadlines.organizationId), eq(calendarEventLinks.deadlineId, deadlines.id)),
      )
      .leftJoin(
        externalActionLedger,
        and(
          eq(externalActionLedger.organizationId, calendarEventLinks.organizationId),
          eq(externalActionLedger.id, calendarEventLinks.lastLedgerId),
        ),
      )
      .where(
        and(
          eq(deadlines.organizationId, organizationId),
          deadlineId ? eq(deadlines.id, deadlineId) : or(eq(deadlines.status, 'open'), sql`${calendarEventLinks.id} is not null`),
        ),
      )
      .orderBy(asc(deadlines.dueOn), asc(deadlines.id));
  }

  async listDeadlines(owner: OwnerContext, query: CalendarDeadlineListQuery): Promise<ListResponse<CalendarDeadlineStatusResponse>> {
    const all = (await this.perimeter(owner.organizationId)).map((row) => toDeadlineStatus(row.deadline, row.link, row.ledgerStatus));
    const filtered = query.state ? all.filter((item) => item.state === query.state) : all;
    return {
      items: filtered.slice(query.offset, query.offset + query.limit),
      total: filtered.length,
      limit: query.limit,
      offset: query.offset,
    };
  }

  async getDeadline(owner: OwnerContext, deadlineId: string): Promise<CalendarDeadlineStatusResponse> {
    if (!isUuid(deadlineId)) throw notFound(DEADLINE_NOT_FOUND);
    const [row] = await this.perimeter(owner.organizationId, deadlineId);
    if (!row) throw notFound(DEADLINE_NOT_FOUND);
    return toDeadlineStatus(row.deadline, row.link, row.ledgerStatus);
  }

  /**
   * Stato del collegamento: permesso dell'agente per ciascuna operazione (valutazione del Governor, senza eseguire né
   * scrivere audit), ultima sincronizzazione e quella attiva, scadenze per stato; «configurato» dall'ultima
   * sincronizzazione arrivata al worker.
   */
  async connection(owner: OwnerContext): Promise<CalendarConnectionResponse> {
    const now = this.clock.now();
    const context = await loadContext(this.db, owner.organizationId, CALENDAR_AGENT_KEY);
    const checks: ImportPermissionCheck[] = CALENDAR_OPERATIONS.map((operationType) => {
      const decision = evaluate({
        action: {
          organizationId: owner.organizationId,
          agentKey: CALENDAR_AGENT_KEY,
          logicalActionId: 'calendar-connection-check',
          operationType,
          payload: samplePayload(operationType),
          maxCostCents: 0,
        },
        organizationId: owner.organizationId,
        ...context,
        now,
      });
      return { operationType, allowed: decision.outcome === 'ALLOW', ruleCode: decision.ruleCode, reason: decision.reason };
    });
    const ofOrg = eq(calendarSyncRuns.organizationId, owner.organizationId);
    const [lastRun] = await this.db.select().from(calendarSyncRuns).where(ofOrg).orderBy(desc(calendarSyncRuns.requestedAt)).limit(1);
    const [active] = await activeCalendarSyncRuns(this.db, {
      organizationId: owner.organizationId,
      now,
      staleSeconds: CALENDAR_RUN_STALE_SECONDS,
      queuedExpirySeconds: CALENDAR_QUEUED_EXPIRY_SECONDS,
    });
    const [informative] = await this.db
      .select()
      .from(calendarSyncRuns)
      .where(
        and(
          ofOrg,
          inArray(calendarSyncRuns.status, ['completed', 'failed']),
          or(isNull(calendarSyncRuns.outcomeCode), inArray(calendarSyncRuns.outcomeCode, CONFIGURATION_OUTCOMES)),
        ),
      )
      .orderBy(desc(calendarSyncRuns.finishedAt))
      .limit(1);
    const configured: CalendarConnectionResponse['configured'] = !informative
      ? 'unknown'
      : informative.outcomeCode === 'NOT_CONFIGURED'
        ? 'no'
        : 'yes';
    const summary = Object.fromEntries(CALENDAR_EVENT_STATES.map((state) => [state, 0])) as Record<CalendarEventState, number>;
    for (const row of await this.perimeter(owner.organizationId)) summary[calendarStateOf(row.deadline, row.link)]++;
    return {
      resource: CALENDAR_RESOURCE,
      agentKey: CALENDAR_AGENT_KEY,
      configured,
      permission: { allowed: checks.every((check) => check.allowed), checks },
      lastRun: lastRun ? toCalendarRunResponse(lastRun) : null,
      activeRun: active ? toCalendarRunResponse(active) : null,
      summary,
    };
  }
}
