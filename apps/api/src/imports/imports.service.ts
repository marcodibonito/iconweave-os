import { Inject, Injectable } from '@nestjs/common';
import {
  FIC_AGENT_KEY,
  FIC_CONTACT_OPERATIONS,
  FIC_IMPORT_OPERATIONS,
  FIC_QUEUED_EXPIRY_SECONDS,
  FIC_RESOURCE,
  FIC_RUN_STALE_SECONDS,
  type FicConnectionResponse,
  type ImportEnqueueResponse,
  type ImportListQuery,
  type ImportOutcomeCode,
  type ImportRunResponse,
  type ImportSource,
  type ImportStatus,
  type ImportTrigger,
  type ImportWarning,
  type ListResponse,
} from '@iconweave/contracts';
import {
  activeImportRuns,
  and,
  count,
  desc,
  enqueueImportRun,
  eq,
  type ImportRunRow,
  inArray,
  isNull,
  or,
  schema,
} from '@iconweave/database';
import type { JsonObject } from '@iconweave/core';
import { evaluate } from '@iconweave/governor';
import { loadContext } from '@iconweave/integrations';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { notFound } from '../common/domain-error.js';
import { iso, isoOrNull, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { QueueService } from './queue.service.js';

const { importRuns } = schema;

export function toImportRunResponse(row: ImportRunRow): ImportRunResponse {
  return {
    id: row.id,
    source: row.source as ImportSource,
    trigger: row.trigger as ImportTrigger,
    requestedBy: row.requestedBy,
    status: row.status as ImportStatus,
    outcomeCode: row.outcomeCode as ImportOutcomeCode | null,
    ruleCode: row.ruleCode,
    message: row.message,
    windowFrom: row.windowFrom,
    windowTo: row.windowTo,
    requestedAt: iso(row.requestedAt),
    startedAt: isoOrNull(row.startedAt),
    finishedAt: isoOrNull(row.finishedAt),
    counts: {
      documentsRead: row.documentsRead,
      documentsCreated: row.documentsCreated,
      documentsUpdated: row.documentsUpdated,
      documentsUnchanged: row.documentsUnchanged,
      documentsSkipped: row.documentsSkipped,
      documentsMissing: row.documentsMissing,
      paymentsRemoved: row.paymentsRemoved,
      entitiesCreated: row.entitiesCreated,
      deadlinesCreated: row.deadlinesCreated,
      deadlinesClosed: row.deadlinesClosed,
      deadlinesCancelled: row.deadlinesCancelled,
      emailsFilled: row.emailsFilled,
    },
    clientEmailsRead: row.clientEmailsRead,
    warnings: row.warnings as ImportWarning[],
  };
}

const IMPORT_NOT_FOUND = 'Importazione non trovata.';

/** Esiti che dicono qualcosa sulla configurazione del worker (gli altri si fermano prima del fornitore). */
const CONFIGURATION_OUTCOMES: ImportOutcomeCode[] = [
  'NOT_CONFIGURED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'RATE_LIMITED',
  'NOT_SENT',
  'NETWORK',
  'TIMEOUT',
  'SERVER_ERROR',
  'RESPONSE_INVALID',
  'REQUEST_REJECTED',
];

/**
 * Importazioni da Fatture in Cloud viste dal proprietario: richiesta (accodata per il worker), registro, stato del
 * collegamento. L'API non conosce le credenziali di Fatture in Cloud e non chiama il servizio: esegue il worker.
 */
@Injectable()
export class ImportsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(QueueService) private readonly queue: QueueService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async enqueueFattureInCloud(owner: OwnerContext): Promise<ImportEnqueueResponse> {
    const send = await this.queue.ready();
    const { run, alreadyActive } = await enqueueImportRun(
      this.db,
      {
        organizationId: owner.organizationId,
        source: 'fatture_in_cloud',
        trigger: 'manual',
        requestedBy: owner.userId,
        now: this.clock.now(),
        staleSeconds: FIC_RUN_STALE_SECONDS,
        queuedExpirySeconds: FIC_QUEUED_EXPIRY_SECONDS,
      },
      send,
    );
    return { run: toImportRunResponse(run), alreadyActive };
  }

  async list(owner: OwnerContext, query: ImportListQuery): Promise<ListResponse<ImportRunResponse>> {
    const where = and(
      eq(importRuns.organizationId, owner.organizationId),
      query.status ? eq(importRuns.status, query.status) : undefined,
      query.source ? eq(importRuns.source, query.source) : undefined,
    );
    const [total] = await this.db.select({ n: count() }).from(importRuns).where(where);
    const rows = await this.db
      .select()
      .from(importRuns)
      .where(where)
      .orderBy(desc(importRuns.requestedAt), desc(importRuns.id))
      .limit(query.limit)
      .offset(query.offset);
    return { items: rows.map(toImportRunResponse), total: total?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  async get(owner: OwnerContext, id: string): Promise<ImportRunResponse> {
    if (!isUuid(id)) throw notFound(IMPORT_NOT_FOUND);
    const [row] = await this.db
      .select()
      .from(importRuns)
      .where(and(eq(importRuns.organizationId, owner.organizationId), eq(importRuns.id, id)))
      .limit(1);
    if (!row) throw notFound(IMPORT_NOT_FOUND);
    return toImportRunResponse(row);
  }

  /**
   * Stato del collegamento: permesso (valutazione del Governor sulle due letture, senza eseguirle né scrivere audit),
   * configurazione (dall'ultima importazione arrivata al fornitore: l'API non vede le credenziali), ultima e attiva.
   */
  async fattureInCloudConnection(owner: OwnerContext): Promise<FicConnectionResponse> {
    const now = this.clock.now();
    const context = await loadContext(this.db, owner.organizationId, FIC_AGENT_KEY);
    const check = (operationType: string, payload: JsonObject) => {
      const decision = evaluate({
        action: {
          organizationId: owner.organizationId,
          agentKey: FIC_AGENT_KEY,
          logicalActionId: 'fic-connection-check',
          operationType,
          payload: { companyId: FIC_RESOURCE, page: 1, limit: 100, ...payload },
          maxCostCents: 0,
        },
        organizationId: owner.organizationId,
        ...context,
        now,
      });
      return { operationType, allowed: decision.outcome === 'ALLOW', ruleCode: decision.ruleCode, reason: decision.reason };
    };
    const checks = FIC_IMPORT_OPERATIONS.map((operationType) =>
      check(operationType, { type: operationType === 'fic.issued_invoices.list' ? 'invoice' : 'expense', from: '2025-01-01' }),
    );
    const optionalChecks = Object.values(FIC_CONTACT_OPERATIONS).map((operationType) => check(operationType, {}));
    const ofSource = and(eq(importRuns.organizationId, owner.organizationId), eq(importRuns.source, 'fatture_in_cloud'));
    const [lastRun] = await this.db.select().from(importRuns).where(ofSource).orderBy(desc(importRuns.requestedAt)).limit(1);
    const [informative] = await this.db
      .select()
      .from(importRuns)
      .where(
        and(
          ofSource,
          inArray(importRuns.status, ['completed', 'failed']),
          or(isNull(importRuns.outcomeCode), inArray(importRuns.outcomeCode, CONFIGURATION_OUTCOMES)),
        ),
      )
      .orderBy(desc(importRuns.finishedAt))
      .limit(1);
    const [active] = await activeImportRuns(this.db, {
      organizationId: owner.organizationId,
      source: 'fatture_in_cloud',
      now,
      staleSeconds: FIC_RUN_STALE_SECONDS,
      queuedExpirySeconds: FIC_QUEUED_EXPIRY_SECONDS,
    });
    const configured: FicConnectionResponse['configured'] = !informative
      ? 'unknown'
      : informative.outcomeCode === 'NOT_CONFIGURED'
        ? 'no'
        : 'yes';
    return {
      resource: FIC_RESOURCE,
      agentKey: FIC_AGENT_KEY,
      permission: { allowed: checks.every((entry) => entry.allowed), checks },
      optionalChecks,
      configured,
      lastRun: lastRun ? toImportRunResponse(lastRun) : null,
      activeRun: active ? toImportRunResponse(active) : null,
    };
  }
}
