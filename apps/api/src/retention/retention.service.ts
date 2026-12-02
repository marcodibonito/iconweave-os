import { Inject, Injectable } from '@nestjs/common';
import {
  PROPOSED_RETENTION_DAYS_VALUE,
  RETENTION_DAILY_TIME_VALUE,
  RETENTION_DAYS_LIMITS,
  RETENTION_TICK_CRON,
  WORKER_INSTANCE_RETENTION_DAYS_VALUE,
  type RetentionPreviewQuery,
  type RetentionPreviewResponse,
  type RetentionRunListResponse,
  type RetentionRunResponse,
  type RetentionRunsQuery,
  type RetentionSettingsResponse,
  type RetentionSettingsUpdateRequest,
  type RetentionSettingsVersionListResponse,
  type RetentionSettingsVersionsQuery,
  type RetentionSummaryResponse,
} from '@iconweave/contracts';
import { checkRetentionSettings, nextHourlyTick, nextRetentionAt, romeDate } from '@iconweave/core';
import {
  findActiveRetentionRun,
  findRetentionRunWithVersion,
  insertRetentionRun,
  insertRetentionSettingsVersion,
  latestRetentionSettings,
  listRetentionRuns,
  listRetentionSettingsVersions,
  lockRetention,
  previewDomainEventsRetention,
  readRetentionOverview,
  retentionRunView,
  retentionSettingsVersionView,
  schema,
  type RetentionSettingsVersionRow,
} from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { QueueService } from '../imports/queue.service.js';

const { auditEvents } = schema;
const RUN_NOT_FOUND = 'Pulizia non trovata.';
/** Minuto dell'ora del giro orario del worker (dal cron `30 * * * *`). */
const TICK_MINUTE = Number(RETENTION_TICK_CRON.split(' ')[0]);

function settingsResponse(row: RetentionSettingsVersionRow | undefined): RetentionSettingsResponse {
  return {
    version: row?.version ?? 0,
    current: row
      ? { id: row.id, domainEventsDays: row.domainEventsDays, reason: row.reason, createdBy: row.createdBy, createdAt: new Date(row.createdAt).toISOString() }
      : null,
    proposed: { domainEventsDays: PROPOSED_RETENTION_DAYS_VALUE },
    limits: { min: RETENTION_DAYS_LIMITS.min, max: RETENTION_DAYS_LIMITS.max },
  };
}

/**
 * Conservazione dei dati (migrazione 0064): l'API registra le scelte del proprietario e mostra; il worker pulisce. Senza
 * impostazioni nessuna pulizia degli eventi; il valore proposto (30 giorni) è solo detto. Lo decide solo il proprietario:
 * nessun agente cambia i giorni né chiede pulizie. L'arresto di emergenza non ferma la pulizia.
 */
