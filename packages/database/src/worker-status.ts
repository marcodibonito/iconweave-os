import type { WorkerStatusResponse, WorkerWaiting } from '@iconweave/contracts';
import { WORKER_LOST_AFTER_MS, WORKER_STARTS_WINDOW_HOURS, type WorkerInstanceFact, workerStatus } from '@iconweave/core';
import { sql } from 'drizzle-orm';
import type { Database } from './index.js';

// Stato del worker (puntata 113). Una sola lettura, dentro una transazione `repeatable read, read only`:
// - da `worker_instances` (tabella di SISTEMA, senza azienda: un worker serve tutte le aziende; punto aperto per il SaaS)
//   le sole righe che servono alla regola pura `workerStatus` di core: le istanze non chiuse con un segno di vita entro
//   la soglia e l'ultima per avvio; più il numero di avvii delle ultime 24 ore. Mai l'identificativo né l'impronta
//   dell'host;
// - per l'azienda della sessione, i lavori che aspettano il worker, solo conteggi dalle nostre tabelle (mai lo schema
//   interno di pg-boss). Le copie (`backup_runs`) riguardano l'intero database anche se chieste da un'azienda: si contano
//   quelle dell'azienda. Le pulizie della conservazione di sistema (senza azienda) non si contano.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

interface InstanceRow extends Record<string, unknown> {
  started_at: string;
  last_seen_at: string;
  stopped_at: string | null;
  code_version: string | null;
}

interface WaitingRow extends Record<string, unknown> {
  kind: string;
  queued: number;
  running: number;
}

/** Fatti letti: istanze per la regola, avvii recenti, lavori in attesa. */
export interface WorkerStatusFacts {
  instances: WorkerInstanceFact[];
  startsLast24h: number;
  waiting: WorkerWaiting;
}

const RUN_KINDS = ['imports', 'mail', 'calendar', 'reports', 'backups', 'retention'] as const;

/** Lettura dentro una transazione aperta da chi chiama. */
export async function readWorkerStatusFactsIn(
  tx: Pick<Transaction, 'execute'>,
  input: { organizationId: string; now: Date; lostAfterMs?: number },
): Promise<WorkerStatusFacts> {
  const now = input.now.toISOString();
  const limit = new Date(input.now.getTime() - (input.lostAfterMs ?? WORKER_LOST_AFTER_MS)).toISOString();
  const startsFrom = new Date(input.now.getTime() - WORKER_STARTS_WINDOW_HOURS * 3_600_000).toISOString();
  const instances = await tx.execute<InstanceRow>(sql`
    (select started_at::text, last_seen_at::text, stopped_at::text, code_version from worker_instances
      where stopped_at is null and last_seen_at >= ${limit}::timestamptz)
    union
    (select started_at::text, last_seen_at::text, stopped_at::text, code_version from worker_instances
      order by started_at desc, id desc limit 1)`);
  const [starts] = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from worker_instances where started_at > ${startsFrom}::timestamptz`);
  const org = input.organizationId;
  const runs = await tx.execute<WaitingRow>(sql`
    select kind, count(*) filter (where status = 'queued')::int as queued, count(*) filter (where status = 'running')::int as running
    from (
      select 'imports' as kind, status from import_runs where organization_id = ${org} and status in ('queued', 'running')
      union all select 'mail', status from mail_runs where organization_id = ${org} and status in ('queued', 'running')
      union all select 'calendar', status from calendar_sync_runs where organization_id = ${org} and status in ('queued', 'running')
      union all select 'reports', status from agent_reports where organization_id = ${org} and status in ('queued', 'running')
      union all select 'backups', status from backup_runs where organization_id = ${org} and status in ('queued', 'running')
      union all select 'retention', status from retention_runs where organization_id = ${org} and status in ('queued', 'running')
    ) w group by kind`);
  const [approved] = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from approvals a
    where a.organization_id = ${org} and a.status = 'APPROVED' and a.expires_at > ${now}::timestamptz
      and not exists (select 1 from external_action_ledger l where l.organization_id = a.organization_id and l.approval_id = a.id)`);
  const byKind = new Map(runs.map((row) => [row.kind, { queued: Number(row.queued), running: Number(row.running) }]));
  const runsOf = (kind: (typeof RUN_KINDS)[number]) => byKind.get(kind) ?? { queued: 0, running: 0 };
  return {
    instances: instances.map((row) => ({
      startedAt: new Date(row.started_at),
      lastSeenAt: new Date(row.last_seen_at),
      stoppedAt: row.stopped_at === null ? null : new Date(row.stopped_at),
      codeVersion: row.code_version,
    })),
    startsLast24h: Number(starts?.n ?? 0),
    waiting: {
      imports: runsOf('imports'),
      mail: runsOf('mail'),
      calendar: runsOf('calendar'),
      reports: runsOf('reports'),
      backups: runsOf('backups'),
      retention: runsOf('retention'),
      approvedNotStarted: Number(approved?.n ?? 0),
    },
  };
}

/** Stato del worker per l'azienda della sessione: la risposta di `GET /worker/status`. */
export async function readWorkerStatus(
  db: Database,
  input: { organizationId: string; now: Date; lostAfterMs?: number },
): Promise<WorkerStatusResponse> {
  const lostAfterMs = input.lostAfterMs ?? WORKER_LOST_AFTER_MS;
  const facts = await db.transaction((tx) => readWorkerStatusFactsIn(tx, { ...input, lostAfterMs }), {
    isolationLevel: 'repeatable read',
    accessMode: 'read only',
  });
  const status = workerStatus(facts.instances, input.now, lostAfterMs);
  return {
    state: status.state,
    since: status.since?.toISOString() ?? null,
    lastSeenAt: status.lastSeenAt?.toISOString() ?? null,
    codeVersion: status.codeVersion,
    lostAfterSeconds: Math.round(lostAfterMs / 1000),
    startsLast24h: facts.startsLast24h,
    waiting: facts.waiting,
    checkedAt: input.now.toISOString(),
  };
}
