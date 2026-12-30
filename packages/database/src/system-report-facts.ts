import {
  closedCode,
  LEDGER_STATUSES,
  MODEL_CALL_STATUSES,
  MODEL_ENDPOINT_VALUES,
  MODEL_ROUTE_VALUES,
  NOTIFICATION_MESSAGE_STATUSES,
  OUTBOUND_MAIL_OPERATION,
  SYSTEM_REPORT_CALENDAR_WARNING_CODES,
  SYSTEM_REPORT_IMPORT_WARNING_CODES,
  SYSTEM_REPORT_MAIL_WARNING_CODES,
  SYSTEM_REPORT_RUN_STATUSES,
  type SystemReportCode,
  systemReportCode,
  systemReportErrorCode,
  type SystemReportFacts,
  systemReportFactsSchema,
} from '@iconweave/contracts';
import { addDays, romeDate } from '@iconweave/core';
import { type SQL, sql } from 'drizzle-orm';
import { readApprovalQueueFacts } from './approval-queue.js';
import type { Database } from './index.js';

// Dati in ingresso del rapporto tecnico del CTO (`cto.system_report`): un riassunto dello stato del sistema di UNA
// azienda, fatto SOLO di numeri, booleani, date ISO e codici di insiemi chiusi (`systemReportFactsSchema` di
// @iconweave/contracts, `.strict()` a ogni livello). Mai nomi di clienti o fornitori, email, oggetti, testi, importi,
// identificativi esterni, indirizzi o messaggi d'errore liberi: dove nel database c'è solo un messaggio libero si legge
// il codice in testa (`CODICE: …`) o nulla; un codice fuori elenco diventa `OTHER`. Nessuna colonna di testo libero
// (`message`, `last_error` intero, `title`, `payload`, `warnings[].message`, …) esce da questo modulo.
//
// Tutte le letture filtrano su `organization_id` e avvengono in UNA transazione `repeatable read, read only`: una sola
// fotografia, nessuna scrittura possibile. Il risultato si ricontrolla con lo schema prima di uscire.

export type SystemReportFactsExecutor = Pick<Database, 'execute'>;

export interface SystemReportFactsInput {
  organizationId: string;
  /** Istante di riferimento (orologio iniettabile): finestre di 7 giorni, 24 ore, «oggi» a Roma. */
  now: Date;
}

/** Opzioni della transazione: una fotografia sola e nessuna scrittura possibile. */
export const SYSTEM_REPORT_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/** Finestra delle esecuzioni e degli errori recenti. */
export const SYSTEM_REPORT_RECENT_DAYS = 7;
/** Oltre, un'azione incerta è «da oltre 24 ore» (come `UNCERTAIN_ESCALATION_HOURS`). */
export const SYSTEM_REPORT_UNCERTAIN_HOURS = 24;
/** Consensi dati che scadono entro questa finestra. */
export const SYSTEM_REPORT_APPROVAL_EXPIRY_HOURS = 24;

/** Esiti che dicono qualcosa sulla configurazione del collegamento (come le pagine dei collegamenti dell'API). */
const CONFIGURATION_OUTCOMES = [
  'NOT_CONFIGURED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'MAILBOX_MISMATCH',
  'CALENDAR_NOT_FOUND',
  'RATE_LIMITED',
  'NOT_SENT',
  'NETWORK',
  'TIMEOUT',
  'SERVER_ERROR',
  'RESPONSE_INVALID',
  'REQUEST_REJECTED',
];

/** Legge i dati dell'azienda in una transazione di sola lettura (`SYSTEM_REPORT_READ_TRANSACTION`). */
export async function readSystemReportFacts(db: Database, input: SystemReportFactsInput): Promise<SystemReportFacts> {
  return db.transaction((tx) => readSystemReportFactsIn(tx, input), SYSTEM_REPORT_READ_TRANSACTION);
}

type Timestamp = string | Date | null;

const iso = (value: Timestamp): string | null => (value === null || value === undefined ? null : new Date(value).toISOString());
const isoRequired = (value: Timestamp): string => {
  const text = iso(value);
  if (text === null) throw new Error('Istante mancante nei dati del rapporto');
  return text;
};
const oneOf = <const T extends readonly string[]>(values: T, value: unknown, label: string): T[number] => {
  if (typeof value === 'string' && values.includes(value)) return value as T[number];
  throw new Error(`Valore fuori elenco nei dati del rapporto: ${label}`);
};

