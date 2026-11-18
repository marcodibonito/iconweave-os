import {
  CALENDAR_QUEUED_EXPIRY_SECONDS,
  CALENDAR_RUN_STALE_SECONDS,
  CALENDAR_SYNC_QUEUE,
  CALENDAR_SYNC_QUEUE_OPTIONS,
  CALENDAR_SYNC_SCHEDULE_QUEUE,
  calendarSyncJobSchema,
} from '@iconweave/contracts';
import { type CalendarSyncTrigger, type Database, enqueueCalendarSyncRun, schema, sql } from '@iconweave/database';
import { fromDrizzle, type Job, type PgBoss } from 'pg-boss';
import { FIC_SCHEDULE_TZ } from '../fic/config.js';
import type { QueueLogger } from '../fic/queue.js';
import type { CalendarSync } from './sync.js';
import { guardedHandler } from '../safe-steps.js';

// Code della sincronizzazione del calendario su pg-boss: il lavoro `{organizationId, runId}` (consegna almeno una
// volta: la sincronizzazione è ripetibile e ogni scrittura passa dal ledger), la pianificazione giornaliera (solo con il
// calendario configurato) e la ripresa dopo il tetto di scritture. Le aziende sincronizzate in automatico sono quelle
// che ne hanno già chiesta almeno una: la prima la chiede il proprietario.

/** Ritardo della ripresa dopo il tetto di scritture per esecuzione. */
export const CALENDAR_RESUME_DELAY_SECONDS = 120;

export async function createCalendarQueues(boss: PgBoss): Promise<void> {
  for (const name of [CALENDAR_SYNC_QUEUE, CALENDAR_SYNC_SCHEDULE_QUEUE]) {
    if (!(await boss.getQueue(name))) await boss.createQueue(name, { ...CALENDAR_SYNC_QUEUE_OPTIONS });
  }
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

/** Accoda le sincronizzazioni pianificate: una per azienda che ne ha già fatta almeno una, se non ne ha di attive. */
export async function enqueueScheduledCalendar(db: Database, boss: PgBoss, now: Date): Promise<number> {
  const organizations = await db.selectDistinct({ id: schema.calendarSyncRuns.organizationId }).from(schema.calendarSyncRuns);
  let enqueued = 0;
  for (const { id } of organizations) if (await enqueueCalendarSync(db, boss, id, 'schedule', now)) enqueued++;
  return enqueued;
}

export async function startCalendarWorkers(options: {
  boss: PgBoss;
  db: Database;
  sync: CalendarSync;
  /** Vero con tutte le variabili GCAL_*: senza, nessuna pianificazione (le richieste a mano chiudono «non configurato»). */
  configured: boolean;
  schedule: string | null;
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
  if (options.configured && options.schedule) {
    await boss.schedule(CALENDAR_SYNC_SCHEDULE_QUEUE, options.schedule, null, { tz: FIC_SCHEDULE_TZ });
    await boss.work<unknown>(
      CALENDAR_SYNC_SCHEDULE_QUEUE,
      guardedHandler(logger, CALENDAR_SYNC_SCHEDULE_QUEUE, async () => {
        await sync.closeAbandoned(null);
        const count = await enqueueScheduledCalendar(db, boss, clock.now());
        logger.log(`Pianificazione giornaliera del calendario: ${count} sincronizzazioni accodate`);
      }),
    );
    logger.log(`Sincronizzazione del calendario pianificata: ${options.schedule} (${FIC_SCHEDULE_TZ})`);
  } else {
    await boss.unschedule(CALENDAR_SYNC_SCHEDULE_QUEUE);
    logger.log(
      options.configured
        ? 'Sincronizzazione del calendario pianificata spenta (CALENDAR_SYNC_SCHEDULE=off)'
        : 'Sincronizzazione del calendario non pianificata: calendario non configurato',
    );
  }
}
