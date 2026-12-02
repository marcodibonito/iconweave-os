import {
  BRIEFING_DEADLINE_KINDS,
  briefingCode,
  closedCode,
  EVENING_EMAIL_ORIGINS,
  EVENING_LEAD_SOURCES,
  EVENING_LEDGER_STATUSES,
  EVENING_REPORT_TASK_CODES,
  type EveningReportFacts,
  eveningReportFactsSchema,
  SYSTEM_REPORT_CALENDAR_WARNING_CODES,
  SYSTEM_REPORT_IMPORT_WARNING_CODES,
  SYSTEM_REPORT_MAIL_WARNING_CODES,
  SYSTEM_REPORT_RUN_STATUSES,
  systemReportErrorCode,
} from '@iconweave/contracts';
import { addDays, formatClockTime, formatEurAmount, parseEurAmount, romeDate, romeDayWindow, romeMinuteOfDay } from '@iconweave/core';
import { type SQL, sql } from 'drizzle-orm';
import { readApprovalQueueFacts } from './approval-queue.js';
import type { Database } from './index.js';
import { latestModelBudget, readModelBudgetUsage } from './model-budget.js';

// Dati in ingresso del rapporto della sera del CEO (`ceo.evening_report`): la giornata di OGGI di UNA azienda nel fuso
// Europe/Rome (col cambio d'ora: l'intervallo `[inizio, fine)` del giorno lo dà `romeDayWindow`), fatta SOLO di conteggi,
// codici di insiemi chiusi, date, ore e somme esatte in euro della spesa dei modelli. Mai nomi, ragioni sociali, email,
// oggetti, numeri di documento, partite IVA, note o testi liberi: nessuna colonna di testo libero esce da questo modulo
// (degli avvisi delle esecuzioni si legge solo `code`, mai il messaggio), e la forma chiusa `eveningReportFactsSchema`
// (`.strict()` a ogni livello) lo ricontrolla prima di uscire.
//
// Tutto avviene in UNA transazione `repeatable read, read only`: le letture vedono la stessa fotografia del database e
// nessuna scrittura è possibile.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface EveningReportFactsInput {
  organizationId: string;
  /** Istante di riferimento (orologio iniettabile): il giorno di Roma che lo contiene è «oggi». */
  now: Date;
}

/** Opzioni della transazione: una fotografia sola e nessuna scrittura possibile. */
export const EVENING_REPORT_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/** Oltre, un'azione incerta è «da oltre 24 ore» (come nel briefing). */
export const EVENING_REPORT_UNCERTAIN_HOURS = 24 as const;

/** Legge i dati dell'azienda in una transazione di sola lettura (`EVENING_REPORT_READ_TRANSACTION`). */
export async function readEveningReportFacts(db: Database, input: EveningReportFactsInput): Promise<EveningReportFacts> {
  return db.transaction((tx) => readEveningReportFactsIn(tx, input), EVENING_REPORT_READ_TRANSACTION);
}

type Timestamp = string | Date | null;
const iso = (value: Timestamp): string | null => (value === null || value === undefined ? null : new Date(value).toISOString());

/** `{codice, conteggio}` nell'ordine dell'elenco chiuso, senza zeri, i codici fuori elenco sommati in `OTHER`. */
function countsInOrder<const T extends readonly string[]>(values: T, rows: ReadonlyArray<{ code: string | null; n: number }>) {
  const totals = new Map<T[number], number>();
  for (const row of rows) {
    if (row.n <= 0) continue;
    const code = briefingCode(values, row.code);
    totals.set(code, (totals.get(code) ?? 0) + row.n);
  }
  return values.filter((value) => totals.has(value)).map((value) => ({ code: value as T[number], count: totals.get(value) as number }));
}

/** `{codice, conteggio}` in ordine alfabetico del codice (insiemi grandi: esiti e avvisi), senza zeri. */
function countsSorted<C extends string>(rows: ReadonlyArray<{ code: string | null; n: number }>, normalize: (code: string | null) => C) {
  const totals = new Map<C, number>();
  for (const row of rows) {
    if (row.n <= 0) continue;
    const code = normalize(row.code);
    totals.set(code, (totals.get(code) ?? 0) + row.n);
  }
  return [...totals.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([code, count]) => ({ code, count }));
}

const total = (items: ReadonlyArray<{ count: number }>) => items.reduce((n, item) => n + item.count, 0);

