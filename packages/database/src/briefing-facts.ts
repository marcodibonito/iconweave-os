import {
  BRIEFING_AGING_BUCKETS,
  BRIEFING_DEADLINE_KINDS,
  BRIEFING_REASON_CODES,
  BRIEFING_SIGNAL_CODES,
  BRIEFING_SIGNAL_TRIGGERS,
  type BriefingDeadlineKind,
  briefingCode,
  type BriefingFacts,
  briefingFactsSchema,
  type FinanceAging,
  SYSTEM_REPORT_RUN_STATUSES,
  systemReportCode,
} from '@iconweave/contracts';
import { addDays, FINANCE_CURRENCY, formatCents, parseAmountCents, romeDate, windowFrom } from '@iconweave/core';
import { type SQL, sql } from 'drizzle-orm';
import { readApprovalQueueFacts } from './approval-queue.js';
import { readCommissionSummary } from './commission-summary.js';
import { composeFinanceDashboard, financeFactsRange } from './finance-composition.js';
import { type FinanceDirection, type FinanceFacts, readFinanceFacts } from './finance-dashboard.js';
import type { Database } from './index.js';

// Dati in ingresso del briefing del mattino del CEO (`ceo.briefing`): un riassunto della giornata di UNA azienda fatto
// SOLO di conteggi, codici di insiemi chiusi, date, ore e somme esatte in euro come stringhe decimali (le altre valute
// solo contate). Mai nomi, ragioni sociali, email, oggetti, numeri di documento, partite IVA, note o testi liberi:
// nessuna colonna di testo libero esce da questo modulo, e la forma chiusa `briefingFactsSchema` (`.strict()` a ogni
// livello) lo ricontrolla prima di uscire.
//
// Tutto avviene in UNA transazione `repeatable read, read only`: le letture del cruscotto (`readFinanceFacts` e
// `readCommissionSummary`, poi la composizione pura `composeFinanceDashboard`, la stessa dell'API) e le altre letture
// vedono la stessa fotografia del database, e nessuna scrittura è possibile.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface BriefingFactsInput {
  organizationId: string;
  /** Istante di riferimento (orologio iniettabile): «oggi» a Roma, finestre, ore trascorse. */
  now: Date;
}

/** Opzioni della transazione: una fotografia sola e nessuna scrittura possibile. */
export const BRIEFING_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/** Finestre dei crediti e dei debiti in arrivo (da oggi compreso a oggi + giorni compreso). */
export const BRIEFING_DUE_WINDOWS = [7, 30] as const;
/** Trattative con chiusura prevista entro questi giorni. */
export const BRIEFING_CLOSING_DAYS = 30;
/** Finestra dei lead nuovi e delle scadenze della settimana. */
export const BRIEFING_RECENT_DAYS = 7;
/** Oltre, un'azione incerta è «da oltre 24 ore»; consensi dati che scadono entro questa finestra. */
export const BRIEFING_HOURS_WINDOW = 24;

/** Legge i dati dell'azienda in una transazione di sola lettura (`BRIEFING_READ_TRANSACTION`). */
export async function readBriefingFacts(db: Database, input: BriefingFactsInput): Promise<BriefingFacts> {
  return db.transaction((tx) => readBriefingFactsIn(tx, input), BRIEFING_READ_TRANSACTION);
}

type Timestamp = string | Date | null;

const iso = (value: Timestamp): string | null => (value === null || value === undefined ? null : new Date(value).toISOString());
/** Ore intere trascorse, per difetto e mai negative. */
const hoursSince = (now: Date, value: Timestamp): number | null => {
  if (value === null || value === undefined) return null;
  return Math.max(0, Math.floor((now.getTime() - new Date(value).getTime()) / 3_600_000));
};
const isEur = (currency: string) => currency === FINANCE_CURRENCY;
const signed = (documentType: string, amount: string) => (documentType === 'credit_note' ? -parseAmountCents(amount) : parseAmountCents(amount));
/** Somma decimale del database (`numeric::text`) ⇒ due decimali esatti. */
const money = (value: string | null | undefined): string => formatCents(parseAmountCents(value ?? '0'));

