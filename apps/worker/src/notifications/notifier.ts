import { randomUUID } from 'node:crypto';
import { CONNECTION_REFUSED_CODES, NOTIFICATION_OPERATION, NOTIFIER_AGENT_KEY, TELEGRAM_CHAT_RESOURCE } from '@iconweave/contracts';
import {
  type AgentBudgetFacts,
  agentBudgetStatus,
  backupStaleCode,
  type BudgetFacts,
  type ConnectionNoticeFacts,
  type ContinuousPresence,
  continuePresence,
  crossedThresholds,
  deliverableNotices,
  digestDueDate,
  formatEurAmount,
  kindDisabled,
  type DigestCounts,
  messageContent,
  noticeOnHold,
  NOTIFICATION_EVENT_LOOKBACK_HOURS,
  OVERRIDE_RENEW_WINDOW_MS,
  type NotificationFacts,
  type NotificationKind,
  type NotificationSettings,
  notificationKey,
  notificationText,
  planNotifications,
  planSendFailure,
  romeDate,
  stillRelevant,
} from '@iconweave/core';
import {
  agentBudgetLimitOf,
  agentBudgetNoticeFromRow,
  and,
  backupStaleFacts,
  budgetLimitsFromRow,
  budgetNoticeFromRow,
  type Database,
  declareNotificationChannel,
  digestFromRow,
  eq,
  inArray,
  isNotNull,
  latestAgentBudgets,
  latestModelBudget,
  loadFinanceDashboard,
  loadNotificationChannel,
  loadNotificationSettings,
  type NotificationRow,
  readAgentBudgetUsage,
  readAgentTaskNotices,
  readBackupScheduleFacts,
  readConnectionNotices,
  readModelBudgetUsage,
  readSkippedReports,
  reportNoticeFromRow,
  safeErrorLabel,
  schema,
  sql,
} from '@iconweave/database';
import { type GatewayResult, GovernanceError, previewDecision, type ToolGateway, uncertainSince } from '@iconweave/integrations';
import type { QueueLogger } from '../fic/queue.js';

// Notifiche Telegram al proprietario: un controllo periodico (ogni minuto) che, per ogni azienda,
// 1. legge lo stato con poche letture aggregate (consensi in attesa, azioni incerte, esecuzioni fallite, arresti),
// 2. crea gli avvisi dovuti, una volta sola per chiave (ripetibile: at-least-once),
// 3. raggruppa in un solo messaggio ciò che è dovuto adesso (silenzio notturno compreso) e lo manda tramite il Tool
//    Gateway a nome dell'agente `notifier`, senza transazioni aperte durante la chiamata,
// 4. registra l'esito: inviato, incerto (nessun reinvio), non riuscito (ripresa dei soli errori transitori con un
//    messaggio nuovo), negato dal Governor (l'avviso resta in attesa con il motivo).
// Il controllo non legge nulla da Telegram e non accetta nulla dall'esterno (regole 3 e 11). Quando l'invio sarebbe
// negato (capability mancante), il Gateway non si chiama: nessuna riga d'audit a ogni giro.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

const { notifications, notificationMessages: messages, notificationChannel: channel, externalActionLedger: ledger } = schema;

/** Esito di un giro per un'azienda, per le prove e per il log. */
export interface NotificationTickOutcome {
  organizationId: string;
  created: number;
  obsolete: number;
  /** Messaggi creati in questo giro (al più uno). */
  messagesCreated: number;
  /** Esiti dei messaggi portati avanti in questo giro (nuovi o ripresi dopo un'interruzione). */
  sent: GatewayResult['status'][];
  /** Regola o codice per cui gli avvisi dovuti restano fermi, se lo sono. */
  blockedCode: string | null;
}

export interface NotifierOptions {
  db: Database;
  gateway: ToolGateway;
  /** Fornitore Telegram registrato nel Gateway (token e conversazione validi). */
  configured: boolean;
  /** Base dei link (`PUBLIC_WEB_URL` validato), oppure null: messaggi senza link. */
  linkBase: string | null;
  logger: QueueLogger;
  /**
   * Numero dei segnali attivi del cruscotto per l'anno in corso (predefinito: la stessa composizione dell'API,
   * `loadFinanceDashboard`). Sostituibile solo nelle prove.
   */
  countSignals?: (organizationId: string, now: Date) => Promise<number>;
  /** Collegamenti da rinnovare e tornati (predefinito: `readConnectionNotices`). Sostituibile solo nelle prove. */
  readConnections?: typeof readConnectionNotices;
}

