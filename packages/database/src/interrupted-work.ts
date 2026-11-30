import type {
  InterruptedWorkCodeValue,
  InterruptedWorkItem,
  InterruptedWorkKindValue,
  InterruptedWorkListResponse,
  InterruptedWorkSubject,
  InterruptedWorkSummaryResponse,
} from '@iconweave/contracts';
import {
  INTERRUPTED_WORK_KINDS,
  INTERRUPTED_WORK_STALE_HOURS,
  INTERRUPTED_WORK_WINDOW_DAYS,
  type InterruptedWorkKind,
  interruptedWorkEffect,
  interruptedWorkPicker,
  interruptionStale,
} from '@iconweave/core';
import { sql } from 'drizzle-orm';
import type { Database } from './index.js';

// Lavoro interrotto (puntata 65): una vista calcolata alla lettura e mai salvata. Una riga per ogni esecuzione chiusa
// da un'interruzione negli ultimi 30 giorni (`WORKER_STOPPED`, `WORKER_LOST`, `LEASE_EXPIRED`) e per ogni azione
// esterna ancora incerta (`UNKNOWN`, `RECONCILING`, qualunque sia l'età: resta aperta finché non si riconcilia). Una sola
// lettura aggregata (un'unione con le riprese calcolate in laterale) dentro una transazione `repeatable read, read
// only`; il resto (chi riprende, effetto possibile, stato, ordine, pagine) lo fanno le regole pure di core.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'execute'>;

type RawRow = {
  kind: InterruptedWorkKind;
  id: string;
  key: string;
  subject_kind: InterruptedWorkSubject['subjectKind'];
  subject_id: string | null;
  at: string;
  started_at: string | null;
  code: InterruptedWorkCodeValue;
  origin: string | null;
  resumed_kind: InterruptedWorkKind | null;
  resumed_id: string | null;
  resumed_at: string | null;
  pending: boolean;
  uncertain_ids: string[] | null;
};

const iso = (value: string | null): string | null => (value === null ? null : new Date(value).toISOString());