/** Le letture, dentro una transazione già aperta dal chiamante (con `BRIEFING_READ_TRANSACTION`). */
export async function readBriefingFactsIn(tx: Transaction, input: BriefingFactsInput): Promise<BriefingFacts> {
  const { organizationId, now } = input;
  const nowIso = now.toISOString();
  const today = romeDate(now);
  const weekEnd = addDays(today, BRIEFING_RECENT_DAYS);
  const recentSince = new Date(now.getTime() - BRIEFING_RECENT_DAYS * 86_400_000).toISOString();
  const hoursAgo = new Date(now.getTime() - BRIEFING_HOURS_WINDOW * 3_600_000).toISOString();
  const hoursAhead = new Date(now.getTime() + BRIEFING_HOURS_WINDOW * 3_600_000).toISOString();

  // --- cruscotto: fatti, provvigioni e composizione nella stessa transazione ---
  const year = Number(today.slice(0, 4));
  const financeFacts = await readFinanceFacts(tx, organizationId, financeFactsRange(year, today));
  const commissionSummary = await readCommissionSummary(tx, organizationId);
  const dashboard = composeFinanceDashboard(financeFacts, { year, today, generatedAt: nowIso }, commissionSummary);

  // --- arresto di emergenza ---
  const [control] = await tx.execute<{ active: boolean; changed_at: Timestamp }>(sql`
    select emergency_stop_active as active, changed_at from organization_controls where organization_id = ${organizationId}`);
  const emergencyActive = control?.active === true;

  // --- scadenze aperte fino a oggi + 7, per finestra e tipo, con l'importo del record d'origine ---
  const deadlineRows = await tx.execute<{
    kind: string;
    bucket: 'overdue' | 'today' | 'week';
    n: number;
    with_amount: number;
    other_currency: number;
    amount: string;
  }>(sql`
    select d.kind,
      case when d.due_on < ${today}::date then 'overdue' when d.due_on = ${today}::date then 'today' else 'week' end as bucket,
      count(*)::int as n,
      (count(*) filter (where o.amount is not null and o.currency = ${FINANCE_CURRENCY}))::int as with_amount,
      (count(*) filter (where o.amount is not null and o.currency <> ${FINANCE_CURRENCY}))::int as other_currency,
      coalesce(sum(o.amount) filter (where o.currency = ${FINANCE_CURRENCY}), 0)::numeric(18,2)::text as amount
    from deadlines d
    left join lateral (
      select c.total_amount as amount, c.currency::text as currency from contracts c
        where d.origin_table = 'contracts' and c.organization_id = d.organization_id and c.id = d.origin_id
      union all
      select s.amount, s.currency::text from subscriptions s
        where d.origin_table = 'subscriptions' and s.organization_id = d.organization_id and s.id = d.origin_id
      union all
      select t.amount, t.currency::text from tax_payments t
        where d.origin_table = 'tax_payments' and t.organization_id = d.organization_id and t.id = d.origin_id
      union all
      select p.amount, i.currency::text from invoice_payments p
        join invoices i on i.organization_id = p.organization_id and i.id = p.invoice_id
        where d.origin_table = 'invoice_payments' and p.organization_id = d.organization_id and p.id = d.origin_id
      limit 1
    ) o on true
    where d.organization_id = ${organizationId} and d.status = 'open' and d.due_on <= ${weekEnd}::date
    group by 1, 2`);
  const deadlineWindow = (bucket: 'overdue' | 'today' | 'week') => {
    const byKind = new Map<BriefingDeadlineKind, { count: number; withAmount: number; otherCurrency: number; cents: bigint }>();
    for (const row of deadlineRows) {
      if (row.bucket !== bucket || row.n <= 0) continue;
      const kind = briefingCode(BRIEFING_DEADLINE_KINDS, row.kind);
      const entry = byKind.get(kind) ?? { count: 0, withAmount: 0, otherCurrency: 0, cents: 0n };
      entry.count += row.n;
      entry.withAmount += row.with_amount;
      entry.otherCurrency += row.other_currency;
      entry.cents += parseAmountCents(row.amount);
      byKind.set(kind, entry);
    }
    const items = BRIEFING_DEADLINE_KINDS.filter((kind) => byKind.has(kind)).map((kind) => {
      const entry = byKind.get(kind) as { count: number; withAmount: number; otherCurrency: number; cents: bigint };
      return {
        kind,
        count: entry.count,
        amount: entry.withAmount > 0 ? formatCents(entry.cents) : null,
        withAmount: entry.withAmount,
        otherCurrency: entry.otherCurrency,
      };
    });
    return { total: items.reduce((n, item) => n + item.count, 0), byKind: items };
  };

  // --- crediti e debiti: dal cruscotto, più le finestre a 7 e 30 giorni e le altre valute ---
  const aging = (direction: FinanceDirection, block: FinanceAging) => {
    const items = financeFacts.openInstallments.filter((fact) => fact.direction === direction);
    const due = (days: number) => {
      const period = windowFrom(today, days);
      let cents = 0n;
      let installments = 0;
      for (const fact of items) {
        if (!isEur(fact.currency) || fact.dueDate === null || fact.dueDate < period.from || fact.dueDate > period.to) continue;
        cents += signed(fact.documentType, fact.amount);
        installments += fact.count;
      }
      return { amount: formatCents(cents), installments };
    };
    return {
      open: block.open,
      openInstallments: block.installments,
      overdue: block.overdue,
      overdueInstallments: block.overdueInstallments,
      overdueBuckets: BRIEFING_AGING_BUCKETS.map((code) => {
        const bucket = block.buckets.find((b) => b.code === code);
        return { code, amount: bucket?.amount ?? '0.00', installments: bucket?.installments ?? 0 };
      }),
      dueNext7Days: due(BRIEFING_DUE_WINDOWS[0]),
      dueNext30Days: due(BRIEFING_DUE_WINDOWS[1]),
      undatedInstallments: block.undated.installments,
      otherCurrencyInstallments: otherCurrencyInstallments(financeFacts, direction),
      paymentsNotRecorded: block.dataQuality.some((quality) => quality.code === 'PAYMENTS_NOT_RECORDED'),
    };
  };

  // --- lead e trattative ---
  const [leadRow] = await tx.execute<{ new: number; qualifying: number; qualified: number; discarded: number; converted: number; recent: number }>(sql`
    select count(*) filter (where status = 'new')::int as new,
           count(*) filter (where status = 'qualifying')::int as qualifying,
           count(*) filter (where status = 'qualified')::int as qualified,
           count(*) filter (where status = 'discarded')::int as discarded,
           count(*) filter (where status = 'converted')::int as converted,
           count(*) filter (where created_at >= ${recentSince}::timestamptz)::int as recent
    from leads where organization_id = ${organizationId}`);
  const closingEnd = addDays(today, BRIEFING_CLOSING_DAYS);
  const [opportunityRow] = await tx.execute<{ other: number; closing: number; closing_value: string; late: number }>(sql`
    select count(*) filter (where currency <> ${FINANCE_CURRENCY})::int as other,
           count(*) filter (where expected_close_date between ${today}::date and ${closingEnd}::date)::int as closing,
           coalesce(sum(estimated_value) filter (where currency = ${FINANCE_CURRENCY}
             and expected_close_date between ${today}::date and ${closingEnd}::date), 0)::numeric(18,2)::text as closing_value,
           count(*) filter (where expected_close_date < ${today}::date)::int as late
    from opportunities where organization_id = ${organizationId} and stage in ('open', 'proposal')`);

  // --- posta e F24 ---
  const [mailRow] = await tx.execute<{ pending: number }>(sql`
    select count(*)::int as pending from mail_lead_candidates where organization_id = ${organizationId} and status = 'pending'`);
  const [taxRow] = await tx.execute<{ complete: number; incomplete: number }>(sql`
    select count(*) filter (where amount is not null and due_on is not null)::int as complete,
           count(*) filter (where amount is null or due_on is null)::int as incomplete
    from tax_payments where organization_id = ${organizationId} and status = 'draft'`);

  // --- consensi e azioni incerte (come il rapporto tecnico) ---
  // Da decidere sono solo le presentate; quelle in coda per il tetto giornaliero si contano a parte (puntata 68).
  const queue = await readApprovalQueueFacts(tx, organizationId, now);
  const [approvalRow] = await tx.execute<{ expiring: number }>(sql`
    select count(*) filter (where status = 'APPROVED' and expires_at > ${nowIso}::timestamptz
                              and expires_at <= ${hoursAhead}::timestamptz)::int as expiring
    from approvals where organization_id = ${organizationId}`);
  const [ledgerRow] = await tx.execute<{ uncertain: number; over24h: number }>(sql`
    select count(*) filter (where status in ('UNKNOWN', 'RECONCILING'))::int as uncertain,
           count(*) filter (where status in ('UNKNOWN', 'RECONCILING') and coalesce(
             (select min(e.created_at) from audit_events e
               where e.organization_id = l.organization_id and e.ledger_id = l.id and e.kind = 'action_result'
                 and e.details ->> 'status' = 'UNKNOWN'),
             l.updated_at) < ${hoursAgo}::timestamptz)::int as over24h
    from external_action_ledger l
    where l.organization_id = ${organizationId}`);

  // --- email in uscita: esito incerto; approvate e non partite (stessa regola di `outboundEmailState`) ---
  const [emailRow] = await tx.execute<{ uncertain: number; not_sent: number }>(sql`
    select count(*) filter (where l.status in ('UNKNOWN', 'RECONCILING'))::int as uncertain,
           count(*) filter (where ap.status = 'APPROVED' and ap.expires_at > ${nowIso}::timestamptz and d.created_at is not null
             and (q.requeued_at is null or q.requeued_at <= d.created_at)
             and (d.outcome = 'DENY' or exists (
               select 1 from audit_events r
               where r.organization_id = e.organization_id and r.approval_id = e.approval_id and r.kind = 'action_result'
                 and r.details ->> 'status' in ('PROVIDER_NOT_REGISTERED', 'PRECONDITION_FAILED') and r.created_at >= d.created_at)))::int as not_sent
    from outbound_emails e
    join approvals ap on ap.organization_id = e.organization_id and ap.id = e.approval_id
    left join external_action_ledger l on l.organization_id = e.organization_id and l.approval_id = e.approval_id
    left join lateral (
      select max(x.created_at) as approved_at from audit_events x
      where x.organization_id = e.organization_id and x.approval_id = e.approval_id and x.kind = 'approval_approved'
    ) a on true
    left join lateral (
      select x.outcome, x.created_at from audit_events x
      where x.organization_id = e.organization_id and x.approval_id = e.approval_id and x.kind = 'governor_decision'
        and x.created_at > a.approved_at
      order by x.created_at desc, x.id desc limit 1
    ) d on true
    left join lateral (
      select max(x.created_at) as requeued_at from audit_events x
      where x.organization_id = e.organization_id and x.approval_id = e.approval_id and x.kind = 'approval_requeued'
    ) q on true
    where e.organization_id = ${organizationId}`);

  // --- collegamenti: ultima esecuzione (stato e codice chiusi, ore trascorse) ---
  const runOf = async (table: string, filter: SQL) => {
    const [row] = await tx.execute<{ status: string | null; outcome_code: string | null; requested_at: Timestamp; finished_at: Timestamp; active: number }>(sql`
      with r as (select * from ${sql.identifier(table)} where organization_id = ${organizationId} and ${filter})
      select l.status, l.outcome_code, l.requested_at, l.finished_at,
        (select count(*) from r where status in ('queued', 'running'))::int as active
      from (select 1) as one
      left join lateral (select * from r order by requested_at desc, id desc limit 1) l on true`);
    return {
      active: (row?.active ?? 0) > 0,
      lastRun:
        row && row.status !== null
          ? {
              status: briefingRunStatus(row.status, table),
              outcomeCode: systemReportCode(row.outcome_code),
              hoursSinceRequested: hoursSince(now, row.requested_at) ?? 0,
              hoursSinceFinished: hoursSince(now, row.finished_at),
            }
          : null,
    };
  };

  const facts: BriefingFacts = {
    schemaVersion: 2,
    generatedAt: nowIso,
    today,
    currency: 'EUR',
    emergencyStop: { active: emergencyActive, since: emergencyActive ? iso(control?.changed_at ?? null) : null },
    deadlines: { overdue: deadlineWindow('overdue'), dueToday: deadlineWindow('today'), next7Days: deadlineWindow('week') },
    receivables: aging('issued', dashboard.receivables),
    payables: aging('received', dashboard.payables),
    cashOutlook: {
      windows: dashboard.cashOutlook.windows.map((window) => ({
        days: window.days,
        inflows: window.inflows,
        outflows: window.outflows.total,
        balance: window.balance,
      })),
      alreadyOverdue: {
        receivables: dashboard.cashOutlook.alreadyOverdue.receivables,
        payables: dashboard.cashOutlook.alreadyOverdue.payables,
        taxPayments: dashboard.cashOutlook.alreadyOverdue.taxPayments,
        taxPaymentCount: dashboard.cashOutlook.alreadyOverdue.taxPaymentCount,
      },
      taxPaymentsToComplete: dashboard.cashOutlook.taxPaymentsToComplete.count,
      commissionsPayable: dashboard.cashOutlook.commissionsPayable.amount,
    },
    signals: {
      active: dashboard.signals.map((signal) => ({
        code: briefingCode(BRIEFING_SIGNAL_CODES, signal.code),
        severity: signal.severity,
        trigger: briefingCode(BRIEFING_SIGNAL_TRIGGERS, signal.trigger),
        measured: signal.measured,
        threshold: signal.threshold,
      })),
      notEvaluated: dashboard.notEvaluated.map((item) => ({
        code: briefingCode(BRIEFING_SIGNAL_CODES, item.code),
        reason: briefingCode(BRIEFING_REASON_CODES, item.reason),
      })),
    },
    sales: {
      leads: {
        new: leadRow?.new ?? 0,
        qualifying: leadRow?.qualifying ?? 0,
        qualified: leadRow?.qualified ?? 0,
        discarded: leadRow?.discarded ?? 0,
        converted: leadRow?.converted ?? 0,
        createdLast7Days: leadRow?.recent ?? 0,
      },
      opportunities: {
        open: dashboard.pipeline.open.count,
        openValue: dashboard.pipeline.open.value,
        openWithoutValue: dashboard.pipeline.open.withoutValue,
        openOtherCurrency: opportunityRow?.other ?? 0,
        closingWithin30Days: { count: opportunityRow?.closing ?? 0, value: money(opportunityRow?.closing_value) },
        expectedCloseOverdue: opportunityRow?.late ?? 0,
      },
    },
    mail: { candidatesPending: mailRow?.pending ?? 0 },
    taxPayments: { draftsToConfirm: taxRow?.complete ?? 0, draftsToComplete: taxRow?.incomplete ?? 0 },
    commissions: {
      toPayNow: dashboard.commissions.toPay.amount,
      payableRows: dashboard.commissions.toPay.rows,
      agentsToPay: dashboard.commissions.toPay.agents,
      toRecover: dashboard.commissions.toRecover.amount,
      openReviews: dashboard.commissions.openReviews.count,
    },
    approvals: {
      pending: queue.pending,
      oldestPendingHours: queue.oldestPendingHours,
      queued: queue.queued,
      oldestQueuedHours: queue.oldestQueuedHours,
      lastQueuedExpectedDay: queue.lastQueuedExpectedDay,
      approvedExpiringWithin24h: approvalRow?.expiring ?? 0,
    },
    actions: { uncertain: ledgerRow?.uncertain ?? 0, uncertainOver24h: ledgerRow?.over24h ?? 0 },
    outboundEmails: { uncertain: emailRow?.uncertain ?? 0, approvedNotSent: emailRow?.not_sent ?? 0 },
    connections: {
      fattureInCloud: await runOf('import_runs', sql`source = 'fatture_in_cloud'`),
      mailLeads: await runOf('mail_runs', sql`purpose = 'leads'`),
      mailF24: await runOf('mail_runs', sql`purpose = 'f24'`),
      calendar: await runOf('calendar_sync_runs', sql`true`),
    },
  };
  // Ai limiti la forma si ricontrolla: un campo in più, un tipo sbagliato o un codice fuori elenco ⇒ errore.
  return briefingFactsSchema.parse(facts);
}

function briefingRunStatus(value: string, table: string): (typeof SYSTEM_REPORT_RUN_STATUSES)[number] {
  if ((SYSTEM_REPORT_RUN_STATUSES as readonly string[]).includes(value)) return value as (typeof SYSTEM_REPORT_RUN_STATUSES)[number];
  throw new Error(`Valore fuori elenco nei dati del briefing: ${table}.status`);
}

/** Rate non pagate in un'altra valuta, per verso: contate, mai sommate. */
function otherCurrencyInstallments(facts: FinanceFacts, direction: FinanceDirection): number {
  return facts.openInstallments
    .filter((fact) => fact.direction === direction && !isEur(fact.currency))
    .reduce((n, fact) => n + fact.count, 0);
}
