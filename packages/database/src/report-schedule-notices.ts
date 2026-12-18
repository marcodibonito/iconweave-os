import { type ReportSkipCode, reportSkipSeries, type ReportTurnFact, type SkippedReportFact } from '@iconweave/core';
import { sql } from 'drizzle-orm';
import type { Database } from './index.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'execute'>;

/**
 * Serie aperte di turni saltati dei rapporti pianificati, per l'avviso Telegram (puntata 95): solo compiti con la
 * pianificazione accesa, solo i turni della versione in uso dopo l'ultimo rapporto creato. Il database comprime i turni in
 * tratti di salti uguali (primo turno del tratto), così una serie lunga un anno è una riga e il suo primo turno, che fa la
 * chiave dell'avviso, non cambia mai; la regola resta quella pura di core (`reportSkipSeries`). `notify` solo se l'ultimo
 * turno è saltato dopo `cutoff` (prima attivazione del canale, ultime 24 ore).
 */
export async function readSkippedReports(db: Executor, input: { organizationId: string; cutoff: string }): Promise<SkippedReportFact[]> {
  const { organizationId } = input;
  const rows = await db.execute<{ task_key: string; schedule_id: string; turn_id: string; skip_code: ReportSkipCode; updated_at: string | Date }>(sql`
    with latest as (
      select distinct on (task_key) id, task_key, enabled from agent_report_schedules
      where organization_id = ${organizationId}
      order by task_key, version desc
    ), turns as (
      select t.id, t.task_key, t.schedule_id, t.skip_code, t.scheduled_for, t.updated_at,
        lag(t.skip_code) over (partition by t.task_key order by t.scheduled_for) as previous_code
      from latest l
      join agent_report_schedule_turns t
        on t.organization_id = ${organizationId} and t.task_key = l.task_key and t.schedule_id = l.id and t.status = 'skipped'
      where l.enabled and t.scheduled_for > coalesce((
        select max(c.scheduled_for) from agent_report_schedule_turns c
        where c.organization_id = ${organizationId} and c.task_key = l.task_key and c.status = 'created'), '-infinity'::date)
    ), runs as (
      select turns.*, count(*) filter (where previous_code is distinct from skip_code) over (partition by task_key order by scheduled_for) as run
      from turns
    )
    select task_key, (array_agg(schedule_id))[1] as schedule_id, (array_agg(id order by scheduled_for))[1] as turn_id, skip_code,
      (array_agg(updated_at order by scheduled_for desc))[1] as updated_at
    from runs group by task_key, run, skip_code
    order by task_key, run desc`);
  const byTask = new Map<string, { scheduleId: string; latestAt: number; turns: ReportTurnFact[] }>();
  for (const row of rows) {
    const task = byTask.get(row.task_key) ?? { scheduleId: row.schedule_id, latestAt: new Date(row.updated_at).getTime(), turns: [] };
    task.turns.push({ turnId: row.turn_id, scheduleId: row.schedule_id, status: 'skipped', skipCode: row.skip_code });
    byTask.set(row.task_key, task);
  }
  const cutoff = Date.parse(input.cutoff);
  return [...byTask.values()].flatMap(({ scheduleId, latestAt, turns }) => {
    const series = reportSkipSeries(turns, scheduleId);
    return series === null ? [] : [{ turnId: series.turnId, code: series.code, notify: series.current && latestAt >= cutoff }];
  });
}