/** Tutte le righe della vista dell'azienda (finestra di 30 giorni, azioni incerte comprese), già composte. */
export async function readInterruptedWorkIn(tx: Executor, input: { organizationId: string; now: Date }): Promise<InterruptedWorkItem[]> {
  const org = input.organizationId;
  const since = new Date(input.now.getTime() - INTERRUPTED_WORK_WINDOW_DAYS * 86_400_000).toISOString();
  const codes = sql`('WORKER_STOPPED', 'WORKER_LOST', 'LEASE_EXPIRED')`;
  const rows = await tx.execute<RawRow>(sql`
    select 'agent_report' as kind, o.id, o.task_key as key,
      case when o.lead_id is not null then 'lead' when o.mail_candidate_id is not null then 'mail_candidate'
           when o.opportunity_id is not null then 'opportunity' when o.initiative_id is not null then 'initiative'
           when o.agent_task_id is not null then 'agent_task' when o.period_year is not null then 'year' end as subject_kind,
      coalesce(o.lead_id::text, o.mail_candidate_id::text, o.opportunity_id::text, o.initiative_id::text,
        o.agent_task_id::text, o.period_year::text) as subject_id,
      o.finished_at::text as at, o.started_at::text as started_at, o.outcome_code as code, o.origin,
      case when n.id is not null then 'agent_report' end as resumed_kind, n.id::text as resumed_id, n.requested_at::text as resumed_at,
      exists (select 1 from agent_reports p where p.organization_id = o.organization_id and p.task_key = o.task_key
        and p.status in ('queued', 'running')
        and p.lead_id is not distinct from o.lead_id and p.mail_candidate_id is not distinct from o.mail_candidate_id
        and p.opportunity_id is not distinct from o.opportunity_id and p.initiative_id is not distinct from o.initiative_id
        and p.agent_task_id is not distinct from o.agent_task_id) as pending,
      null::text[] as uncertain_ids
    from agent_reports o
    left join lateral (
      select r.id, r.requested_at from agent_reports r
      where r.organization_id = o.organization_id and r.id <> o.id
        and (r.resumes_report_id = o.id
          or (r.task_key = o.task_key and r.requested_at >= o.finished_at
            and r.lead_id is not distinct from o.lead_id and r.mail_candidate_id is not distinct from o.mail_candidate_id
            and r.opportunity_id is not distinct from o.opportunity_id and r.initiative_id is not distinct from o.initiative_id
            and r.agent_task_id is not distinct from o.agent_task_id and r.period_year is not distinct from o.period_year))
      order by (r.resumes_report_id = o.id) desc nulls last, r.requested_at, r.id limit 1) n on true
    where o.organization_id = ${org} and o.status = 'failed' and o.outcome_code in ${codes} and o.finished_at >= ${since}::timestamptz

    union all
    select 'model_comparison', i.id, i.case_key, null, i.comparison_id::text,
      i.finished_at::text, i.started_at::text, i.outcome_code, 'manual',
      case when n.id is not null then 'model_comparison' end, n.id::text, n.created_at::text, false, null::text[]
    from model_comparison_items i
    left join lateral (
      select c.id, c.created_at from model_comparisons c
      where c.organization_id = i.organization_id and c.id <> i.comparison_id and c.created_at >= i.finished_at
      order by c.created_at, c.id limit 1) n on true
    where i.organization_id = ${org} and i.status = 'failed' and i.outcome_code in ${codes} and i.finished_at >= ${since}::timestamptz

    union all
    select 'backup', b.id, b.kind, null, null, b.finished_at::text, b.started_at::text, b.error_code, b.origin,
      case when n.id is not null then 'backup' end, n.id::text, n.queued_at::text, false, null::text[]
    from backup_runs b
    left join lateral (
      select x.id, x.queued_at from backup_runs x
      where x.organization_id = b.organization_id and x.id <> b.id and x.kind = b.kind and x.queued_at >= b.finished_at
      order by x.queued_at, x.id limit 1) n on true
    where b.organization_id = ${org} and b.status = 'failed' and b.error_code in ${codes} and b.finished_at >= ${since}::timestamptz

    union all
    select 'import', r.id, r.source, null, null, r.finished_at::text, r.started_at::text, r.outcome_code, r.trigger,
      case when n.id is not null then 'import' end, n.id::text, n.requested_at::text, false, null::text[]
    from import_runs r
    left join lateral (
      select x.id, x.requested_at from import_runs x
      where x.organization_id = r.organization_id and x.id <> r.id and x.source = r.source and x.requested_at >= r.finished_at
      order by x.requested_at, x.id limit 1) n on true
    where r.organization_id = ${org} and r.status = 'failed' and r.outcome_code in ${codes} and r.finished_at >= ${since}::timestamptz

    union all
    select 'mail', r.id, r.purpose, null, null, r.finished_at::text, r.started_at::text, r.outcome_code, r.trigger,
      case when n.id is not null then 'mail' end, n.id::text, n.requested_at::text, false, null::text[]
    from mail_runs r
    left join lateral (
      select x.id, x.requested_at from mail_runs x
      where x.organization_id = r.organization_id and x.id <> r.id and x.purpose = r.purpose and x.requested_at >= r.finished_at
      order by x.requested_at, x.id limit 1) n on true
    where r.organization_id = ${org} and r.status = 'failed' and r.outcome_code in ${codes} and r.finished_at >= ${since}::timestamptz

    union all
    select 'calendar', r.id, 'calendar', null, null, r.finished_at::text, r.started_at::text, r.outcome_code, r.trigger,
      case when n.id is not null then 'calendar' end, n.id::text, n.requested_at::text, false,
      array(select l.id::text from external_action_ledger l
        where l.organization_id = r.organization_id and l.operation_type like 'calendar.%'
          and l.status in ('UNKNOWN', 'RECONCILING')
          and l.created_at >= coalesce(r.started_at, r.requested_at) and l.created_at <= r.finished_at
        order by l.created_at, l.id limit 50)
    from calendar_sync_runs r
    left join lateral (
      select x.id, x.requested_at from calendar_sync_runs x
      where x.organization_id = r.organization_id and x.id <> r.id and x.requested_at >= r.finished_at
      order by x.requested_at, x.id limit 1) n on true
    where r.organization_id = ${org} and r.status = 'failed' and r.outcome_code in ${codes} and r.finished_at >= ${since}::timestamptz

    union all
    select 'ledger', l.id, l.operation_type, null, null, l.created_at::text, null, l.status, null,
      null, null, null, false, null::text[]
    from external_action_ledger l
    where l.organization_id = ${org} and l.status in ('UNKNOWN', 'RECONCILING')`);
  return rows.map((row) => composeItem(row, input.now));
}

