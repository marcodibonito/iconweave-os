import {
  CALENDAR_QUEUED_EXPIRY_SECONDS,
  CALENDAR_RUN_STALE_SECONDS,
  FIC_QUEUED_EXPIRY_SECONDS,
  FIC_RUN_STALE_SECONDS,
  MAIL_QUEUED_EXPIRY_SECONDS,
  MAIL_RUN_STALE_SECONDS,
  type MailPurpose,
  READ_IGNORED_CODES,
  READ_RETRY_CODES,
  type ScheduledReadService,
} from '@iconweave/contracts';
import { type DataReadKey, type ReadTurnFacts, type ReadTurnState, readTurnState, retryFailureNotifies } from '@iconweave/core';
import { type SQL, sql } from 'drizzle-orm';
import { enqueueCalendarSyncRun, lockCalendarRuns } from './calendar-runs.js';
import { activeImportRuns, enqueueImportRun, lockImportRuns } from './import-runs.js';
import { enqueueMailRun, lockMailRuns } from './mail-runs.js';
import type { Database } from './index.js';

// Letture pianificate (puntata 101): il turno ancora dovuto, gli errori di cui avvisare e l'età dei dati letti. Solo dai
// registri delle esecuzioni: mai un messaggio, un indirizzo o un contenuto. Le regole sono in `scheduled-read-rules` di core.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'execute'>;

/** Una lettura pianificata: per la posta anche lo scopo, perché lead e F24 hanno turni indipendenti. */
export type ScheduledRead = { service: 'fatture_in_cloud' } | { service: 'mail'; purpose: MailPurpose } | { service: 'calendar' };

const RUN_TABLE: Readonly<Record<ScheduledReadService, { table: SQL; staleSeconds: number; queuedExpirySeconds: number }>> = {
  fatture_in_cloud: { table: sql.raw('import_runs'), staleSeconds: FIC_RUN_STALE_SECONDS, queuedExpirySeconds: FIC_QUEUED_EXPIRY_SECONDS },
  mail: { table: sql.raw('mail_runs'), staleSeconds: MAIL_RUN_STALE_SECONDS, queuedExpirySeconds: MAIL_QUEUED_EXPIRY_SECONDS },
  calendar: { table: sql.raw('calendar_sync_runs'), staleSeconds: CALENDAR_RUN_STALE_SECONDS, queuedExpirySeconds: CALENDAR_QUEUED_EXPIRY_SECONDS },
};

const retryCodes = (service: ScheduledReadService): SQL =>
  sql.join(
    READ_RETRY_CODES[service].map((code) => sql`${code}`),
    sql`, `,
  );

/** Esito che non conta (interrotta dal sonno del computer, puntata 107): né tentativo, né avviso, né fine della serie. */
const notIgnored = (service: ScheduledReadService, alias?: SQL): SQL => {
  const column = alias ? sql`${alias}.outcome_code` : sql`outcome_code`;
  return sql`coalesce(${column} not in (${sql.join(
    READ_IGNORED_CODES[service].map((code) => sql`${code}`),
    sql`, `,
  )}), true)`;
};

/** Aziende che hanno già chiesto almeno una lettura del servizio: la prima la chiede sempre il proprietario. */
export async function scheduledReadOrganizations(db: Executor, service: ScheduledReadService): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(sql`select distinct organization_id as id from ${RUN_TABLE[service].table} order by 1`);
  return [...rows].map((row) => row.id);
}