const UNCERTAIN_STATUSES = ['UNKNOWN', 'RECONCILING'] as const;
const OPEN_STATUSES = ['pending', 'sending'] as const;

/** Azione del notificatore per un messaggio: il payload contiene solo l'alias della conversazione e il testo. */
export function notificationAction(organizationId: string, logicalActionId: string, text: string) {
  return {
    organizationId,
    agentKey: NOTIFIER_AGENT_KEY,
    logicalActionId,
    operationType: NOTIFICATION_OPERATION,
    payload: { chat: TELEGRAM_CHAT_RESOURCE, text },
    maxCostCents: 0,
  };
}

/** Azione campione per l'anteprima del Governor (stessa operazione, agente e risorsa). */
const sampleAction = (organizationId: string) => notificationAction(organizationId, 'notification-permission-check', 'Iconweave OS');

export class Notifier {
  private readonly db: Database;
  private readonly gateway: ToolGateway;
  private readonly logger: QueueLogger;
  readonly configured: boolean;
  readonly linkBase: string | null;
  private readonly countSignals: (organizationId: string, now: Date) => Promise<number>;
  private readonly readConnections: typeof readConnectionNotices;
  /** Da quando questo processo vede passare i giri senza buchi (un computer che dorme ne lascia uno). */
  private presence: ContinuousPresence | null = null;

  constructor(options: NotifierOptions) {
    this.countSignals =
      options.countSignals ?? (async (organizationId, now) => (await loadFinanceDashboard(options.db, { organizationId, now })).signals.length);
    this.readConnections = options.readConnections ?? readConnectionNotices;
    this.db = options.db;
    this.gateway = options.gateway;
    this.logger = options.logger;
    this.configured = options.configured;
    this.linkBase = options.linkBase;
  }

  /** All'avvio: dichiara per ogni azienda se le notifiche sono configurate (scrive solo se qualcosa cambia). */
  async declare(now: Date): Promise<void> {
    const orgs = await this.db.select({ id: schema.organizations.id }).from(schema.organizations);
    for (const org of orgs) {
      await declareNotificationChannel(this.db, {
        organizationId: org.id,
        configured: this.configured,
        linkConfigured: this.linkBase !== null,
        now,
      });
    }
  }

  /** Un giro del controllo periodico, per tutte le aziende dichiarate configurate. */
  async tick(now: Date): Promise<NotificationTickOutcome[]> {
    if (!this.configured) return [];
    const rows = await this.db.select({ organizationId: channel.organizationId }).from(channel).where(eq(channel.configured, true));
    const outcomes: NotificationTickOutcome[] = [];
    for (const row of rows) outcomes.push(await this.tickOrganization(row.organizationId, now));
    return outcomes;
  }

  async tickOrganization(organizationId: string, now: Date): Promise<NotificationTickOutcome> {
    this.presence = continuePresence(this.presence, now);
    const planned = await this.db.transaction((tx) => this.plan(tx, organizationId, now));
    const sent: GatewayResult['status'][] = [];
    // Messaggi da portare avanti: quello appena creato e quelli rimasti in invio (worker interrotto prima dell'esito).
    const open = await this.db
      .select()
      .from(messages)
      .where(and(eq(messages.organizationId, organizationId), eq(messages.status, 'sending')))
      .orderBy(messages.createdAt);
    for (const message of open) {
      const status = await this.drive(organizationId, message, now);
      if (status) sent.push(status);
    }
    await this.syncUncertain(organizationId, now);
    return { organizationId, ...planned, sent };
  }

