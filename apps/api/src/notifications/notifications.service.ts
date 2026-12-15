import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  type ListResponse,
  NOTIFICATION_OPERATION,
  NOTIFIER_AGENT_KEY,
  type NotificationConnectionResponse,
  type NotificationDeliveryState,
  type NotificationListQuery,
  type NotificationMessageResponse,
  type NotificationMessageStatus,
  type NotificationResponse,
  type NotificationSettingsResponse,
  type NotificationSettingsUpdate,
  type NotificationStatus,
  type NotificationSummaryResponse,
  TELEGRAM_CHAT_RESOURCE,
} from '@iconweave/contracts';
import {
  ALWAYS_DELIVERED_KINDS,
  checkNotificationSettings,
  formatClockTime,
  isQuietTime,
  kindDisabled,
  NOTIFICATION_KIND_GROUP,
  NOTIFICATION_LINK_PATH,
  type NotificationKind,
  type NotificationSettings,
  notificationDueAt,
  notificationKey,
  parseClockTime,
} from '@iconweave/core';
import {
  and,
  count,
  desc,
  budgetNoticeFromRow,
  reportNoticeFromRow,
  digestFromRow,
  eq,
  inArray,
  loadNotificationChannel,
  loadNotificationSettings,
  type NotificationChannelRow,
  type NotificationRow,
  schema,
  sql,
} from '@iconweave/database';
import { emergencyStopState, previewDecision } from '@iconweave/integrations';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { iso, isoOrNull, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { QueueService } from '../imports/queue.service.js';

const { notifications, notificationMessages: messages, notificationSettings } = schema;

type MessageRow = typeof messages.$inferSelect;

const NOT_FOUND = 'Avviso non trovato.';
/** Finestra degli avvisi non riusciti contati nel riepilogo. */
const FAILED_RECENT_DAYS = 7;

/** Azione campione per la valutazione del permesso (stessa forma di quelle del worker, testo fisso). */
const sampleAction = (organizationId: string) => ({
  organizationId,
  agentKey: NOTIFIER_AGENT_KEY,
  logicalActionId: 'notification-permission-check',
  operationType: NOTIFICATION_OPERATION,
  payload: { chat: TELEGRAM_CHAT_RESOURCE, text: 'Iconweave OS' },
  maxCostCents: 0,
});

/** Ciò che serve per calcolare la situazione di consegna di un avviso in attesa: letto una volta per richiesta. */
interface DeliveryContext {
  now: Date;
  settings: NotificationSettings;
  channel: NotificationChannelRow | undefined;
  permissionAllowed: boolean;
}

/** Situazione di consegna (contratto: `NOTIFICATION_DELIVERY_STATES`), calcolata e mai salvata. */
export function deliveryOf(row: Pick<NotificationRow, 'kind' | 'status' | 'dueAt' | 'attempts' | 'lastErrorCode' | 'blockedCode'>, context: DeliveryContext): NotificationDeliveryState {
  if (row.status !== 'pending') return row.status as NotificationDeliveryState;
  const kind = row.kind as NotificationKind;
  if (!context.channel?.configured) return 'not_configured';
  if (context.channel.reconfigureCode) return 'reconfigure';
  if (!context.permissionAllowed) return 'permission_missing';
  const always = ALWAYS_DELIVERED_KINDS.includes(kind);
  const quiet = !always && isQuietTime(context.now, context.settings);
  if (Date.parse(row.dueAt) > context.now.getTime()) {
    if (row.attempts > 0 && row.lastErrorCode) return 'waiting_retry';
    return quiet ? 'quiet_hours' : 'scheduled';
  }
  return quiet ? 'quiet_hours' : 'due';
}

function toMessage(row: MessageRow, noticeCount: number): NotificationMessageResponse {
  return {
    id: row.id,
    status: row.status as NotificationMessageStatus,
    ledgerId: row.ledgerId,
    errorCode: row.errorCode,
    ruleCode: row.ruleCode,
    noticeCount,
    createdAt: iso(row.createdAt),
    finishedAt: isoOrNull(row.finishedAt),
  };
}

function toSettings(loaded: Awaited<ReturnType<typeof loadNotificationSettings>>): NotificationSettingsResponse {
  const { settings } = loaded;
  return {
    version: loaded.version,
    isDefault: loaded.version === 0,
    approvalsEnabled: settings.enabled.approvals,
    uncertainEnabled: settings.enabled.uncertain,
    failuresEnabled: settings.enabled.failures,
    digestEnabled: settings.enabled.digest,
    modelBudgetEnabled: settings.enabled.model_budget,
    agentReportsEnabled: settings.enabled.agent_reports,
    modelOverridesEnabled: settings.enabled.model_overrides,
    backupsEnabled: settings.enabled.backups,
    agentTasksEnabled: settings.enabled.agent_tasks,
    quietStart: formatClockTime(settings.quietStartMinute),
    quietEnd: formatClockTime(settings.quietEndMinute),
    digestAt: formatClockTime(settings.digestMinute),
    timeZone: 'Europe/Rome',
    updatedAt: loaded.updatedAt,
  };
}

/**
 * Notifiche Telegram viste dal proprietario: stato del collegamento (dichiarato dal worker, permesso dal Governor),
 * preferenze, avvisi con la situazione di consegna, riepilogo, avviso di prova. L'API non conosce token né
 * conversazione e non chiama Telegram: invia il worker, tramite il Tool Gateway.
 */
@Injectable()
export class NotificationsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(QueueService) private readonly queue: QueueService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private async deliveryContext(organizationId: string): Promise<DeliveryContext & { permission: NotificationConnectionResponse['permission'] }> {
    const now = this.clock.now();
    const [{ settings }, channel, decision] = await Promise.all([
      loadNotificationSettings(this.db, organizationId),
      loadNotificationChannel(this.db, organizationId),
      previewDecision(this.db, organizationId, sampleAction(organizationId), now),
    ]);
    const allowed = decision.outcome === 'ALLOW';
    return {
      now,
      settings,
      channel,
      permissionAllowed: allowed,
      permission: { operationType: NOTIFICATION_OPERATION, allowed, ruleCode: decision.ruleCode, reason: decision.reason },
    };
  }

  async connection(owner: OwnerContext): Promise<NotificationConnectionResponse> {
    const context = await this.deliveryContext(owner.organizationId);
    const stop = await emergencyStopState(this.db, owner.organizationId);
    const { channel } = context;
    return {
      resource: TELEGRAM_CHAT_RESOURCE,
      agentKey: NOTIFIER_AGENT_KEY,
      configured: !channel ? 'unknown' : channel.configured ? 'yes' : 'no',
      linkConfigured: channel ? channel.linkConfigured : null,
      declaredAt: isoOrNull(channel?.declaredAt ?? null),
      activeSince: isoOrNull(channel?.activeSince ?? null),
      permission: context.permission,
      reconfigureRequired: Boolean(channel?.reconfigureCode),
      reconfigureCode: channel?.reconfigureCode ?? null,
      reconfigureAt: isoOrNull(channel?.reconfigureAt ?? null),
      lastSentAt: isoOrNull(channel?.lastSentAt ?? null),
      emergencyStopActive: stop.active,
    };
  }

  async settings(owner: OwnerContext): Promise<NotificationSettingsResponse> {
    return toSettings(await loadNotificationSettings(this.db, owner.organizationId));
  }

  /**
   * Preferenze in sostituzione completa, con compare-and-set sulla versione. Nella stessa transazione gli avvisi in
   * attesa (mai ripresi dopo un errore) ricalcolano quando sono dovuti con il nuovo silenzio; quelli di un tipo spento
   * li supera il worker al giro successivo (non partono).
   */
  async updateSettings(owner: OwnerContext, body: NotificationSettingsUpdate): Promise<NotificationSettingsResponse> {
    // `modelBudgetEnabled`, `agentReportsEnabled`, `modelOverridesEnabled`, `backupsEnabled` e `agentTasksEnabled` assenti ⇒ resta il valore salvato (letto sotto
    // il lock della riga, nella transazione).
    const next: NotificationSettings = {
      enabled: {
        approvals: body.approvalsEnabled,
        uncertain: body.uncertainEnabled,
        failures: body.failuresEnabled,
        digest: body.digestEnabled,
        model_budget: body.modelBudgetEnabled ?? true,
        agent_reports: body.agentReportsEnabled ?? true,
        model_overrides: body.modelOverridesEnabled ?? true,
        backups: body.backupsEnabled ?? true,
        agent_tasks: body.agentTasksEnabled ?? true,
      },
      quietStartMinute: parseClockTime(body.quietStart) as number,
      quietEndMinute: parseClockTime(body.quietEnd) as number,
      digestMinute: parseClockTime(body.digestAt) as number,
    };
    const check = checkNotificationSettings(next);
    if (!check.ok) {
      throw check.issue === 'DIGEST_IN_QUIET_HOURS'
        ? new DomainError('DATA_INVALID', "L'ora del riepilogo cade nel silenzio notturno: scegli un'ora fuori dal silenzio.", 'digestAt')
        : new DomainError('DATA_INVALID', 'Orario non valido.', check.field === 'quietStartMinute' ? 'quietStart' : check.field === 'quietEndMinute' ? 'quietEnd' : 'digestAt');
    }
    const organizationId = owner.organizationId;
    const now = this.clock.now();
    await this.db.transaction(async (tx) => {
      const [current] = await tx.select().from(notificationSettings).where(eq(notificationSettings.organizationId, organizationId)).for('update');
      const version = current?.version ?? 0;
      if (body.modelBudgetEnabled === undefined && current) {
        next.enabled = { ...next.enabled, model_budget: current.modelBudgetEnabled };
      }
      if (body.agentReportsEnabled === undefined && current) {
        next.enabled = { ...next.enabled, agent_reports: current.agentReportsEnabled };
      }
      if (body.modelOverridesEnabled === undefined && current) {
        next.enabled = { ...next.enabled, model_overrides: current.modelOverridesEnabled };
      }
      if (body.backupsEnabled === undefined && current) {
        next.enabled = { ...next.enabled, backups: current.backupsEnabled };
      }
      if (body.agentTasksEnabled === undefined && current) {
        next.enabled = { ...next.enabled, agent_tasks: current.agentTasksEnabled };
      }
      if (version !== body.expectedVersion) {
        throw new DomainError(
          'NOTIFICATION_SETTINGS_VERSION_CONFLICT',
          `Le preferenze sono alla versione ${version}, non ${body.expectedVersion}: rileggile prima di salvare.`,
          'expectedVersion',
        );
      }
      const values = {
        approvalsEnabled: next.enabled.approvals,
        uncertainEnabled: next.enabled.uncertain,
        failuresEnabled: next.enabled.failures,
        digestEnabled: next.enabled.digest,
        modelBudgetEnabled: next.enabled.model_budget,
        agentReportsEnabled: next.enabled.agent_reports,
        modelOverridesEnabled: next.enabled.model_overrides,
        backupsEnabled: next.enabled.backups,
        agentTasksEnabled: next.enabled.agent_tasks,
        quietStartMinute: next.quietStartMinute,
        quietEndMinute: next.quietEndMinute,
        digestMinute: next.digestMinute,
        updatedBy: owner.userId,
        updatedAt: now.toISOString(),
      };
      if (current) {
        await tx
          .update(notificationSettings)
          .set({ ...values, version: version + 1 })
          .where(and(eq(notificationSettings.organizationId, organizationId), eq(notificationSettings.version, version)));
      } else {
        await tx.insert(notificationSettings).values({ organizationId, ...values, version: 1 });
      }
      const pending = await tx
        .select({ id: notifications.id, kind: notifications.kind, maturedAt: notifications.maturedAt, dueAt: notifications.dueAt })
        .from(notifications)
        .where(and(eq(notifications.organizationId, organizationId), eq(notifications.status, 'pending'), eq(notifications.attempts, 0)));
      for (const row of pending) {
        const kind = row.kind as NotificationKind;
        if (kindDisabled(kind, next)) continue;
        const dueAt = notificationDueAt(kind, new Date(row.maturedAt), next).toISOString();
        if (Date.parse(dueAt) !== Date.parse(row.dueAt)) {
          await tx
            .update(notifications)
            .set({ dueAt })
            .where(and(eq(notifications.organizationId, organizationId), eq(notifications.id, row.id), eq(notifications.status, 'pending')));
        }
      }
    });
    return this.settings(owner);
  }

  private async withMessages(organizationId: string, rows: NotificationRow[], context: DeliveryContext): Promise<NotificationResponse[]> {
    const messageIds = [...new Set(rows.map((row) => row.messageId).filter((id): id is string => id !== null))];
    const found =
      messageIds.length === 0 ? [] : await this.db.select().from(messages).where(and(eq(messages.organizationId, organizationId), inArray(messages.id, messageIds)));
    const counts =
      messageIds.length === 0
        ? []
        : await this.db
            .select({ messageId: notifications.messageId, n: count() })
            .from(notifications)
            .where(and(eq(notifications.organizationId, organizationId), inArray(notifications.messageId, messageIds)))
            .groupBy(notifications.messageId);
    const byId = new Map(found.map((row) => [row.id, row]));
    const countOf = new Map(counts.map((row) => [row.messageId, row.n]));
    return rows.map((row) => {
      const kind = row.kind as NotificationKind;
      const message = row.messageId ? byId.get(row.messageId) : undefined;
      return {
        id: row.id,
        kind,
        group: NOTIFICATION_KIND_GROUP[kind],
        status: row.status as NotificationStatus,
        delivery: deliveryOf(row, context),
        linkPath: NOTIFICATION_LINK_PATH[kind],
        maturedAt: iso(row.maturedAt),
        dueAt: iso(row.dueAt),
        finishedAt: isoOrNull(row.finishedAt),
        attempts: row.attempts,
        blockedCode: row.status === 'pending' ? row.blockedCode : null,
        lastErrorCode: row.lastErrorCode,
        requestedBy: row.requestedBy,
        digest: digestFromRow(row),
        budget: (() => {
          const budget = budgetNoticeFromRow(row);
          return budget && row.subjectId ? { ...budget, budgetVersionId: row.subjectId } : null;
        })(),
        report: reportNoticeFromRow(row),
        message: message ? toMessage(message, countOf.get(message.id) ?? 0) : null,
      };
    });
  }

  async list(owner: OwnerContext, query: NotificationListQuery): Promise<ListResponse<NotificationResponse>> {
    const where = and(
      eq(notifications.organizationId, owner.organizationId),
      query.kind ? eq(notifications.kind, query.kind) : undefined,
      query.status ? eq(notifications.status, query.status) : undefined,
    );
    const [rows, [total], context] = await Promise.all([
      this.db.select().from(notifications).where(where).orderBy(desc(notifications.createdAt), desc(notifications.id)).limit(query.limit).offset(query.offset),
      this.db.select({ n: count() }).from(notifications).where(where),
      this.deliveryContext(owner.organizationId),
    ]);
    return { items: await this.withMessages(owner.organizationId, rows, context), total: total?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  async get(owner: OwnerContext, id: string): Promise<NotificationResponse> {
    if (!isUuid(id)) throw notFound(NOT_FOUND);
    const [row] = await this.db.select().from(notifications).where(and(eq(notifications.organizationId, owner.organizationId), eq(notifications.id, id)));
    if (!row) throw notFound(NOT_FOUND);
    const [response] = await this.withMessages(owner.organizationId, [row], await this.deliveryContext(owner.organizationId));
    return response as NotificationResponse;
  }

  /** Riepilogo per la Home e per la fascia delle notifiche: ciò che non è partito, in numeri. */
  async summary(owner: OwnerContext): Promise<NotificationSummaryResponse> {
    const context = await this.deliveryContext(owner.organizationId);
    const since = new Date(context.now.getTime() - FAILED_RECENT_DAYS * 86_400_000).toISOString();
    const [row] = await this.db.execute<{ pending: number; sending: number; uncertain: number; failed_recent: number }>(sql`
      select count(*) filter (where status = 'pending')::int as pending,
             count(*) filter (where status = 'sending')::int as sending,
             count(*) filter (where status = 'uncertain')::int as uncertain,
             count(*) filter (where status = 'failed' and finished_at >= ${since}::timestamptz)::int as failed_recent
      from notifications where organization_id = ${owner.organizationId}`);
    const pending = row?.pending ?? 0;
    const blocked = !context.channel?.configured || context.channel.reconfigureCode || !context.permissionAllowed ? pending : 0;
    return {
      waiting: pending + (row?.sending ?? 0),
      blocked,
      uncertain: row?.uncertain ?? 0,
      failedRecent: row?.failed_recent ?? 0,
      lastSentAt: isoOrNull(context.channel?.lastSentAt ?? null),
      reconfigureRequired: Boolean(context.channel?.reconfigureCode),
    };
  }

  /**
   * Avviso di prova: parte al prossimo giro del worker (accodato nella stessa transazione), anche nel silenzio
   * notturno. Solo con le notifiche dichiarate configurate dal worker e senza un'altra prova in attesa.
   */
  async test(owner: OwnerContext): Promise<NotificationResponse> {
    const organizationId = owner.organizationId;
    const now = this.clock.now();
    const send = await this.queue.readyNotificationTick();
    const id = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`iconweave:notifications:${organizationId}`}))`);
      const channel = await loadNotificationChannel(tx, organizationId);
      if (!channel?.configured) {
        throw new DomainError(
          'NOTIFICATIONS_NOT_CONFIGURED',
          'Le notifiche non sono configurate nel worker: esegui pnpm telegram:setup nel tuo terminale e riavvia il worker.',
        );
      }
      const [open] = await tx
        .select({ id: notifications.id })
        .from(notifications)
        .where(and(eq(notifications.organizationId, organizationId), eq(notifications.kind, 'test'), inArray(notifications.status, ['pending', 'sending'])))
        .limit(1);
      if (open) throw new DomainError('NOTIFICATION_TEST_PENDING', "C'è già un avviso di prova in attesa: aspetta il suo esito.");
      const subject = randomUUID();
      const at = now.toISOString();
      const [inserted] = await tx
        .insert(notifications)
        .values({
          organizationId,
          kind: 'test',
          key: notificationKey('test', subject),
          subjectId: subject,
          status: 'pending',
          maturedAt: at,
          dueAt: at,
          requestedBy: owner.userId,
        })
        .returning({ id: notifications.id });
      if (!inserted) throw new Error('Avviso di prova non creato');
      await send(tx);
      return inserted.id;
    });
    return this.get(owner, id);
  }
}