/** Fatti di un turno. «Attiva» è la stessa regola delle richieste a mano: accodata di recente o con segni di vita. */
async function readTurnFacts(tx: Executor, input: { read: ScheduledRead; organizationId: string; turnStartsAt: Date; now: Date }): Promise<ReadTurnFacts> {
  const { read, now } = input;
  const { table, staleSeconds, queuedExpirySeconds } = RUN_TABLE[read.service];
  const own = sql`organization_id = ${input.organizationId} ${read.service === 'mail' ? sql`and purpose = ${read.purpose}` : sql``}`;
  const turn = sql`requested_at >= ${input.turnStartsAt.toISOString()}::timestamptz`;
  const before = (seconds: number) => sql`${new Date(now.getTime() - seconds * 1000).toISOString()}::timestamptz`;
  const [state] = await tx.execute<{ succeeded: boolean; active: boolean }>(sql`
    select exists (select 1 from ${table} where ${own} and ${turn} and status = 'completed') as succeeded,
           exists (select 1 from ${table} where ${own}
                     and ((status = 'queued' and requested_at >= ${before(queuedExpirySeconds)})
                       or (status = 'running' and heartbeat_at >= ${before(staleSeconds)}))) as active`);
  // Un tentativo senza esito e non più attivo è abbandonato: finisce dall'ultimo segno di vita, e si riprova.
  const attempts = await tx.execute<{ finished_at: string | Date; retry: boolean }>(sql`
    select coalesce(finished_at, heartbeat_at, requested_at) as finished_at,
           (status in ('queued', 'running') or coalesce(outcome_code in (${retryCodes(read.service)}), false)) as retry
      from ${table} where ${own} and ${turn} and trigger = 'schedule' and status <> 'completed' and ${notIgnored(read.service)}`);
  return {
    succeeded: state?.succeeded === true,
    active: state?.active === true,
    attempts: [...attempts].map((row) => ({ finishedAt: new Date(row.finished_at), effect: row.retry ? 'retry' : 'stop' })),
  };
}

/** `waiting_invoices`: il calendario è dovuto, ma un'importazione è attiva e può creare scadenze nuove. */
export type DueReadOutcome = 'enqueued' | 'waiting_invoices' | Exclude<ReadTurnState, 'due'>;

/**
 * Accoda la lettura se il suo ultimo turno è ancora dovuto. Controllo e accodamento stanno nella stessa transazione, sotto
 * il lock consultivo delle richieste a mano: due giri o due worker insieme ne accodano una sola.
 *
 * Il calendario aspetta un'importazione attiva, mai una soltanto dovuta: il giro accoda prima le fatture, quindi quella che
 * sta per partire è già attiva. Se fallisce, aspetta un nuovo tentativo o non si accoda, il calendario parte lo stesso.
 */
export async function enqueueDueRead(
  db: Database,
  input: { read: ScheduledRead; organizationId: string; turnStartsAt: Date; now: Date },
  send: (tx: Transaction, job: { organizationId: string; runId: string }) => Promise<void>,
): Promise<DueReadOutcome> {
  const { read, organizationId, now } = input;
  const { staleSeconds, queuedExpirySeconds } = RUN_TABLE[read.service];
  const run = { organizationId, trigger: 'schedule' as const, requestedBy: null, now, staleSeconds, queuedExpirySeconds };
  return db.transaction(async (tx) => {
    if (read.service === 'fatture_in_cloud') await lockImportRuns(tx, { organizationId, source: 'fatture_in_cloud' });
    else if (read.service === 'mail') await lockMailRuns(tx, { organizationId, purpose: read.purpose });
    else await lockCalendarRuns(tx, { organizationId });
    const state = readTurnState(await readTurnFacts(tx, input), now);
    if (state !== 'due') return state;
    if (read.service === 'fatture_in_cloud') await enqueueImportRun(tx, { ...run, source: 'fatture_in_cloud' }, send);
    else if (read.service === 'mail') await enqueueMailRun(tx, { ...run, purpose: read.purpose }, send);
    else {
      const invoices = RUN_TABLE.fatture_in_cloud;
      const importing = await activeImportRuns(tx, {
        organizationId,
        source: 'fatture_in_cloud',
        now,
        staleSeconds: invoices.staleSeconds,
        queuedExpirySeconds: invoices.queuedExpirySeconds,
      });
      if (importing.length > 0) return 'waiting_invoices';
      await enqueueCalendarSyncRun(tx, run, send);
    }
    return 'enqueued';
  });
}

export interface FailedReadRun {
  source: 'import' | 'mail' | 'calendar';
  id: string;
  finishedAt: Date;
  outcomeCode: string | null;
}

