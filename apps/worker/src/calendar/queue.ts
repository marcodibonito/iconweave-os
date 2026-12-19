import {
  CALENDAR_QUEUED_EXPIRY_SECONDS,
  CALENDAR_RUN_STALE_SECONDS,
  CALENDAR_SYNC_QUEUE,
  CALENDAR_SYNC_QUEUE_OPTIONS,
  calendarSyncJobSchema,
} from '@iconweave/contracts';
import { type CalendarSyncTrigger, type Database, enqueueCalendarSyncRun, schema, sql } from '@iconweave/database';
import { fromDrizzle, type Job, type PgBoss } from 'pg-boss';
import type { QueueLogger } from '../fic/queue.js';
import type { CalendarSync } from './sync.js';
import { guardedHandler } from '../safe-steps.js';

// Coda della sincronizzazione del calendario su pg-boss: il lavoro `{organizationId, runId}` (consegna almeno una volta:
// la sincronizzazione è ripetibile e ogni scrittura passa dal ledger) e la ripresa dopo il tetto di scritture. Quelle
// pianificate le accoda il giro di `scheduled-reads`, solo con il calendario configurato. Le aziende sincronizzate in
// automatico sono quelle che ne hanno già chiesta almeno una: la prima la chiede il proprietario.

/** Ritardo della ripresa dopo il tetto di scritture per esecuzione. */
export const CALENDAR_RESUME_DELAY_SECONDS = 120;

export async function createCalendarQueues(boss: PgBoss): Promise<void> {
  if (!(await boss.getQueue(CALENDAR_SYNC_QUEUE))) await boss.createQueue(CALENDAR_SYNC_QUEUE, { ...CALENDAR_SYNC_QUEUE_OPTIONS });
}

/** Accoda nella stessa transazione della riga del registro (con un ritardo facoltativo). */
export const sendCalendarInTransaction =
  (boss: PgBoss, startAfterSeconds?: number) =>
  async (tx: Parameters<Parameters<Database['transaction']>[0]>[0], job: { organizationId: string; runId: string }) => {
    await boss.send(CALENDAR_SYNC_QUEUE, job, {
      db: fromDrizzle(tx, sql),
      ...(startAfterSeconds ? { startAfter: startAfterSeconds } : {}),
    });
  };

/** Accoda una sincronizzazione automatica, se non ce n'è già una attiva. Vero se l'ha accodata. */
export async function enqueueCalendarSync(
  db: Database,
  boss: PgBoss,
  organizationId: string,
  trigger: Exclude<CalendarSyncTrigger, 'manual'>,
  now: Date,
  startAfterSeconds?: number,
): Promise<boolean> {
  const { alreadyActive } = await enqueueCalendarSyncRun(
    db,
    {
      organizationId,
      trigger,
      requestedBy: null,
      now,
      staleSeconds: CALENDAR_RUN_STALE_SECONDS,
      queuedExpirySeconds: CALENDAR_QUEUED_EXPIRY_SECONDS,
    },
    sendCalendarInTransaction(boss, startAfterSeconds),
  );
  return !alreadyActive;
}

/** Vero se l'azienda ha già chiesto almeno una sincronizzazione (quindi va tenuta allineata in automatico). */
export async function calendarSyncEnabled(db: Database, organizationId: string): Promise<boolean> {
  const rows = await db
    .select({ id: schema.calendarSyncRuns.id })
    .from(schema.calendarSyncRuns)
    .where(sql`${schema.calendarSyncRuns.organizationId} = ${organizationId}`)
    .limit(1);
  return rows.length > 0;
}

export async function startCalendarWorkers(options: {
  boss: PgBoss;
  db: Database;
  sync: CalendarSync;
  logger: QueueLogger;
  clock?: { now(): Date };
}): Promise<void> {
  const { boss, db, sync, logger } = options;
  const clock = options.clock ?? { now: () => new Date() };
  await createCalendarQueues(boss);
  await boss.work<unknown>(
    CALENDAR_SYNC_QUEUE,
    guardedHandler(logger, CALENDAR_SYNC_QUEUE, async (jobs: Job<unknown>[]) => {
      for (const job of jobs) {
        const parsed = calendarSyncJobSchema.safeParse(job.data);
        if (!parsed.success) {
          logger.warn(`Lavoro di sincronizzazione del calendario scartato: dati non validi (${job.id})`);
          continue;
        }
        const row = await sync.run(parsed.data);
        // Solo identificativo, stato e conteggi: mai titoli, identificativo del calendario o credenziali.
        logger.log(
          `Sincronizzazione del calendario ${parsed.data.runId}: ${row?.status ?? 'non trovata'}${row?.outcomeCode ? ` (${row.outcomeCode})` : ''}` +
            (row?.status === 'completed'
              ? `, ${row.eventsCreated} creati, ${row.eventsUpdated} aggiornati, ${row.eventsCancelled} annullati, ${row.writesDeferred} rimandati`
              : ''),
        );
        // Tetto di scritture raggiunto: la ripresa riparte da dove serve (la sincronizzazione confronta di nuovo tutto).
        if (row?.status === 'completed' && row.writesDeferred > 0) {
          await enqueueCalendarSync(db, boss, row.organizationId, 'resume', clock.now(), CALENDAR_RESUME_DELAY_SECONDS);
        }
      }
    }),
  );
}
