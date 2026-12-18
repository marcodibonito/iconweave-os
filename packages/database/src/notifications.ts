import {
  type AgentBudgetNoticeNumbers,
  type BudgetNoticeNumbers,
  DEFAULT_NOTIFICATION_SETTINGS,
  type DigestCounts,
  type NotificationKind,
  type NotificationSettings,
  REPORT_FAILURE_REASONS,
  type ReportFailureReason,
  type ReportNoticeNumbers,
  reportNoticeLevel,
} from '@iconweave/core';
import { eq, sql } from 'drizzle-orm';
import type { Database } from './index.js';
import { notificationChannel, notifications, notificationSettings } from './generated/schema.js';

// Letture e scritture delle notifiche condivise da API e worker (migrazione 0017): preferenze con i valori
// predefiniti, stato del collegamento dichiarato dal worker. Nessun token, nessuna conversazione, nessun testo.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** La connessione o una transazione aperta. */
type Executor = Pick<Transaction, 'select' | 'insert' | 'update' | 'execute'>;

export type NotificationSettingsRow = typeof notificationSettings.$inferSelect;
export type NotificationRow = typeof notifications.$inferSelect;
export type NotificationChannelRow = typeof notificationChannel.$inferSelect;

export interface LoadedNotificationSettings {
  settings: NotificationSettings;
  /** 0 se non sono mai state salvate (valori predefiniti). */
  version: number;
  updatedAt: string | null;
}

