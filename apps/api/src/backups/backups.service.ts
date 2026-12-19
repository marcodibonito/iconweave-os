import { Inject, Injectable } from '@nestjs/common';
import {
  BACKUP_PROPOSED_SETTINGS_VALUES,
  type BackupConfigIssueValue,
  type BackupConnectionResponse,
  type BackupListQuery,
  type BackupRunDetailResponse,
  type BackupRunListResponse,
  type BackupRunResponse,
  type BackupSettingsResponse,
  type BackupSettingsUpdateRequest,
  type BackupSettingsVersionListResponse,
  type BackupSettingsVersionResponse,
  type BackupSettingsVersionsQuery,
  type BackupSummaryResponse,
} from '@iconweave/contracts';
import {
  BACKUP_RPO_HOURS,
  BACKUP_RTO_HOURS,
  backupAttention,
  checkBackupSettings,
  nextBackupAt,
  withinRpo,
  withinRto,
} from '@iconweave/core';
import {
  type BackupRunRow,
  type BackupSettingsVersionRow,
  backupStaleFacts,
  findActiveBackupRun,
  findBackupRun,
  insertBackupRun,
  insertBackupSettingsVersion,
  latestBackupSettings,
  listBackupRuns,
  listBackupSettingsVersions,
  listRestoreTestsOf,
  loadBackupRunViews,
  lockBackupSettings,
  readBackupOverview,
  readBackupScheduleFacts,
  readBackupStatus,
  readRunningWorkerSince,
  schema,
} from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { iso, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { QueueService } from '../imports/queue.service.js';

const { auditEvents } = schema;
const RUN_NOT_FOUND = 'Esecuzione dei backup non trovata.';

function settingsVersionResponse(row: BackupSettingsVersionRow): BackupSettingsVersionResponse {
  return {
    id: row.id,
    version: row.version,
    enabled: row.enabled,
    dailyTime: row.dailyTime,
    keepCount: row.keepCount,
    restoreTestEveryDays: row.restoreTestEveryDays,
    reason: row.reason,
    createdBy: row.createdBy,
    createdAt: iso(row.createdAt),
  };
}

function settingsResponse(row: BackupSettingsVersionRow | undefined): BackupSettingsResponse {
  return {
    version: row?.version ?? 0,
    current: row ? settingsVersionResponse(row) : null,
    proposed: { ...BACKUP_PROPOSED_SETTINGS_VALUES },
  };
}

/**
 * Backup cifrati e prova di ripristino (migrazione 0062): l'API registra e mostra, il worker copia e ripristina (chiave,
 * cartella e comandi li conosce solo lui). Una sola esecuzione in coda o in corso per tutto il database: l'indice del
 * database lo garantisce anche in corsa. Lo decide solo il proprietario: nessun agente chiede copie né cambia le
 * impostazioni. L'arresto di emergenza non ferma i backup (non sono azioni verso l'esterno).
 */
@Injectable()
export class BackupsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(QueueService) private readonly queue: QueueService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  async list(owner: OwnerContext, query: BackupListQuery): Promise<BackupRunListResponse> {
    const { rows, total } = await listBackupRuns(this.db, {
      organizationId: owner.organizationId,
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.status ? { status: query.status } : {}),
      limit: query.limit,
      offset: query.offset,
    });
    return { items: await loadBackupRunViews(this.db, owner.organizationId, rows), total, limit: query.limit, offset: query.offset };
  }

  async connection(organizationId: string): Promise<BackupConnectionResponse> {
    const status = await readBackupStatus(this.db, organizationId);
    return {
      configured: status ? status.configured : null,
      issues: (status?.issues ?? []) as BackupConfigIssueValue[],
      keyFingerprint: status?.keyFingerprint ?? null,
      declaredAt: status ? iso(status.declaredAt) : null,
    };
  }

  async summary(owner: OwnerContext): Promise<BackupSummaryResponse> {
    const now = this.clock.now();
    const [connection, overview, schedule, workerSince] = await Promise.all([
      this.connection(owner.organizationId),
      readBackupOverview(this.db, owner.organizationId),
      readBackupScheduleFacts(this.db, { organizationId: owner.organizationId, now }),
      readRunningWorkerSince(this.db, now),
    ]);
    const settingsRow = schedule.settings;
    const active = await findActiveBackupRun(this.db);
    const lastBackupAt = overview.lastBackup?.finishedAt ? new Date(overview.lastBackup.finishedAt) : null;
    const lastPassedAt = overview.lastRestorePassed?.finishedAt ? new Date(overview.lastRestorePassed.finishedAt) : null;
    const settings = settingsResponse(settingsRow);
    const shown = [overview.lastBackup, overview.lastRestoreTest, overview.lastRestorePassed, overview.lastFinished, active?.organizationId === owner.organizationId ? active : undefined];
    const views = new Map((await loadBackupRunViews(this.db, owner.organizationId, shown.filter((row) => row !== undefined))).map((view) => [view.id, view]));
    const viewOf = (row: BackupRunRow | undefined): BackupRunResponse | null => (row ? (views.get(row.id) ?? null) : null);
    const lastBackup = viewOf(overview.lastBackup);
    const lastTest = viewOf(overview.lastRestoreTest);
    const lastPassed = viewOf(overview.lastRestorePassed);
    const attention = backupAttention(
      {
        ...backupStaleFacts(schedule, workerSince),
        configured: connection.configured === true,
        restoreTestEveryDays: settingsRow?.restoreTestEveryDays ?? null,
        lastRestorePassedAt: lastPassedAt,
        lastFinishedFailed: overview.lastFinished?.status === 'failed',
      },
      now,
    );
    const backupBlockedBy = connection.configured !== true ? ('NOT_CONFIGURED' as const) : active ? ('RUN_PENDING' as const) : null;
    const next = settingsRow ? nextBackupAt(now, settingsRow) : null;
    return {
      connection,
      external: false,
      rpoHours: BACKUP_RPO_HOURS,
      rtoHours: BACKUP_RTO_HOURS,
      lastBackup:
        lastBackup && lastBackupAt
          ? { ...lastBackup, ageHours: Math.max(0, Math.floor((now.getTime() - lastBackupAt.getTime()) / 3_600_000)), withinRpo: withinRpo(lastBackupAt, now) }
          : null,
      lastRestoreTest: lastTest ? { ...lastTest, withinRto: lastTest.durationMs === null ? null : withinRto(lastTest.durationMs) } : null,
      lastRestorePassed:
        lastPassed && lastPassedAt
          ? { ...lastPassed, ageDays: Math.max(0, Math.floor((now.getTime() - lastPassedAt.getTime()) / 86_400_000)) }
          : null,
      lastFailed: overview.lastFinished?.status === 'failed' ? viewOf(overview.lastFinished) : null,
      // un'esecuzione di un'altra azienda blocca comunque (una sola per tutto il database), ma non la si mostra
      active: viewOf(active),
      settings,
      nextBackupAt: next ? next.toISOString() : null,
      lastTurn: schedule.turn
        ? { date: schedule.turn.date, startsAt: schedule.turn.startsAt.toISOString(), state: schedule.turn.state, runId: schedule.turn.runId }
        : null,
      attention,
      backupAllowed: backupBlockedBy === null,
      backupBlockedBy,
      now: now.toISOString(),
    };
  }

  private async view(row: BackupRunRow): Promise<BackupRunResponse> {
    const [view] = await loadBackupRunViews(this.db, row.organizationId, [row]);
    if (!view) throw new Error('Esecuzione dei backup non letta');
    return view;
  }

  private async findOwn(owner: OwnerContext, id: string): Promise<BackupRunRow> {
    if (!isUuid(id)) throw notFound(RUN_NOT_FOUND);
    const row = await findBackupRun(this.db, owner.organizationId, id);
    if (!row) throw notFound(RUN_NOT_FOUND);
    return row;
  }

  async get(owner: OwnerContext, id: string): Promise<BackupRunDetailResponse> {
    const row = await this.findOwn(owner, id);
    const [source, tests, active, connection] = await Promise.all([
      row.sourceBackupId ? findBackupRun(this.db, owner.organizationId, row.sourceBackupId) : Promise.resolve(undefined),
      row.kind === 'backup' ? listRestoreTestsOf(this.db, owner.organizationId, row.id) : Promise.resolve([]),
      findActiveBackupRun(this.db),
      this.connection(owner.organizationId),
    ]);
    const blockedBy: BackupRunDetailResponse['restoreTestBlockedBy'] =
      row.kind !== 'backup'
        ? 'NOT_A_BACKUP'
        : row.status !== 'completed'
          ? 'NOT_COMPLETED'
          : row.fileRemovedAt
            ? 'FILE_REMOVED'
            : connection.configured !== true
              ? 'NOT_CONFIGURED'
              : active
                ? 'RUN_PENDING'
                : null;
    const [view, sourceView, restoreTests] = await Promise.all([
      this.view(row),
      source ? this.view(source) : null,
      loadBackupRunViews(this.db, owner.organizationId, tests),
    ]);
    return {
      ...view,
      sourceBackup: sourceView,
      restoreTests,
      restoreTestAllowed: blockedBy === null,
      restoreTestBlockedBy: blockedBy,
    };
  }

  private async requireConfigured(organizationId: string): Promise<void> {
    const connection = await this.connection(organizationId);
    if (connection.configured === true) return;
    throw new DomainError(
      'BACKUP_NOT_CONFIGURED',
      connection.configured === null
        ? 'Il worker non ha ancora dichiarato la configurazione dei backup: avvialo, poi riprova.'
        : 'I backup non sono configurati nel worker (chiave, cartella o comandi): esegui pnpm backup:setup e completa il .env.',
      undefined,
      undefined,
      undefined,
      { issues: connection.issues },
    );
  }

  private async pendingError(): Promise<never> {
    const active = await findActiveBackupRun(this.db);
    throw new DomainError(
      'BACKUP_RUN_PENDING',
      'Una copia o una prova di ripristino è già in coda o in corso: si fa una cosa alla volta.',
      undefined,
      undefined,
      undefined,
      active ? { runId: active.id } : undefined,
    );
  }

  /** «Copia adesso»: riga in coda e lavoro nella stessa transazione (202). */
  async create(owner: OwnerContext): Promise<BackupRunResponse> {
    await this.requireConfigured(owner.organizationId);
    const send = await this.queue.readyBackups();
    const now = this.clock.now();
    const row = await this.db.transaction(async (tx) => {
      const inserted = await insertBackupRun(tx, { organizationId: owner.organizationId, kind: 'backup', origin: 'manual', requestedBy: owner.userId, now });
      if ('conflict' in inserted) return null;
      await send(tx, { organizationId: owner.organizationId, runId: inserted.row.id });
      return inserted.row;
    });
    if (!row) return this.pendingError();
    return this.view(row);
  }

  /** «Prova il ripristino» di una copia riuscita col file ancora presente (202). */
  async restoreTest(owner: OwnerContext, id: string): Promise<BackupRunResponse> {
    const source = await this.findOwn(owner, id);
    if (source.kind !== 'backup' || source.status !== 'completed') {
      throw new DomainError('BACKUP_NOT_RESTORABLE', 'Si prova solo una copia riuscita.', 'id', undefined, undefined, { reason: source.kind !== 'backup' ? 'NOT_A_BACKUP' : 'NOT_COMPLETED' });
    }
    if (source.fileRemovedAt) {
      throw new DomainError('BACKUP_NOT_RESTORABLE', 'Il file di questa copia è stato tolto dalla rotazione: provane una più recente.', 'id', undefined, undefined, {
        reason: 'FILE_REMOVED',
      });
    }
    await this.requireConfigured(owner.organizationId);
    const send = await this.queue.readyBackups();
    const now = this.clock.now();
    const row = await this.db.transaction(async (tx) => {
      const inserted = await insertBackupRun(tx, {
        organizationId: owner.organizationId,
        kind: 'restore_test',
        origin: 'manual',
        requestedBy: owner.userId,
        sourceBackupId: source.id,
        now,
      });
      if ('conflict' in inserted) return null;
      await send(tx, { organizationId: owner.organizationId, runId: inserted.row.id });
      return inserted.row;
    });
    if (!row) return this.pendingError();
    return this.view(row);
  }

  async settings(owner: OwnerContext): Promise<BackupSettingsResponse> {
    return settingsResponse(await latestBackupSettings(this.db, owner.organizationId));
  }

  /**
   * Nuova versione delle impostazioni: valori controllati da `checkBackupSettings` (422 col campo), compare-and-set
   * sulla versione sotto il lock consultivo dell'azienda (409 su `expectedVersion`), audit `backup_settings_changed`
   * con il prima e il dopo nella stessa transazione.
   */
  async updateSettings(owner: OwnerContext, body: BackupSettingsUpdateRequest): Promise<BackupSettingsResponse> {
    const checked = checkBackupSettings(body);
    if (!checked.ok) throw new DomainError('BACKUP_SETTINGS_INVALID', checked.message, checked.field);
    const reason = body.reason?.trim() ? body.reason.trim() : null;
    const organizationId = owner.organizationId;
    const now = this.clock.now();
    await this.db.transaction(async (tx) => {
      await lockBackupSettings(tx, organizationId);
      const current = await latestBackupSettings(tx, organizationId);
      const version = current?.version ?? 0;
      if (version !== body.expectedVersion) {
        throw new DomainError(
          'BACKUP_SETTINGS_VERSION_CONFLICT',
          `Le impostazioni dei backup sono alla versione ${version}, non ${body.expectedVersion}: rileggile prima di salvare.`,
          'expectedVersion',
          undefined,
          undefined,
          { currentVersion: version },
        );
      }
      const row = await insertBackupSettingsVersion(tx, {
        organizationId,
        userId: owner.userId,
        version: version + 1,
        enabled: body.enabled,
        dailyTime: body.dailyTime,
        keepCount: body.keepCount,
        restoreTestEveryDays: body.restoreTestEveryDays,
        reason,
        now,
      });
      const values = (r: BackupSettingsVersionRow) => ({ enabled: r.enabled, dailyTime: r.dailyTime, keepCount: r.keepCount, restoreTestEveryDays: r.restoreTestEveryDays });
      await tx.insert(auditEvents).values({
        organizationId,
        kind: 'backup_settings_changed',
        actorKind: 'owner',
        actorUserId: owner.userId,
        reason,
        details: { backupSettingsVersionId: row.id, version: row.version, before: current ? values(current) : null, after: values(row) },
      });
    });
    return this.settings(owner);
  }

  async settingsVersions(owner: OwnerContext, query: BackupSettingsVersionsQuery): Promise<BackupSettingsVersionListResponse> {
    const { rows, total } = await listBackupSettingsVersions(this.db, { organizationId: owner.organizationId, limit: query.limit, offset: query.offset });
    return { items: rows.map(settingsVersionResponse), total, limit: query.limit, offset: query.offset };
  }
}