  /** Fatti, avvisi nuovi, avvisi superati, messaggio: tutto in una transazione, sotto un lock per azienda. */
  private async plan(tx: Transaction, organizationId: string, now: Date) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`iconweave:notifications:${organizationId}`}))`);
    const state = await loadNotificationChannel(tx, organizationId);
    const result = { created: 0, obsolete: 0, messagesCreated: 0, blockedCode: null as string | null };
    if (!state?.configured || !state.activeSince) return result;
    const { settings } = await loadNotificationSettings(tx, organizationId);
    const lookback = now.getTime() - NOTIFICATION_EVENT_LOOKBACK_HOURS * 3_600_000;
    const cutoff = new Date(Math.max(lookback, Date.parse(state.activeSince))).toISOString();

    const facts = await this.readFacts(tx, organizationId, now, cutoff, settings);
    const open = await tx
      .select()
      .from(notifications)
      .where(and(eq(notifications.organizationId, organizationId), inArray(notifications.status, [...OPEN_STATUSES])));

    // Avvisi nuovi: chiavi candidate meno quelle già presenti (una lettura).
    const candidates = planNotifications({ facts, existingKeys: new Set(), settings, now }).map((draft) => draft.key);
    const existing =
      candidates.length === 0
        ? []
        : await tx
            .select({ key: notifications.key })
            .from(notifications)
            .where(and(eq(notifications.organizationId, organizationId), inArray(notifications.key, candidates)));
    const drafts = planNotifications({ facts, existingKeys: new Set(existing.map((row) => row.key)), settings, now });
    const inserted =
      drafts.length === 0
        ? []
        : await tx
            .insert(notifications)
            .values(
              drafts.map((draft) => ({
                organizationId,
                kind: draft.kind,
                key: draft.key,
                subjectId: draft.subjectId,
                status: draft.status,
                maturedAt: draft.maturedAt.toISOString(),
                dueAt: draft.dueAt.toISOString(),
                finishedAt: draft.status === 'skipped' ? now.toISOString() : null,
                digestDueToday: draft.digest?.dueToday ?? null,
                digestOverdue: draft.digest?.overdue ?? null,
                digestApprovals: draft.digest?.approvalsPending ?? null,
                digestUncertain: draft.digest?.uncertainActions ?? null,
                digestSignals: draft.digest?.signals ?? null,
                digestConnections: draft.digest?.connections ?? null,
                // Spesa: numeri del tetto generale, oppure di quello dell'agente (con l'agente).
                budgetMonth: draft.budget?.month ?? draft.agentBudget?.month ?? null,
                budgetThreshold: draft.budget?.threshold ?? draft.agentBudget?.threshold ?? null,
                budgetCommittedEur: draft.budget?.committedEur ?? draft.agentBudget?.committedEur ?? null,
                budgetLimitEur: draft.budget?.limitEur ?? draft.agentBudget?.limitEur ?? null,
                budgetAgentKey: draft.agentBudget?.agentKey ?? null,
                reportTaskKey: draft.report?.taskKey ?? null,
                reportLevel: draft.report?.level ?? null,
                reportReason: draft.report?.reason ?? null,
              })),
            )
            .onConflictDoNothing()
            .returning();
    result.created = inserted.length;

    // Avvisi in attesa non più veri, o con il tipo spento nel frattempo nelle preferenze: superati, non partono.
    const pending = [...open, ...inserted].filter((row) => row.status === 'pending');
    const stale = pending.filter(
      (row) =>
        kindDisabled(row.kind as NotificationKind, settings) ||
        !stillRelevant({ kind: row.kind as NotificationKind, subjectId: row.subjectId, key: row.key }, facts),
    );
    if (stale.length > 0) {
      await tx
        .update(notifications)
        .set({ status: 'obsolete', finishedAt: now.toISOString() })
        .where(and(eq(notifications.organizationId, organizationId), eq(notifications.status, 'pending'), inArray(notifications.id, stale.map((row) => row.id))));
    }
    result.obsolete = stale.length;
    const staleIds = new Set(stale.map((row) => row.id));
    // Un avviso ancora valido ma da non mandare adesso (la copia dovuta è in corso o sta per partire) resta in attesa.
    const waiting = pending.filter((row) => !staleIds.has(row.id) && !noticeOnHold({ kind: row.kind as NotificationKind, subjectId: row.subjectId }, facts));
    const due = deliverableNotices(
      waiting.map((row) => ({ ...row, kind: row.kind as NotificationKind, dueAt: new Date(row.dueAt) })),
      now,
      settings,
    );
    if (due.length === 0) return result;

    // Fermi: bot da riconfigurare, oppure il Governor negherebbe (anteprima senza audit). Il motivo resta sull'avviso.
    let blocked: string | null = state.reconfigureCode ? 'RECONFIGURE_REQUIRED' : null;
    if (!blocked) {
      const decision = await previewDecision(tx, organizationId, sampleAction(organizationId), now);
      if (decision.outcome !== 'ALLOW') blocked = decision.ruleCode;
    }
    if (blocked) {
      await tx
        .update(notifications)
        .set({ blockedCode: blocked })
        .where(
          and(
            eq(notifications.organizationId, organizationId),
            eq(notifications.status, 'pending'),
            inArray(notifications.id, due.map((row) => row.id)),
            sql`${notifications.blockedCode} is distinct from ${blocked}`,
          ),
        );
      result.blockedCode = blocked;
      return result;
    }

    const id = randomUUID();
    const [message] = await tx
      .insert(messages)
      .values({ id, organizationId, logicalActionId: `notification:${id}`, linkBase: this.linkBase })
      .returning();
    if (!message) throw new Error('Messaggio non creato');
    await tx
      .update(notifications)
      .set({ status: 'sending', messageId: message.id, blockedCode: null })
      .where(and(eq(notifications.organizationId, organizationId), eq(notifications.status, 'pending'), inArray(notifications.id, due.map((row) => row.id))));
    result.messagesCreated = 1;
    return result;
  }

  /** Letture aggregate dello stato: identificativi e conteggi, mai contenuti. */
  private async readFacts(tx: Transaction, organizationId: string, now: Date, cutoff: string, settings: NotificationSettings): Promise<NotificationFacts> {
    const approvals = await tx
      .select({ id: schema.approvals.id })
      .from(schema.approvals)
      .where(
        and(
          eq(schema.approvals.organizationId, organizationId),
          eq(schema.approvals.status, 'PENDING'),
          // tetto giornaliero: si avvisa solo di una richiesta presentata, mai di una in coda
          isNotNull(schema.approvals.presentedAt),
        ),
      );
    // Azioni incerte, escluse le notifiche stesse: un invio incerto non genera un avviso di «azione da chiarire».
    const uncertain = await tx
      .select({ id: ledger.id, updatedAt: ledger.updatedAt, operationType: ledger.operationType })
      .from(ledger)
      .where(and(eq(ledger.organizationId, organizationId), inArray(ledger.status, [...UNCERTAIN_STATUSES])));
    const actionable = uncertain.filter((row) => row.operationType !== NOTIFICATION_OPERATION);
    const since = await uncertainSince(tx, organizationId, actionable.map((row) => row.id));
    const runs = await tx.execute<{ source: 'import' | 'mail' | 'calendar'; id: string; finished_at: string; outcome_code: string | null }>(sql`
      select 'import' as source, id, finished_at, outcome_code from import_runs
        where organization_id = ${organizationId} and status = 'failed' and source = 'fatture_in_cloud' and finished_at >= ${cutoff}::timestamptz
      union all
      select 'mail', id, finished_at, outcome_code from mail_runs
        where organization_id = ${organizationId} and status = 'failed' and finished_at >= ${cutoff}::timestamptz
      union all
      select 'calendar', id, finished_at, outcome_code from calendar_sync_runs
        where organization_id = ${organizationId} and status = 'failed' and finished_at >= ${cutoff}::timestamptz`);
    // Credenziali rifiutate: non un errore per tentativo, ma lo stato del collegamento (un avviso per serie, più sotto).
    const refusedCodes = { import: CONNECTION_REFUSED_CODES.fatture_in_cloud, mail: CONNECTION_REFUSED_CODES.mail, calendar: CONNECTION_REFUSED_CODES.calendar };
    const failed = [...runs].filter((row) => row.outcome_code === null || !refusedCodes[row.source].includes(row.outcome_code));
    const connections = await this.connectionFacts(tx, organizationId, cutoff);
    const stops = await tx
      .select({ id: schema.auditEvents.id, kind: schema.auditEvents.kind, createdAt: schema.auditEvents.createdAt })
      .from(schema.auditEvents)
      .where(
        and(
          eq(schema.auditEvents.organizationId, organizationId),
          inArray(schema.auditEvents.kind, ['emergency_stop_activated', 'emergency_stop_released']),
          sql`${schema.auditEvents.createdAt} >= ${cutoff}::timestamptz`,
        ),
      );
    // Rapporti pianificati finiti dopo il limite (mai quelli chiesti a mano): solo identificativo, compito, esito e
    // codici chiusi; lo stato del rapporto completato è un valore dello schema, mai il testo del modello.
    const reports = await tx.execute<{ id: string; task_key: string; status: 'completed' | 'failed' | 'denied'; level: string | null; outcome_code: string | null }>(sql`
      select id, task_key, status, output->>'status' as level, outcome_code from agent_reports
        where organization_id = ${organizationId} and origin = 'scheduled' and status in ('completed', 'failed', 'denied')
          and finished_at >= ${cutoff}::timestamptz`);
    // Forzature dei modelli ATTIVE entrate nella finestra del rinnovo: non revocate, non scadute, con la voce ancora
    // nell'assegnazione corrente dell'agente (non superate) e senza una forzatura più recente valida per la stessa terna
    // agente–compito–voce (un rinnovo lascia la vecchia riga attiva fino alla sua scadenza). Solo gli identificativi.
    const windowEnd = new Date(now.getTime() + OVERRIDE_RENEW_WINDOW_MS).toISOString();
    const expiring = await tx.execute<{ id: string }>(sql`
      select o.id from model_data_class_overrides o
        where o.organization_id = ${organizationId} and o.revoked_at is null
          and o.expires_at > ${now.toISOString()}::timestamptz and o.expires_at <= ${windowEnd}::timestamptz
          and exists (
            select 1 from (
              select m.primary_entry_id, m.fallback_entry_id from model_assignments m
                where m.organization_id = o.organization_id and m.agent_id = o.agent_id
                order by m.version desc limit 1
            ) c
            where o.entry_id in (c.primary_entry_id, c.fallback_entry_id))
          and not exists (
            select 1 from model_data_class_overrides n
              where n.organization_id = o.organization_id and n.agent_id = o.agent_id and n.task_key = o.task_key
                and n.entry_id = o.entry_id and n.id <> o.id and n.revoked_at is null and n.expires_at > o.expires_at)
        order by o.expires_at, o.id`);
    const backups = await this.backupFacts(tx, organizationId, now, cutoff);
    let digest: DigestCounts | null = null;
    const digestDate = digestDueDate(now, settings);
    if (digestDate !== null) {
      const [already] = await tx
        .select({ id: notifications.id })
        .from(notifications)
        .where(and(eq(notifications.organizationId, organizationId), eq(notifications.key, notificationKey('digest', digestDate))))
        .limit(1);
      if (!already) {
        const today = romeDate(now);
        const [deadlines] = await tx.execute<{ due_today: number; overdue: number }>(sql`
          select count(*) filter (where due_on = ${today}::date)::int as due_today,
                 count(*) filter (where due_on < ${today}::date)::int as overdue
          from deadlines where organization_id = ${organizationId} and status = 'open'`);
        digest = {
          dueToday: deadlines?.due_today ?? 0,
          overdue: deadlines?.overdue ?? 0,
          approvalsPending: approvals.length,
          uncertainActions: uncertain.length,
          signals: await this.signalCount(organizationId, now),
          connections: connections?.refused.length ?? null,
        };
      }
    }
    return {
      budget: await this.budgetFacts(tx, organizationId, now),
      agentBudgets: await this.agentBudgetFacts(tx, organizationId, now),
      pendingApprovalIds: approvals.map((row) => row.id),
      uncertainActions: actionable.map((row) => ({
        ledgerId: row.id,
        uncertainSince: new Date(since.get(row.id) ?? row.updatedAt),
      })),
      failedRuns: failed.map((row) => ({ source: row.source, runId: row.id, finishedAt: new Date(row.finished_at) })),
      emergencyStopEvents: stops.map((row) => ({
        auditEventId: row.id,
        kind: row.kind === 'emergency_stop_activated' ? ('activated' as const) : ('released' as const),
        at: new Date(row.createdAt),
      })),
      digest,
      scheduledReports: [...reports].map((row) => ({
        reportId: row.id,
        taskKey: row.task_key,
        outcome: row.status,
        level: row.level,
        outcomeCode: row.outcome_code,
      })),
      expiringOverrideIds: [...expiring].map((row) => row.id),
      ...backups,
      // Compiti degli agenti (migrazione 0075): proposte, chiusure, domande e battito fermo, dalle regole di chi li mostra.
      agentTasks: await readAgentTaskNotices(tx, { organizationId, now }),
      // Rapporti pianificati che non partono per un motivo che toglie solo il proprietario (migrazione 0077).
      skippedReports: await readSkippedReports(tx, { organizationId, cutoff }),
      // Collegamenti con le credenziali rifiutate, o tornati a funzionare (migrazione 0079).
      connections,
    };
  }

  /**
   * Backup: esecuzioni non riuscite dopo il limite e, se vecchia per `backupStaleCode`, l'ultima copia riuscita (mai una
   * copia con la pianificazione accesa ⇒ la versione delle impostazioni). La presenza continua viene da questo processo, lo
   * stesso che fa partire le copie: al risveglio il conto della tolleranza riparte. Un avviso «copia vecchia» già in attesa
   * è superato se nel frattempo c'è una copia più nuova, e aspetta se la copia è in corso o sta per partire.
   */
  private async backupFacts(
    tx: Transaction,
    organizationId: string,
    now: Date,
    cutoff: string,
  ): Promise<Required<Pick<NotificationFacts, 'backupProblemIds' | 'supersededBackupIds' | 'heldBackupId'>>> {
    const failed = await tx.execute<{ id: string }>(sql`
      select id from backup_runs
        where organization_id = ${organizationId} and status = 'failed' and finished_at >= ${cutoff}::timestamptz`);
    const schedule = await readBackupScheduleFacts(tx, { organizationId, now });
    const current = schedule.lastBackup?.id ?? (schedule.settings?.enabled ? schedule.settings.id : null);
    const stale = current !== null && backupStaleCode(backupStaleFacts(schedule, this.presence?.since ?? null), now) !== null;
    const superseded = await tx.execute<{ id: string }>(sql`
      select n.subject_id as id from notifications n
        where n.organization_id = ${organizationId} and n.kind = 'backup_failed' and n.status = 'pending'
          and n.subject_id is distinct from ${current}::uuid
          and not exists (select 1 from backup_runs r
                            where r.organization_id = n.organization_id and r.id = n.subject_id and r.status = 'failed')`);
    return {
      backupProblemIds: [...[...failed].map((row) => row.id), ...(stale ? [current] : [])],
      supersededBackupIds: [...superseded].map((row) => row.id),
      heldBackupId: stale ? null : current,
    };
  }

  /**
   * Collegamenti da rinnovare e tornati, oppure null se la lettura non riesce: gli altri avvisi e il riepilogo partono lo
   * stesso. Dentro un savepoint, così un errore SQL non rompe la transazione del giro.
   */
  private async connectionFacts(tx: Transaction, organizationId: string, cutoff: string): Promise<ConnectionNoticeFacts | null> {
    try {
      return await tx.transaction((savepoint) => this.readConnections(savepoint, { organizationId, cutoff }));
    } catch (error) {
      this.logger.warn(`Notifiche: stato dei collegamenti non letto (${safeErrorLabel(error)}); nessun avviso su di loro in questo giro.`);
      return null;
    }
  }

  /**
   * Spesa dei modelli nel mese di Roma rispetto al tetto in vigore: impegnato (costo delle chiamate chiuse più le
   * prenotazioni aperte, la stessa somma della prenotazione) e soglie raggiunte, solo numeri. Senza tetto ⇒ nessun avviso
   * (lo dice la Home). Solo le soglie del mese: il giorno riparte ogni giorno e non avvisa.
   */
  private async budgetFacts(tx: Transaction, organizationId: string, now: Date): Promise<BudgetFacts | null> {
    const row = await latestModelBudget(tx, organizationId);
    if (!row) return null;
    const limits = budgetLimitsFromRow(row);
    const usage = await readModelBudgetUsage(tx, { organizationId, now });
    const crossed = crossedThresholds(usage.month.committed, limits.monthlyEur, limits.alertThresholds);
    if (crossed.length === 0) return null;
    return {
      versionId: limits.versionId,
      month: usage.month.label,
      committedEur: formatEurAmount(usage.month.committed),
      limitEur: row.monthlyLimitEur,
      crossed,
    };
  }

  /**
   * Tetto mensile degli agenti (puntata 86): per ogni agente con un tetto proprio maggiore di zero, l'impegnato del mese
   * di Roma delle sue chiamate e le soglie raggiunte (80 e 100), solo numeri. Un tetto zero non avvisa (l'agente è fermo
   * per scelta del proprietario, lo dice la Home); nessun tetto proprio ⇒ nessun avviso.
   */
  private async agentBudgetFacts(tx: Transaction, organizationId: string, now: Date): Promise<AgentBudgetFacts[]> {
    const versions = await latestAgentBudgets(tx, organizationId);
    if (versions.size === 0) return [];
    const usage = await readAgentBudgetUsage(tx, { organizationId, now });
    const facts: AgentBudgetFacts[] = [];
    for (const [agentKey, row] of versions) {
      const limitEur = agentBudgetLimitOf(row);
      if (limitEur === null || limitEur <= 0n || row.monthlyLimitEur === null) continue;
      const committed = usage.byAgent.get(agentKey)?.committed ?? 0n;
      const status = agentBudgetStatus({ limitEur, committedEur: committed });
      if (status.crossed.length === 0) continue;
      facts.push({
        agentKey,
        versionId: row.id,
        month: usage.month.label,
        committedEur: formatEurAmount(committed),
        limitEur: row.monthlyLimitEur,
        crossed: status.crossed,
      });
    }
    return facts;
  }

  /**
   * Segnali attivi del cruscotto (solo il numero), letti in una transazione propria di sola lettura. Se il calcolo
   * fallisce il riepilogo parte senza quella riga: nel log solo il tipo dell'errore, mai dati.
   */
  private async signalCount(organizationId: string, now: Date): Promise<number | null> {
    try {
      return await this.countSignals(organizationId, now);
    } catch (error) {
      this.logger.warn(`Notifiche: segnali del cruscotto non calcolati, riepilogo senza quella riga (${error instanceof Error ? error.name : 'errore'})`);
      return null;
    }
  }

  /** Invio di un messaggio tramite il Tool Gateway (nessuna transazione aperta) e registrazione dell'esito. */
  private async drive(organizationId: string, message: typeof messages.$inferSelect, now: Date): Promise<GatewayResult['status'] | null> {
    const grouped = await this.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.organizationId, organizationId), eq(notifications.messageId, message.id), eq(notifications.status, 'sending')));
    if (grouped.length === 0) {
      // Non dovrebbe succedere (gli avvisi entrano nella stessa transazione del messaggio): si chiude senza inviare.
      await this.db
        .update(messages)
        .set({ status: 'not_sent', ruleCode: 'NOTHING_TO_SEND', finishedAt: now.toISOString() })
        .where(and(eq(messages.organizationId, organizationId), eq(messages.id, message.id), eq(messages.status, 'sending')));
      return null;
    }
    const text = notificationText(
      messageContent(
        grouped.map((row) => ({
          kind: row.kind as NotificationKind,
          subjectId: row.subjectId,
          digest: digestFromRow(row),
          budget: budgetNoticeFromRow(row),
          report: reportNoticeFromRow(row),
          agentBudget: agentBudgetNoticeFromRow(row),
        })),
      ),
      message.linkBase,
    );
    let result: GatewayResult;
    try {
      result = await this.gateway.execute(organizationId, notificationAction(organizationId, message.logicalActionId, text));
    } catch (error) {
      // Database, audit o fornitore non registrato: il messaggio resta in invio e si riprende al prossimo giro (il
      // registro delle azioni impedisce un secondo effetto). Solo il tipo dell'errore nel log.
      this.logger.warn(`Notifiche: invio rimandato (${error instanceof GovernanceError ? error.code : error instanceof Error ? error.name : 'errore'})`);
      return null;
    }
    await this.db.transaction((tx) => this.record(tx, organizationId, message, grouped, result, now));
    const lines = `${grouped.length} ${grouped.length === 1 ? 'avviso' : 'avvisi'}`;
    if (result.status === 'COMPLETED') this.logger.log(`Notifiche: messaggio inviato (${lines})`);
    else if (result.status !== 'IN_PROGRESS') {
      const code = 'errorCode' in result && result.errorCode ? result.errorCode : result.decision.ruleCode;
      this.logger.warn(`Notifiche: messaggio ${result.status} (${lines}, ${code})`);
    }
    return result.status;
  }

  private async record(
    tx: Transaction,
    organizationId: string,
    message: typeof messages.$inferSelect,
    grouped: NotificationRow[],
    result: GatewayResult,
    now: Date,
  ): Promise<void> {
    const at = now.toISOString();
    const ofMessage = and(eq(messages.organizationId, organizationId), eq(messages.id, message.id), eq(messages.status, 'sending'));
    const ofNotices = and(eq(notifications.organizationId, organizationId), eq(notifications.messageId, message.id), eq(notifications.status, 'sending'));
    const close = async (fields: Partial<typeof messages.$inferInsert>) => {
      const [updated] = await tx.update(messages).set({ ...fields, finishedAt: at }).where(ofMessage).returning({ id: messages.id });
      return updated !== undefined;
    };
    switch (result.status) {
      case 'IN_PROGRESS':
        return;
      case 'COMPLETED': {
        if (!(await close({ status: 'sent', ledgerId: result.ledgerId }))) return;
        await tx.update(notifications).set({ status: 'sent', finishedAt: at }).where(ofNotices);
        await tx.update(channel).set({ lastSentAt: at, reconfigureCode: null, reconfigureAt: null }).where(eq(channel.organizationId, organizationId));
        return;
      }
      case 'UNKNOWN':
      case 'CONFLICT': {
        // Esito incerto: nessun reinvio. Si chiarisce dal registro delle azioni (verifica non disponibile ⇒ chiusura a
        // mano del proprietario); il giro successivo allinea l'avviso quando la riga del registro si chiude.
        if (!(await close({ status: 'uncertain', ledgerId: result.ledgerId, errorCode: result.status === 'CONFLICT' ? 'CONFLICT' : null }))) return;
        await tx.update(notifications).set({ status: 'uncertain', finishedAt: at }).where(ofNotices);
        return;
      }
      case 'FAILED': {
        const code = result.errorCode && /^[A-Z][A-Z0-9_]{0,59}$/.test(result.errorCode) ? result.errorCode : 'PROVIDER_ERROR';
        if (!(await close({ status: 'failed', ledgerId: result.ledgerId, errorCode: code }))) return;
        let reconfigure = false;
        for (const notice of grouped) {
          const attempts = notice.attempts + 1;
          const plan = planSendFailure({ errorCode: code, retryAfterSeconds: result.retryAfterSeconds, attempts, now });
          const ofNotice = and(eq(notifications.organizationId, organizationId), eq(notifications.id, notice.id), eq(notifications.status, 'sending'));
          if (plan.action === 'retry') {
            await tx.update(notifications).set({ status: 'pending', attempts, lastErrorCode: code, dueAt: plan.dueAt.toISOString() }).where(ofNotice);
          } else {
            if (plan.action === 'reconfigure') reconfigure = true;
            await tx.update(notifications).set({ status: 'failed', attempts, lastErrorCode: code, finishedAt: at }).where(ofNotice);
          }
        }
        if (reconfigure) {
          await tx.update(channel).set({ reconfigureCode: code, reconfigureAt: at }).where(eq(channel.organizationId, organizationId));
        }
        return;
      }
      default: {
        // Negato dal Governor, fermato da una condizione o annullato prima dell'effetto: nessun invio. Gli avvisi tornano
        // in attesa con il motivo; ripartiranno in un messaggio nuovo quando il Governor li ammetterà.
        const rule = result.decision.ruleCode;
        const ledgerId = result.status === 'CANCELLED' ? result.ledgerId : null;
        if (!(await close({ status: 'not_sent', ruleCode: rule, ledgerId }))) return;
        await tx.update(notifications).set({ status: 'pending', blockedCode: rule }).where(ofNotices);
      }
    }
  }

  /**
   * Messaggi incerti la cui riga del registro è stata chiusa (riconciliazione del proprietario): l'avviso segue
   * l'esito dichiarato, senza nessun reinvio.
   */
  private async syncUncertain(organizationId: string, now: Date): Promise<void> {
    const closed = await this.db
      .select({ id: messages.id, ledgerStatus: ledger.status })
      .from(messages)
      .innerJoin(ledger, and(eq(ledger.organizationId, messages.organizationId), eq(ledger.id, messages.ledgerId)))
      .where(and(eq(messages.organizationId, organizationId), eq(messages.status, 'uncertain'), inArray(ledger.status, ['COMPLETED', 'FAILED'])));
    for (const row of closed) {
      const status = row.ledgerStatus === 'COMPLETED' ? 'sent' : 'failed';
      await this.db.transaction(async (tx) => {
        const [updated] = await tx
          .update(messages)
          .set({ status })
          .where(and(eq(messages.organizationId, organizationId), eq(messages.id, row.id), eq(messages.status, 'uncertain')))
          .returning({ id: messages.id });
        if (!updated) return;
        await tx
          .update(notifications)
          .set({ status, ...(status === 'failed' ? { lastErrorCode: 'MANUAL_RECONCILIATION' } : {}) })
          .where(and(eq(notifications.organizationId, organizationId), eq(notifications.messageId, row.id), eq(notifications.status, 'uncertain')));
        if (status === 'sent') {
          await tx.update(channel).set({ lastSentAt: now.toISOString() }).where(eq(channel.organizationId, organizationId));
        }
      });
    }
  }
}