function composeItem(row: RawRow, now: Date): InterruptedWorkItem {
  const at = new Date(row.at);
  const uncertain = row.uncertain_ids ?? [];
  const resumedBy =
    row.resumed_id !== null && row.resumed_kind !== null && row.resumed_at !== null
      ? { kind: row.resumed_kind as InterruptedWorkKindValue, id: row.resumed_id, at: iso(row.resumed_at) as string }
      : null;
  const state = resumedBy !== null ? 'resumed' : 'open';
  return {
    kind: row.kind,
    id: row.id,
    subject: { key: row.key, subjectKind: row.subject_kind, subjectId: row.subject_id },
    at: at.toISOString(),
    startedAt: iso(row.started_at),
    code: row.code,
    pickedUpBy: interruptedWorkPicker(row.kind, row.origin),
    possibleEffect: interruptedWorkEffect(row.kind, uncertain.length > 0),
    state,
    resumedBy,
    resumable: row.kind === 'agent_report' && state === 'open' && !row.pending,
    ledgerId: row.kind === 'ledger' ? row.id : null,
    uncertainLedgerIds: uncertain,
    stale: interruptionStale({ state, at }, now, INTERRUPTED_WORK_STALE_HOURS),
  };
}

/** Ordine: prima le aperte, poi dalla più recente. */
const compareItems = (a: InterruptedWorkItem, b: InterruptedWorkItem): number =>
  (a.state === b.state ? 0 : a.state === 'open' ? -1 : 1) || b.at.localeCompare(a.at) || a.id.localeCompare(b.id);

const inReadTransaction = <T>(db: Database, run: (tx: Transaction) => Promise<T>): Promise<T> =>
  db.transaction((tx) => run(tx), { isolationLevel: 'repeatable read', accessMode: 'read only' });

/** Elenco a pagine con i filtri per tipo e stato. */
export async function listInterruptedWork(
  db: Database,
  input: { organizationId: string; now: Date; limit: number; offset: number; kind?: InterruptedWorkKindValue; state?: 'open' | 'resumed' },
): Promise<InterruptedWorkListResponse> {
  const all = await inReadTransaction(db, (tx) => readInterruptedWorkIn(tx, input));
  const filtered = all
    .filter((item) => (input.kind === undefined || item.kind === input.kind) && (input.state === undefined || item.state === input.state))
    .sort(compareItems);
  return {
    items: filtered.slice(input.offset, input.offset + input.limit),
    total: filtered.length,
    limit: input.limit,
    offset: input.offset,
    windowDays: INTERRUPTED_WORK_WINDOW_DAYS,
  };
}

/** Riepilogo: totale, aperte, riprese, aperte da oltre 24 ore, per tipo. */
export function summarizeInterruptedWork(items: readonly InterruptedWorkItem[]): InterruptedWorkSummaryResponse {
  const byKind = Object.fromEntries(INTERRUPTED_WORK_KINDS.map((kind) => [kind, { open: 0, resumed: 0 }])) as InterruptedWorkSummaryResponse['byKind'];
  let open = 0;
  let staleOpen = 0;
  for (const item of items) {
    byKind[item.kind][item.state] += 1;
    if (item.state === 'open') open += 1;
    if (item.stale) staleOpen += 1;
  }
  return { windowDays: INTERRUPTED_WORK_WINDOW_DAYS, total: items.length, open, resumed: items.length - open, staleOpen, byKind };
}

export async function readInterruptedWorkSummary(db: Database, input: { organizationId: string; now: Date }): Promise<InterruptedWorkSummaryResponse> {
  const all = await inReadTransaction(db, (tx) => readInterruptedWorkIn(tx, input));
  return summarizeInterruptedWork(all);
}