/** Le letture, dentro una transazione già aperta dal chiamante (con `EVENING_REPORT_READ_TRANSACTION`). */
export async function readEveningReportFactsIn(tx: Transaction, input: EveningReportFactsInput): Promise<EveningReportFacts> {
  const { organizationId, now } = input;
  const nowIso = now.toISOString();
  const today = romeDate(now);
  const tomorrow = addDays(today, 1);
  const window = romeDayWindow(now);
  const dayStart = window.start.toISOString();
  const dayEnd = window.end.toISOString();
  /** Istante dentro la giornata di oggi. */
  const inDay = (column: SQL) => sql`(${column} >= ${dayStart}::timestamptz and ${column} < ${dayEnd}::timestamptz)`;
  const hoursAgo = new Date(now.getTime() - EVENING_REPORT_UNCERTAIN_HOURS * 3_600_000).toISOString();

  // --- arresto di emergenza ---
  const [control] = await tx.execute<{ active: boolean; changed_at: Timestamp }>(sql`
    select emergency_stop_active as active, changed_at from organization_controls where organization_id = ${organizationId}`);
  const emergencyActive = control?.active === true;

  // --- scadenze: chiuse oggi, scadute ancora aperte, aperte che scadono domani; per tipo ---
  const deadlineRows = await tx.execute<{ code: string; bucket: 'closed' | 'overdue' | 'tomorrow'; n: number }>(sql`
    select kind as code, bucket, count(*)::int as n from (
      select kind, case
        when status = 'closed' and ${inDay(sql`closed_at`)} then 'closed'
        when status = 'open' and due_on < ${today}::date then 'overdue'
        when status = 'open' and due_on = ${tomorrow}::date then 'tomorrow'
      end as bucket
      from deadlines where organization_id = ${organizationId}
    ) d where bucket is not null group by 1, 2`);
  const deadlineCounts = (bucket: 'closed' | 'overdue' | 'tomorrow') => {
    const byKind = countsInOrder(BRIEFING_DEADLINE_KINDS, deadlineRows.filter((row) => row.bucket === bucket));
    return { total: total(byKind), byKind };
  };

  // --- consensi ---
  const [approvalRow] = await tx.execute<{
    requested: number;
    approved: number;
    rejected: number;
    revoked: number;
    expired: number;
    consumed: number;
  }>(sql`
    select count(*) filter (where ${inDay(sql`requested_at`)})::int as requested,
           count(*) filter (where status <> 'REJECTED' and decided_at is not null and ${inDay(sql`decided_at`)})::int as approved,
           count(*) filter (where status = 'REJECTED' and ${inDay(sql`decided_at`)})::int as rejected,
           count(*) filter (where ${inDay(sql`revoked_at`)})::int as revoked,
           count(*) filter (where ${inDay(sql`expired_at`)})::int as expired,
           count(*) filter (where ${inDay(sql`consumed_at`)})::int as consumed
    from approvals where organization_id = ${organizationId}`);
  // In attesa adesso: solo le presentate; quelle in coda per il tetto giornaliero si contano a parte (puntata 68).
  const queue = await readApprovalQueueFacts(tx, organizationId, now);

  // --- email in uscita: create oggi per origine; invii chiusi oggi nel registro; esito incerto adesso ---
  const emailOriginRows = await tx.execute<{ code: string; n: number }>(sql`
    select origin as code, count(*)::int as n from outbound_emails
    where organization_id = ${organizationId} and ${inDay(sql`created_at`)} group by 1`);
  const [emailRow] = await tx.execute<{ sent: number; failed: number; uncertain: number }>(sql`
    select count(*) filter (where l.status = 'COMPLETED' and ${inDay(sql`l.updated_at`)})::int as sent,
           count(*) filter (where l.status = 'FAILED' and ${inDay(sql`l.updated_at`)})::int as failed,
           count(*) filter (where l.status in ('UNKNOWN', 'RECONCILING'))::int as uncertain
    from outbound_emails e
    join external_action_ledger l on l.organization_id = e.organization_id and l.approval_id = e.approval_id
    where e.organization_id = ${organizationId}`);
  const byOrigin = countsInOrder(EVENING_EMAIL_ORIGINS, emailOriginRows);

  // --- registro delle azioni: righe nate oggi per stato attuale; incerte adesso (come il briefing) ---
  const ledgerStatusRows = await tx.execute<{ code: string; n: number }>(sql`
    select status as code, count(*)::int as n from external_action_ledger
    where organization_id = ${organizationId} and ${inDay(sql`created_at`)} group by 1`);
  const [ledgerRow] = await tx.execute<{ uncertain: number; over24h: number }>(sql`
    select count(*) filter (where status in ('UNKNOWN', 'RECONCILING'))::int as uncertain,
           count(*) filter (where status in ('UNKNOWN', 'RECONCILING') and coalesce(
             (select min(e.created_at) from audit_events e
               where e.organization_id = l.organization_id and e.ledger_id = l.id and e.kind = 'action_result'
                 and e.details ->> 'status' = 'UNKNOWN'),
             l.updated_at) < ${hoursAgo}::timestamptz)::int as over24h
    from external_action_ledger l
    where l.organization_id = ${organizationId}`);
  const ledgerByStatus = countsInOrder(EVENING_LEDGER_STATUSES, ledgerStatusRows);

  // --- collegamenti: esecuzioni chieste oggi, per stato; codici d'esito dei non riusciti; codici degli avvisi ---
  const runsToday = async <C extends string>(table: string, filter: SQL, warningCode: (code: string | null) => C) => {
    const statusRows = await tx.execute<{ code: string; n: number }>(sql`
      select status as code, count(*)::int as n from ${sql.identifier(table)}
      where organization_id = ${organizationId} and ${filter} and ${inDay(sql`requested_at`)} group by 1`);
    const outcomeRows = await tx.execute<{ code: string | null; n: number }>(sql`
      select outcome_code as code, count(*)::int as n from ${sql.identifier(table)}
      where organization_id = ${organizationId} and ${filter} and ${inDay(sql`requested_at`)}
        and status in ('failed', 'skipped') group by 1`);
    const warningRows = await tx.execute<{ code: string | null; n: number }>(sql`
      select w ->> 'code' as code, count(*)::int as n
      from ${sql.identifier(table)} t
      cross join lateral jsonb_array_elements(case when jsonb_typeof(t.warnings) = 'array' then t.warnings else '[]'::jsonb end) w
      where t.organization_id = ${organizationId} and ${filter} and ${inDay(sql`t.requested_at`)}
      group by 1`);
    for (const row of statusRows) {
      if (!(SYSTEM_REPORT_RUN_STATUSES as readonly string[]).includes(row.code)) {
        throw new Error(`Valore fuori elenco nei dati del rapporto della sera: ${table}.status`);
      }
    }
    const byStatus = countsInOrder(SYSTEM_REPORT_RUN_STATUSES, statusRows);
    return {
      total: total(byStatus),
      byStatus,
      outcomes: countsSorted(outcomeRows, systemReportErrorCode),
      warnings: countsSorted(warningRows, warningCode),
    };
  };

  // --- CRM ---
  const leadRows = await tx.execute<{ code: string; n: number }>(sql`
    select source as code, count(*)::int as n from leads
    where organization_id = ${organizationId} and ${inDay(sql`created_at`)} group by 1`);
  const [salesRow] = await tx.execute<{ candidates: number; won: number; lost: number; sent: number }>(sql`
    select
      (select count(*) from mail_lead_candidates where organization_id = ${organizationId} and ${inDay(sql`created_at`)})::int as candidates,
      (select count(*) from opportunities where organization_id = ${organizationId} and stage = 'won' and ${inDay(sql`closed_at`)})::int as won,
      (select count(*) from opportunities where organization_id = ${organizationId} and stage = 'lost' and ${inDay(sql`closed_at`)})::int as lost,
      (select count(*) from proposals where organization_id = ${organizationId} and ${inDay(sql`sent_at`)})::int as sent`);
  const bySource = countsInOrder(EVENING_LEAD_SOURCES, leadRows);

  // --- rapporti degli agenti finiti oggi, per compito ---
  const reportRows = await tx.execute<{ task_key: string; completed: number; denied: number; failed: number }>(sql`
    select task_key,
           count(*) filter (where status = 'completed')::int as completed,
           count(*) filter (where status = 'denied')::int as denied,
           count(*) filter (where status = 'failed')::int as failed
    from agent_reports
    where organization_id = ${organizationId} and status in ('completed', 'denied', 'failed') and ${inDay(sql`finished_at`)}
    group by 1`);
  const reportTotals = new Map<(typeof EVENING_REPORT_TASK_CODES)[number], { completed: number; denied: number; failed: number }>();
  for (const row of reportRows) {
    const key = briefingCode(EVENING_REPORT_TASK_CODES, row.task_key);
    const entry = reportTotals.get(key) ?? { completed: 0, denied: 0, failed: 0 };
    entry.completed += row.completed;
    entry.denied += row.denied;
    entry.failed += row.failed;
    reportTotals.set(key, entry);
  }
  const agentReports = EVENING_REPORT_TASK_CODES.filter((key) => reportTotals.has(key)).map((taskKey) => ({
    taskKey,
    ...(reportTotals.get(taskKey) as { completed: number; denied: number; failed: number }),
  }));

  // --- spesa dei modelli del giorno di Roma (le stesse funzioni del tetto di spesa) ---
  const budget = await latestModelBudget(tx, organizationId);
  const usage = await readModelBudgetUsage(tx, { organizationId, now });
  const dailyLimit = budget ? parseEurAmount(budget.dailyLimitEur) : null;

  const facts: EveningReportFacts = {
    schemaVersion: 2,
    generatedAt: nowIso,
    day: {
      date: today,
      timeZone: 'Europe/Rome',
      start: dayStart,
      end: dayEnd,
      generatedAtLocalTime: formatClockTime(romeMinuteOfDay(now)),
    },
    tomorrow,
    currency: 'EUR',
    emergencyStop: { active: emergencyActive, since: emergencyActive ? iso(control?.changed_at ?? null) : null },
    deadlines: { closedToday: deadlineCounts('closed'), overdueOpen: deadlineCounts('overdue'), dueTomorrow: deadlineCounts('tomorrow') },
    approvals: {
      requestedToday: approvalRow?.requested ?? 0,
      approvedToday: approvalRow?.approved ?? 0,
      rejectedToday: approvalRow?.rejected ?? 0,
      revokedToday: approvalRow?.revoked ?? 0,
      expiredToday: approvalRow?.expired ?? 0,
      consumedToday: approvalRow?.consumed ?? 0,
      pending: queue.pending,
      queued: queue.queued,
      oldestQueuedHours: queue.oldestQueuedHours,
      lastQueuedExpectedDay: queue.lastQueuedExpectedDay,
    },
    outboundEmails: {
      createdToday: { total: total(byOrigin), byOrigin },
      sentToday: emailRow?.sent ?? 0,
      failedToday: emailRow?.failed ?? 0,
      uncertain: emailRow?.uncertain ?? 0,
    },
    ledger: {
      createdToday: { total: total(ledgerByStatus), byStatus: ledgerByStatus },
      uncertain: ledgerRow?.uncertain ?? 0,
      uncertainOver24h: ledgerRow?.over24h ?? 0,
      uncertainThresholdHours: EVENING_REPORT_UNCERTAIN_HOURS,
    },
    connections: {
      fattureInCloud: await runsToday('import_runs', sql`source = 'fatture_in_cloud'`, (c) => closedCode(SYSTEM_REPORT_IMPORT_WARNING_CODES, c)),
      mailLeads: await runsToday('mail_runs', sql`purpose = 'leads'`, (c) => closedCode(SYSTEM_REPORT_MAIL_WARNING_CODES, c)),
      mailF24: await runsToday('mail_runs', sql`purpose = 'f24'`, (c) => closedCode(SYSTEM_REPORT_MAIL_WARNING_CODES, c)),
      calendar: await runsToday('calendar_sync_runs', sql`true`, (c) => closedCode(SYSTEM_REPORT_CALENDAR_WARNING_CODES, c)),
    },
    sales: {
      leadsCreatedToday: { total: total(bySource), bySource },
      mailCandidatesToday: salesRow?.candidates ?? 0,
      opportunitiesWonToday: salesRow?.won ?? 0,
      opportunitiesLostToday: salesRow?.lost ?? 0,
      proposalsSentToday: salesRow?.sent ?? 0,
    },
    agentReports,
    modelSpend: {
      budgetSet: budget !== undefined,
      spent: formatEurAmount(usage.day.spent),
      reserved: formatEurAmount(usage.day.reserved),
      dailyLimit: dailyLimit === null ? null : formatEurAmount(dailyLimit),
      remaining: dailyLimit === null ? null : formatEurAmount(dailyLimit - usage.day.committed),
    },
  };
  // Ai limiti la forma si ricontrolla: un campo in più, un tipo sbagliato o un codice fuori elenco ⇒ errore.
  return eveningReportFactsSchema.parse(facts);
}