/**
 * Esecuzioni non riuscite dopo `cutoff` di cui si avvisa. Una pianificata con un errore passeggero ha altri tentativi, quindi
 * avvisa solo come dice `retryFailureNotifies`; tutte le altre (a mano, dopo un'importazione, errori che non passano da
 * soli) avvisano sempre, una per esecuzione. Un'esecuzione interrotta dal sonno del computer (`SYSTEM_SLEPT`) non avvisa
 * mai e non interrompe né allunga la serie.
 */
export async function readFailedReads(db: Executor, input: { organizationId: string; cutoff: string }): Promise<FailedReadRun[]> {
  const failedOf = (source: FailedReadRun['source'], service: ScheduledReadService): SQL => {
    const { table } = RUN_TABLE[service];
    const codes = retryCodes(service);
    const same = (alias: SQL) => sql`${alias}.organization_id = r.organization_id ${service === 'mail' ? sql`and ${alias}.purpose = r.purpose` : sql``}`;
    const passing = (alias: SQL) => sql`(${alias}.trigger = 'schedule' and ${alias}.status = 'failed' and ${alias}.outcome_code in (${codes}))`;
    const [p, k, r] = [sql.raw('p'), sql.raw('k'), sql.raw('r')];
    // Posizione nella serie: errori passeggeri pianificati dall'ultima lettura riuscita o dall'ultimo errore definitivo.
    return sql`
      select ${source}::text as source, r.id, r.finished_at, r.outcome_code, case when ${passing(r)} then (
        select count(*)::int from ${table} p where ${same(p)} and ${passing(p)} and p.requested_at <= r.requested_at
          and p.requested_at > coalesce((
            select max(k.requested_at) from ${table} k where ${same(k)} and k.requested_at < r.requested_at
              and (k.status = 'completed' or (k.trigger = 'schedule' and k.status = 'failed' and not ${passing(k)} and ${notIgnored(service, k)}))
          ), '-infinity'::timestamptz)
      ) end as position
      from ${table} r
      where r.organization_id = ${input.organizationId} and r.status = 'failed' and r.finished_at >= ${input.cutoff}::timestamptz
        and ${notIgnored(service, r)}`;
  };
  const rows = await db.execute<{ source: FailedReadRun['source']; id: string; finished_at: string | Date; outcome_code: string | null; position: number | null }>(
    sql`${failedOf('import', 'fatture_in_cloud')} union all ${failedOf('mail', 'mail')} union all ${failedOf('calendar', 'calendar')}`,
  );
  return [...rows]
    .filter((row) => row.position === null || retryFailureNotifies(row.position))
    .map((row) => ({ source: row.source, id: row.id, finishedAt: new Date(row.finished_at), outcomeCode: row.outcome_code }));
}

/** Fine dell'ultima lettura riuscita, per lettura; null se mai. Una sola istruzione, usata da tutte le pagine. */
export async function readLastSucceededReads(db: Executor, organizationId: string): Promise<Record<DataReadKey, Date | null>> {
  const [row] = await db.execute<Record<DataReadKey, string | Date | null>>(sql`
    select (select max(finished_at) from import_runs
              where organization_id = ${organizationId} and source = 'fatture_in_cloud' and status = 'completed') as fatture_in_cloud,
           (select max(finished_at) from mail_runs
              where organization_id = ${organizationId} and purpose = 'leads' and status = 'completed') as mail_leads,
           (select max(finished_at) from mail_runs
              where organization_id = ${organizationId} and purpose = 'f24' and status = 'completed') as mail_f24,
           (select max(finished_at) from calendar_sync_runs
              where organization_id = ${organizationId} and status = 'completed') as calendar`);
  const at = (value: string | Date | null | undefined) => (value == null ? null : new Date(value));
  return { fatture_in_cloud: at(row?.fatture_in_cloud), mail_leads: at(row?.mail_leads), mail_f24: at(row?.mail_f24), calendar: at(row?.calendar) };
}