@Injectable()
export class RetentionService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(QueueService) private readonly queue: QueueService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  async summary(owner: OwnerContext): Promise<RetentionSummaryResponse> {
    const now = this.clock.now();
    const overview = await readRetentionOverview(this.db, { organizationId: owner.organizationId, romeDay: romeDate(now) });
    const lastRun = overview.lastRun ? retentionRunView(overview.lastRun) : null;
    const active = overview.active ? retentionRunView(overview.active) : null;
    const runBlockedBy: RetentionSummaryResponse['runBlockedBy'] = !overview.settings ? 'SETTINGS_MISSING' : active ? 'RUN_PENDING' : null;
    return {
      settings: settingsResponse(overview.settings),
      domainEvents: {
        count: overview.domainEventsCount,
        oldestAt: overview.oldestAt,
        tableBytes: overview.tableBytes,
        wouldDeleteNow: overview.wouldDeleteNow,
        cutoffAt: overview.cutoffAt,
      },
      workerInstances: {
        count: overview.workerInstancesCount,
        deletableNow: overview.workerInstancesDeletable,
        retentionDays: WORKER_INSTANCE_RETENTION_DAYS_VALUE,
      },
      lastRun,
      lastFailed: lastRun?.status === 'failed' ? lastRun : null,
      active,
      lastSystemRun: overview.lastSystemRun ? retentionRunView(overview.lastSystemRun) : null,
      nextRunAt: overview.settings
        ? nextRetentionAt(now, { ranToday: overview.ranOnDay, nextTickAt: nextHourlyTick(now, TICK_MINUTE) }).toISOString()
        : null,
      dailyTime: RETENTION_DAILY_TIME_VALUE,
      runAllowed: runBlockedBy === null,
      runBlockedBy,
      now: now.toISOString(),
    };
  }

  async settings(owner: OwnerContext): Promise<RetentionSettingsResponse> {
    return settingsResponse(await latestRetentionSettings(this.db, owner.organizationId));
  }

  /**
   * Nuova versione: giorni controllati da `checkRetentionSettings` (422 col campo), compare-and-set sulla versione sotto
   * il lock consultivo dell'azienda (409 su `expectedVersion`), audit `retention_settings_changed` con il prima e il dopo
   * nella stessa transazione.
   */
  async updateSettings(owner: OwnerContext, body: RetentionSettingsUpdateRequest): Promise<RetentionSettingsResponse> {
    const checked = checkRetentionSettings(body);
    if (!checked.ok) throw new DomainError('RETENTION_SETTINGS_INVALID', checked.message, checked.field);
    const reason = body.reason?.trim() ? body.reason.trim() : null;
    const organizationId = owner.organizationId;
    const now = this.clock.now();
    await this.db.transaction(async (tx) => {
      await lockRetention(tx, organizationId);
      const current = await latestRetentionSettings(tx, organizationId);
      const version = current?.version ?? 0;
      if (version !== body.expectedVersion) {
        throw new DomainError(
          'RETENTION_SETTINGS_VERSION_CONFLICT',
          `Le impostazioni di conservazione sono alla versione ${version}, non ${body.expectedVersion}: rileggile prima di salvare.`,
          'expectedVersion',
          undefined,
          undefined,
          { currentVersion: version },
        );
      }
      const row = await insertRetentionSettingsVersion(tx, {
        organizationId,
        userId: owner.userId,
        version: version + 1,
        domainEventsDays: body.domainEventsDays,
        reason,
        now,
      });
      await tx.insert(auditEvents).values({
        organizationId,
        kind: 'retention_settings_changed',
        actorKind: 'owner',
        actorUserId: owner.userId,
        reason,
        details: {
          retentionSettingsVersionId: row.id,
          version: row.version,
          before: current ? { domainEventsDays: current.domainEventsDays } : null,
          after: { domainEventsDays: row.domainEventsDays },
        },
      });
    });
    return this.settings(owner);
  }

  async settingsVersions(owner: OwnerContext, query: RetentionSettingsVersionsQuery): Promise<RetentionSettingsVersionListResponse> {
    const { rows, total } = await listRetentionSettingsVersions(this.db, { organizationId: owner.organizationId, limit: query.limit, offset: query.offset });
    return { items: rows.map(retentionSettingsVersionView), total, limit: query.limit, offset: query.offset };
  }

  async preview(owner: OwnerContext, query: RetentionPreviewQuery): Promise<RetentionPreviewResponse> {
    const result = await previewDomainEventsRetention(this.db, { organizationId: owner.organizationId, days: query.days });
    return { days: query.days, ...result };
  }

  async runs(owner: OwnerContext, query: RetentionRunsQuery): Promise<RetentionRunListResponse> {
    const { rows, total } = await listRetentionRuns(this.db, {
      organizationId: owner.organizationId,
      ...(query.status ? { status: query.status } : {}),
      limit: query.limit,
      offset: query.offset,
    });
    return { items: rows.map(retentionRunView), total, limit: query.limit, offset: query.offset };
  }

  async run(owner: OwnerContext, id: string): Promise<RetentionRunResponse> {
    if (!isUuid(id)) throw notFound(RUN_NOT_FOUND);
    const row = await findRetentionRunWithVersion(this.db, owner.organizationId, id);
    if (!row) throw notFound(RUN_NOT_FOUND);
    return retentionRunView(row);
  }

  /** «Pulisci adesso»: riga in coda e lavoro nella stessa transazione (202). Senza impostazioni ⇒ 409. */
  async create(owner: OwnerContext): Promise<RetentionRunResponse> {
    const organizationId = owner.organizationId;
    const send = await this.queue.readyRetention();
    const now = this.clock.now();
    const result = await this.db.transaction(async (tx) => {
      await lockRetention(tx, organizationId);
      const settings = await latestRetentionSettings(tx, organizationId);
      if (!settings) return { missing: true } as const;
      const inserted = await insertRetentionRun(tx, {
        organizationId,
        origin: 'manual',
        requestedBy: owner.userId,
        settingsVersionId: settings.id,
        now,
      });
      if ('conflict' in inserted) return { conflict: true } as const;
      await send(tx, { runId: inserted.row.id });
      return { id: inserted.row.id } as const;
    });
    if ('missing' in result) {
      throw new DomainError(
        'RETENTION_SETTINGS_MISSING',
        'Prima scegli quanti giorni tenere gli eventi: senza impostazioni la pulizia non parte.',
      );
    }
    if ('conflict' in result) {
      const active = await findActiveRetentionRun(this.db, organizationId);
      throw new DomainError(
        'RETENTION_RUN_PENDING',
        'Una pulizia è già in coda o in corso: si fa una alla volta.',
        undefined,
        undefined,
        undefined,
        active ? { runId: active.id } : undefined,
      );
    }
    return this.run(owner, result.id);
  }
}