export function settingsFromRow(row: NotificationSettingsRow | undefined): LoadedNotificationSettings {
  if (!row) return { settings: DEFAULT_NOTIFICATION_SETTINGS, version: 0, updatedAt: null };
  return {
    settings: {
      enabled: {
        approvals: row.approvalsEnabled,
        uncertain: row.uncertainEnabled,
        failures: row.failuresEnabled,
        digest: row.digestEnabled,
        model_budget: row.modelBudgetEnabled,
        agent_reports: row.agentReportsEnabled,
        model_overrides: row.modelOverridesEnabled,
        backups: row.backupsEnabled,
        agent_tasks: row.agentTasksEnabled,
      },
      quietStartMinute: row.quietStartMinute,
      quietEndMinute: row.quietEndMinute,
      digestMinute: row.digestMinute,
    },
    version: row.version,
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

/** Preferenze dell'azienda, oppure i valori predefiniti (versione 0). */
export async function loadNotificationSettings(db: Executor, organizationId: string): Promise<LoadedNotificationSettings> {
  const [row] = await db.select().from(notificationSettings).where(eq(notificationSettings.organizationId, organizationId)).limit(1);
  return settingsFromRow(row);
}

/** Conteggi del riepilogo salvati nell'avviso, oppure null. */
export function digestFromRow(
  row: Pick<NotificationRow, 'digestDueToday' | 'digestOverdue' | 'digestApprovals' | 'digestUncertain' | 'digestSignals' | 'digestConnections'>,
): Required<DigestCounts> | null {
  if (row.digestDueToday === null || row.digestOverdue === null || row.digestApprovals === null || row.digestUncertain === null) return null;
  return {
    dueToday: row.digestDueToday,
    overdue: row.digestOverdue,
    approvalsPending: row.digestApprovals,
    uncertainActions: row.digestUncertain,
    signals: row.digestSignals,
    connections: row.digestConnections,
  };
}

/** Numeri dell'avviso di soglia della spesa dei modelli salvati con l'avviso, oppure null. */
export function budgetNoticeFromRow(
  row: Pick<NotificationRow, 'budgetMonth' | 'budgetThreshold' | 'budgetCommittedEur' | 'budgetLimitEur'>,
): BudgetNoticeNumbers | null {
  if (row.budgetMonth === null || row.budgetThreshold === null || row.budgetCommittedEur === null || row.budgetLimitEur === null) return null;
  return { month: row.budgetMonth, threshold: row.budgetThreshold, committedEur: row.budgetCommittedEur, limitEur: row.budgetLimitEur };
}

/** Numeri dell'avviso del tetto di un agente (puntata 86) salvati con l'avviso, oppure null. */
export function agentBudgetNoticeFromRow(
  row: Pick<NotificationRow, 'budgetAgentKey' | 'budgetMonth' | 'budgetThreshold' | 'budgetCommittedEur' | 'budgetLimitEur'>,
): AgentBudgetNoticeNumbers | null {
  if (row.budgetAgentKey === null || row.budgetMonth === null || row.budgetThreshold === null || row.budgetCommittedEur === null || row.budgetLimitEur === null) {
    return null;
  }
  return {
    month: row.budgetMonth,
    agentKey: row.budgetAgentKey,
    threshold: row.budgetThreshold,
    committedEur: row.budgetCommittedEur,
    limitEur: row.budgetLimitEur,
  };
}

/** Compito e codice chiuso dell'avviso di un rapporto pianificato salvati con l'avviso, oppure null. */
export function reportNoticeFromRow(
  row: Pick<NotificationRow, 'kind' | 'subjectId' | 'reportTaskKey' | 'reportLevel' | 'reportReason'>,
): ReportNoticeNumbers | null {
  if (row.reportTaskKey === null || row.subjectId === null) return null;
  return {
    reportId: row.subjectId,
    taskKey: row.reportTaskKey,
    level: row.kind === 'agent_report_ready' ? reportNoticeLevel(row.reportLevel) : null,
    // Il motivo salvato è già un codice chiuso (lo impone il database): un valore sconosciuto diventa `other`.
    reason:
      row.kind === 'agent_report_failed'
        ? (REPORT_FAILURE_REASONS as readonly string[]).includes(row.reportReason ?? '')
          ? (row.reportReason as ReportFailureReason)
          : 'other'
        : null,
  };
}

export const notificationKindOf = (row: Pick<NotificationRow, 'kind'>): NotificationKind => row.kind as NotificationKind;

/**
 * Dichiarazione del worker all'avvio, per ogni azienda: configurato o no, link presente o no. Scrive solo se qualcosa
 * è cambiato (una riga per azienda alla prima volta). Configurato ⇒ la prima attivazione si fissa (una volta sola) e
 * l'eventuale «da riconfigurare» si toglie: il prossimo invio dirà se il bot funziona.
 */
export async function declareNotificationChannel(
  db: Executor,
  input: { organizationId: string; configured: boolean; linkConfigured: boolean; now: Date },
): Promise<void> {
  const now = input.now.toISOString();
  await db
    .insert(notificationChannel)
    .values({
      organizationId: input.organizationId,
      configured: input.configured,
      linkConfigured: input.linkConfigured,
      declaredAt: now,
      activeSince: input.configured ? now : null,
    })
    .onConflictDoUpdate({
      target: notificationChannel.organizationId,
      set: {
        configured: input.configured,
        linkConfigured: input.linkConfigured,
        declaredAt: now,
        activeSince: input.configured ? sql`coalesce(${notificationChannel.activeSince}, ${now}::timestamptz)` : sql`${notificationChannel.activeSince}`,
        reconfigureCode: input.configured ? null : sql`${notificationChannel.reconfigureCode}`,
        reconfigureAt: input.configured ? null : sql`${notificationChannel.reconfigureAt}`,
      },
      setWhere: sql`${notificationChannel.configured} is distinct from ${input.configured}
        or ${notificationChannel.linkConfigured} is distinct from ${input.linkConfigured}
        or (${input.configured} and ${notificationChannel.reconfigureCode} is not null)`,
    });
}

/** Stato del collegamento dichiarato, oppure undefined. */
export async function loadNotificationChannel(db: Executor, organizationId: string): Promise<NotificationChannelRow | undefined> {
  const [row] = await db.select().from(notificationChannel).where(eq(notificationChannel.organizationId, organizationId)).limit(1);
  return row;
}