/** Conteggi per codice, già normalizzati: codici uguali sommati, in ordine di codice. */
function codeCounts<C extends string>(rows: ReadonlyArray<{ code: string | null; n: number }>, normalize: (code: string | null) => C) {
  const totals = new Map<C, number>();
  for (const row of rows) {
    if (row.n <= 0) continue;
    const code = normalize(row.code);
    totals.set(code, (totals.get(code) ?? 0) + row.n);
  }
  return [...totals.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([code, count]) => ({ code, count }));
}

/** Le letture, dentro una transazione già aperta dal chiamante (con `SYSTEM_REPORT_READ_TRANSACTION`). */
export async function readSystemReportFactsIn(tx: SystemReportFactsExecutor, input: SystemReportFactsInput): Promise<SystemReportFacts> {
  const { organizationId, now } = input;
  const nowIso = now.toISOString();
  const since = new Date(now.getTime() - SYSTEM_REPORT_RECENT_DAYS * 86_400_000).toISOString();
  const uncertainLimit = new Date(now.getTime() - SYSTEM_REPORT_UNCERTAIN_HOURS * 3_600_000).toISOString();
  const expiryLimit = new Date(now.getTime() + SYSTEM_REPORT_APPROVAL_EXPIRY_HOURS * 3_600_000).toISOString();
  const today = romeDate(now);
  const weekEnd = addDays(today, 7);

  // --- arresto di emergenza ---
  const [control] = await tx.execute<{ active: boolean; changed_at: Timestamp }>(sql`
    select emergency_stop_active as active, changed_at from organization_controls where organization_id = ${organizationId}`);
  const emergencyActive = control?.active === true;

  // --- esecuzioni (importazioni, letture della posta, sincronizzazioni del calendario) ---
  const runConnection = async (table: string, filter: SQL) => {
    const [row] = await tx.execute<{
      status: string | null;
      outcome_code: string | null;
      rule_code: string | null;
      requested_at: Timestamp;
      finished_at: Timestamp;
      configured: string | null;
      active: number;
      failed: number;
    }>(sql`
      with r as (select * from ${sql.identifier(table)} where organization_id = ${organizationId} and ${filter})
      select l.status, l.outcome_code, l.rule_code, l.requested_at, l.finished_at,
        (select case when i.outcome_code = 'NOT_CONFIGURED' then 'no' else 'yes' end from r i
          where i.status in ('completed', 'failed')
            and (i.outcome_code is null or i.outcome_code in (${sql.join(CONFIGURATION_OUTCOMES.map((c) => sql`${c}`), sql`, `)}))
          order by i.finished_at desc, i.id desc limit 1) as configured,
        (select count(*) from r where status in ('queued', 'running'))::int as active,
        (select count(*) from r where status = 'failed' and finished_at >= ${since}::timestamptz)::int as failed
      from (select 1) as one
      left join lateral (select * from r order by requested_at desc, id desc limit 1) l on true`);
    return {
      configured: row?.configured === 'yes' ? ('yes' as const) : row?.configured === 'no' ? ('no' as const) : ('unknown' as const),
      active: (row?.active ?? 0) > 0,
      lastRun:
        row && row.status !== null
          ? {
              status: oneOf(SYSTEM_REPORT_RUN_STATUSES, row.status, `${table}.status`),
              outcomeCode: systemReportCode(row.outcome_code),
              ruleCode: systemReportCode(row.rule_code),
              requestedAt: isoRequired(row.requested_at),
              finishedAt: iso(row.finished_at),
            }
          : null,
      failedLast7Days: row?.failed ?? 0,
    };
  };
  const fattureInCloud = await runConnection('import_runs', sql`source = 'fatture_in_cloud'`);
  const mailLeads = await runConnection('mail_runs', sql`purpose = 'leads'`);
  const mailF24 = await runConnection('mail_runs', sql`purpose = 'f24'`);
  const calendar = await runConnection('calendar_sync_runs', sql`true`);

  /** Solo i codici degli avvisi (mai messaggi né riferimenti), delle esecuzioni concluse negli ultimi 7 giorni. */
  const warningRows = async (table: string) =>
    tx.execute<{ code: string | null; n: number }>(sql`
      select w ->> 'code' as code, count(*)::int as n
      from ${sql.identifier(table)} t
      cross join lateral jsonb_array_elements(case when jsonb_typeof(t.warnings) = 'array' then t.warnings else '[]'::jsonb end) w
      where t.organization_id = ${organizationId} and t.finished_at >= ${since}::timestamptz
      group by 1`);
  const runWarningsLast7Days = {
    fattureInCloud: codeCounts(await warningRows('import_runs'), (c) => closedCode(SYSTEM_REPORT_IMPORT_WARNING_CODES, c)),
    mail: codeCounts(await warningRows('mail_runs'), (c) => closedCode(SYSTEM_REPORT_MAIL_WARNING_CODES, c)),
    calendar: codeCounts(await warningRows('calendar_sync_runs'), (c) => closedCode(SYSTEM_REPORT_CALENDAR_WARNING_CODES, c)),
  };

  // --- registro delle azioni ---
  /** Codice del fornitore in testa a `last_error` (`CODICE: messaggio`): il messaggio non si legge mai. */
  const errorCodeOf = sql`substring(last_error from '^([A-Z][A-Z0-9_]{0,59}): ')`;
  const [ledgerRow] = await tx.execute<{ pending: number; executing: number; uncertain: number; reconciling: number; over24h: number }>(sql`
    select count(*) filter (where status = 'PENDING')::int as pending,
           count(*) filter (where status = 'EXECUTING')::int as executing,
           count(*) filter (where status = 'UNKNOWN')::int as uncertain,
           count(*) filter (where status = 'RECONCILING')::int as reconciling,
           count(*) filter (where status in ('UNKNOWN', 'RECONCILING') and coalesce(
             (select min(e.created_at) from audit_events e
               where e.organization_id = l.organization_id and e.ledger_id = l.id and e.kind = 'action_result'
                 and e.details ->> 'status' = 'UNKNOWN'),
             l.updated_at) < ${uncertainLimit}::timestamptz)::int as over24h
    from external_action_ledger l
    where l.organization_id = ${organizationId}`);
  const ledgerFailed = await tx.execute<{ code: string | null; n: number }>(sql`
    select ${errorCodeOf} as code, count(*)::int as n from external_action_ledger
    where organization_id = ${organizationId} and status = 'FAILED' and updated_at >= ${since}::timestamptz
    group by 1`);

  // --- invio di email (azioni L2 `mail.message.send` nel registro) ---
  const [sendRow] = await tx.execute<{
    status: string | null;
    error_code: string | null;
    created_at: Timestamp;
    failed: number;
    uncertain: number;
    configured: boolean | null;
  }>(sql`
    with s as (select * from external_action_ledger where organization_id = ${organizationId} and operation_type = ${OUTBOUND_MAIL_OPERATION})
    select l.status, case when l.status = 'FAILED' then substring(l.last_error from '^([A-Z][A-Z0-9_]{0,59}): ') end as error_code,
      l.created_at,
      (select count(*) from s where status = 'FAILED' and updated_at >= ${since}::timestamptz)::int as failed,
      (select count(*) from s where status in ('UNKNOWN', 'RECONCILING'))::int as uncertain,
      (select c.configured from (
        (select e.created_at as at, false as configured from audit_events e
          where e.organization_id = ${organizationId} and e.kind = 'action_result'
            and e.operation_type = ${OUTBOUND_MAIL_OPERATION} and e.details ->> 'status' = 'PROVIDER_NOT_REGISTERED'
          order by e.created_at desc limit 1)
        union all
        (select x.created_at as at, true as configured from s x order by x.created_at desc limit 1)
      ) c order by c.at desc limit 1) as configured
    from (select 1) as one
    left join lateral (select * from s order by created_at desc, id desc limit 1) l on true`);

  // --- Telegram ---
  const [channel] = await tx.execute<{
    configured: boolean;
    link_configured: boolean;
    active_since: Timestamp;
    reconfigure_code: string | null;
    last_sent_at: Timestamp;
  }>(sql`
    select configured, link_configured, active_since, reconfigure_code, last_sent_at
    from notification_channel where organization_id = ${organizationId}`);
  const [message] = await tx.execute<{ status: string | null; error_code: string | null; created_at: Timestamp; failed: number }>(sql`
    select l.status, l.error_code, l.created_at,
      (select count(*) from notification_messages m
        where m.organization_id = ${organizationId} and m.status = 'failed' and m.finished_at >= ${since}::timestamptz)::int as failed
    from (select 1) as one
    left join lateral (select * from notification_messages where organization_id = ${organizationId}
      order by created_at desc, id desc limit 1) l on true`);

  // --- notifiche ---
  const [noticeRow] = await tx.execute<{ waiting: number; uncertain: number; failed: number }>(sql`
    select count(*) filter (where status in ('pending', 'sending'))::int as waiting,
           count(*) filter (where status = 'uncertain')::int as uncertain,
           count(*) filter (where status = 'failed' and finished_at >= ${since}::timestamptz)::int as failed
    from notifications where organization_id = ${organizationId}`);
  const blockedNotices = await tx.execute<{ code: string | null; n: number }>(sql`
    select blocked_code as code, count(*)::int as n from notifications
    where organization_id = ${organizationId} and status = 'pending' and blocked_code is not null
    group by 1`);

  // --- strade dei modelli e chiamate ---
  const routeStatus = await tx.execute<{
    route: string;
    configured: boolean;
    endpoints: string[] | string | null;
    reauthorization_required: boolean;
    declared_at: Timestamp;
  }>(sql`
    select route, configured, endpoints, reauthorization_required, declared_at
    from model_provider_status where organization_id = ${organizationId}`);
  const lastCalls = await tx.execute<{ route: string; status: string; code: string | null; started_at: Timestamp }>(sql`
    select distinct on (route) route, status, coalesce(deny_code, error_code) as code, started_at
    from model_calls where organization_id = ${organizationId} and route is not null
    order by route, started_at desc, id desc`);
  const recentByRoute = await tx.execute<{ route: string; calls: number; failed: number }>(sql`
    select route, count(*)::int as calls, count(*) filter (where status = 'failed')::int as failed
    from model_calls where organization_id = ${organizationId} and route is not null and started_at >= ${since}::timestamptz
    group by route`);
  const recentCalls = await tx.execute<{ status: string; code: string | null; n: number }>(sql`
    select status, coalesce(deny_code, error_code) as code, count(*)::int as n
    from model_calls where organization_id = ${organizationId} and started_at >= ${since}::timestamptz
    group by 1, 2`);
  const [overrideRow] = await tx.execute<{ active: number; expired: number }>(sql`
    select count(*) filter (where revoked_at is null and expires_at > ${nowIso}::timestamptz)::int as active,
           count(*) filter (where revoked_at is null and expires_at <= ${nowIso}::timestamptz)::int as expired
    from model_data_class_overrides where organization_id = ${organizationId}`);

  // --- consensi ---
  // Da decidere sono solo le presentate; quelle in coda per il tetto giornaliero si contano a parte (puntata 68).
  const queue = await readApprovalQueueFacts(tx, organizationId, now);
  const [approvalRow] = await tx.execute<{ usable: number; expiring: number }>(sql`
    select count(*) filter (where status = 'APPROVED' and expires_at > ${nowIso}::timestamptz)::int as usable,
           count(*) filter (where status = 'APPROVED' and expires_at > ${nowIso}::timestamptz
                              and expires_at <= ${expiryLimit}::timestamptz)::int as expiring
    from approvals where organization_id = ${organizationId}`);

  // --- scadenze (solo conteggi) ---
  const [deadlineRow] = await tx.execute<{ open: number; overdue: number; today: number; week: number }>(sql`
    select count(*)::int as open,
           count(*) filter (where due_on < ${today}::date)::int as overdue,
           count(*) filter (where due_on = ${today}::date)::int as today,
           count(*) filter (where due_on > ${today}::date and due_on <= ${weekEnd}::date)::int as week
    from deadlines where organization_id = ${organizationId} and status = 'open'`);

  const endpointsOf = (value: string[] | string | null): Array<(typeof MODEL_ENDPOINT_VALUES)[number]> => {
    // `text[]`: array dal driver, oppure il testo `{eu,global}` se il driver non lo trasforma.
    const list = Array.isArray(value) ? value : typeof value === 'string' ? value.replace(/^\{|\}$/g, '').split(',').filter(Boolean) : [];
    return MODEL_ENDPOINT_VALUES.filter((endpoint) => list.includes(endpoint));
  };

  const facts: SystemReportFacts = {
    schemaVersion: 2,
    generatedAt: nowIso,
    today,
    emergencyStop: { active: emergencyActive, since: emergencyActive ? iso(control?.changed_at ?? null) : null },
    connections: {
      fattureInCloud,
      mailLeads,
      mailF24,
      calendar,
      mailSend: {
        configured: sendRow?.configured === true ? 'yes' : sendRow?.configured === false ? 'no' : 'unknown',
        lastAction:
          sendRow && sendRow.status !== null
            ? {
                status: oneOf(LEDGER_STATUSES, sendRow.status, 'ledger.status'),
                errorCode: sendRow.status === 'FAILED' ? systemReportErrorCode(sendRow.error_code) : null,
                createdAt: isoRequired(sendRow.created_at),
              }
            : null,
        failedLast7Days: sendRow?.failed ?? 0,
        uncertain: sendRow?.uncertain ?? 0,
      },
      telegram: {
        configured: channel ? (channel.configured ? 'yes' : 'no') : 'unknown',
        linkConfigured: channel ? channel.link_configured : null,
        activeSince: iso(channel?.active_since ?? null),
        reconfigureRequired: Boolean(channel?.reconfigure_code),
        reconfigureCode: systemReportCode(channel?.reconfigure_code ?? null),
        lastSentAt: iso(channel?.last_sent_at ?? null),
        lastMessage:
          message && message.status !== null
            ? {
                status: oneOf(NOTIFICATION_MESSAGE_STATUSES, message.status, 'notification_messages.status'),
                errorCode: systemReportCode(message.error_code),
                createdAt: isoRequired(message.created_at),
              }
            : null,
        failedLast7Days: message?.failed ?? 0,
      },
      models: MODEL_ROUTE_VALUES.map((route) => {
        const status = routeStatus.find((row) => row.route === route);
        const last = lastCalls.find((row) => row.route === route);
        const recent = recentByRoute.find((row) => row.route === route);
        return {
          route,
          declared: status !== undefined,
          configured: status?.configured === true,
          endpoints: status ? endpointsOf(status.endpoints) : [],
          reauthorizationRequired: status?.reauthorization_required === true,
          declaredAt: iso(status?.declared_at ?? null),
          lastCall: last
            ? {
                status: oneOf(MODEL_CALL_STATUSES, last.status, 'model_calls.status'),
                code: systemReportCode(last.code),
                startedAt: isoRequired(last.started_at),
              }
            : null,
          callsLast7Days: recent?.calls ?? 0,
          failedLast7Days: recent?.failed ?? 0,
        };
      }),
    },
    ledger: {
      pending: ledgerRow?.pending ?? 0,
      executing: ledgerRow?.executing ?? 0,
      uncertain: ledgerRow?.uncertain ?? 0,
      reconciling: ledgerRow?.reconciling ?? 0,
      uncertainOver24h: ledgerRow?.over24h ?? 0,
      failedLast7Days: codeCounts(ledgerFailed, systemReportErrorCode),
    },
    approvals: {
      pending: queue.pending,
      oldestPendingSince: queue.oldestPendingRequestedAt,
      queued: queue.queued,
      oldestQueuedHours: queue.oldestQueuedHours,
      lastQueuedExpectedDay: queue.lastQueuedExpectedDay,
      approvedUsable: approvalRow?.usable ?? 0,
      approvedExpiringWithin24h: approvalRow?.expiring ?? 0,
    },
    notifications: {
      waiting: noticeRow?.waiting ?? 0,
      blocked: codeCounts(blockedNotices, systemReportErrorCode),
      uncertain: noticeRow?.uncertain ?? 0,
      failedLast7Days: noticeRow?.failed ?? 0,
      reconfigureRequired: Boolean(channel?.reconfigure_code),
    },
    modelCalls: {
      last7Days: recentCalls
        .filter((row) => row.n > 0)
        .map((row) => ({
          status: oneOf(MODEL_CALL_STATUSES, row.status, 'model_calls.status'),
          // completate e rifiutate non hanno codice; negate e fallite sì (assente ⇒ UNSPECIFIED)
          code: row.status === 'denied' || row.status === 'failed' ? systemReportErrorCode(row.code) : null,
          n: row.n,
        }))
        .reduce<Array<{ status: (typeof MODEL_CALL_STATUSES)[number]; code: SystemReportCode | null; count: number }>>((acc, row) => {
          const same = acc.find((item) => item.status === row.status && item.code === row.code);
          if (same) same.count += row.n;
          else acc.push({ status: row.status, code: row.code, count: row.n });
          return acc;
        }, [])
        .sort((a, b) => (a.status + (a.code ?? '') < b.status + (b.code ?? '') ? -1 : 1)),
    },
    modelOverrides: { active: overrideRow?.active ?? 0, expired: overrideRow?.expired ?? 0 },
    deadlines: {
      open: deadlineRow?.open ?? 0,
      overdue: deadlineRow?.overdue ?? 0,
      dueToday: deadlineRow?.today ?? 0,
      dueNext7Days: deadlineRow?.week ?? 0,
    },
    runWarningsLast7Days,
  };
  // Ai limiti la forma si ricontrolla: un campo in più, un tipo sbagliato o un codice fuori elenco ⇒ errore.
  return systemReportFactsSchema.parse(facts);
}
