import {
  MAIL_PURPOSES,
  SCHEDULED_READ_SERVICES,
  SCHEDULED_READS_CRON,
  SCHEDULED_READS_QUEUE,
  SCHEDULED_READS_QUEUE_OPTIONS,
  type ScheduledReadService,
} from '@iconweave/contracts';
import { type Database, type DueReadOutcome, enqueueDueRead, safeErrorLabel, type ScheduledRead, scheduledReadOrganizations } from '@iconweave/database';
import type { PgBoss } from 'pg-boss';
import { sendCalendarInTransaction } from '../calendar/queue.js';
import { FIC_SCHEDULE_TZ } from '../fic/config.js';
import { type QueueLogger, sendInTransaction } from '../fic/queue.js';
import { sendMailInTransaction } from '../mail/queue.js';
import { guardedHandler } from '../safe-steps.js';
import type { PresenceGate } from '../system-presence.js';
import { lastPlannedTurn } from './cron.js';

// Letture pianificate di Fatture in Cloud, posta e calendario (puntata 101). Prima ognuna partiva da una pianificazione
// pg-boss all'ora esatta: col computer addormentato in quel minuto il turno era perso. Ora un giro ogni minuto guarda
// l'ultima ora prevista e accoda la lettura se è ancora dovuta, quindi parte al risveglio. Un turno perso fa una lettura,
// non una per giorno: le letture sono incrementali. La regola è `readTurnState` di core.

/** Pianificazioni pg-boss di prima. Vanno tolte: un database che le ha già accoderebbe lavori che nessuno prende più. */
export const RETIRED_SCHEDULE_QUEUES = ['fatture-in-cloud-import-daily', 'mail-import-daily', 'calendar-sync-daily'] as const;

/** Orario di ogni servizio; null = spento (`off`) o, per il calendario, non configurato. */
export type ReadSchedules = Readonly<Record<ScheduledReadService, string | null>>;

const SERVICE_LABEL: Readonly<Record<ScheduledReadService, string>> = {
  fatture_in_cloud: 'importazione da Fatture in Cloud',
  mail: 'lettura della posta',
  calendar: 'sincronizzazione del calendario',
};

/** Letture di un servizio. La posta ne ha due: una riuscita non chiude il turno dell'altra. */
const readsOf = (service: ScheduledReadService): ScheduledRead[] =>
  service === 'mail' ? MAIL_PURPOSES.map((purpose) => ({ service, purpose })) : [{ service }];

export interface ScheduledReadResult {
  organizationId: string;
  read: ScheduledRead;
  outcome: DueReadOutcome;
}

type Send = Parameters<typeof enqueueDueRead>[2];

export class ScheduledReads {
  constructor(
    private readonly options: {
      db: Database;
      schedules: ReadSchedules;
      send: Readonly<Record<ScheduledReadService, Send>>;
      logger: QueueLogger;
      /**
       * Presenza del computer (puntata 107): un turno parte solo col computer sveglio da almeno
       * `SYSTEM_AWAKE_MIN_MINUTES`, mai in un risveglio di pochi secondi. Nessuna riga nuova: il giro dopo riprova.
       */
      presence?: PresenceGate;
      /**
       * Prima di guardare il turno di un servizio (puntata 109): chiude `SYSTEM_SLEPT` le esecuzioni della propria istanza
       * rimaste ferme per un sonno del computer (`closeSleptRuns` degli importatori). Senza, un'esecuzione così resterebbe
       * «in corso» e conterebbe come un tentativo finché un'altra presa in carico non la chiude.
       */
      closeSleptRuns?: Partial<Readonly<Record<ScheduledReadService, () => Promise<number>>>>;
    },
  ) {}

  /** Un giro. L'ordine conta: il calendario viene dopo le fatture, così vede l'importazione appena accodata e l'aspetta. */
  async tick(now: Date): Promise<ScheduledReadResult[]> {
    const results: ScheduledReadResult[] = [];
    if (this.options.presence && !this.options.presence.awakeEnough()) return results;
    for (const service of SCHEDULED_READ_SERVICES) {
      const schedule = this.options.schedules[service];
      if (schedule === null) continue;
      try {
        const slept = (await this.options.closeSleptRuns?.[service]?.()) ?? 0;
        if (slept > 0) this.options.logger.log(`Letture pianificate: ${SERVICE_LABEL[service]}, ${slept} esecuzioni interrotte dal sonno del computer (SYSTEM_SLEPT)`);
        const turnStartsAt = lastPlannedTurn(schedule, now);
        for (const organizationId of await scheduledReadOrganizations(this.options.db, service)) {
          for (const read of readsOf(service)) await this.read(results, { organizationId, read, turnStartsAt, now });
        }
      } catch (error) {
        this.warn(service, error);
      }
    }
    return results;
  }

  private async read(
    results: ScheduledReadResult[],
    input: { organizationId: string; read: ScheduledRead; turnStartsAt: Date; now: Date },
  ): Promise<void> {
    const { read, organizationId } = input;
    try {
      const outcome = await enqueueDueRead(this.options.db, input, this.options.send[read.service]);
      results.push({ organizationId, read, outcome });
      if (outcome === 'enqueued') {
        this.options.logger.log(
          `Letture pianificate: ${SERVICE_LABEL[read.service]}${read.service === 'mail' ? ` (${read.purpose})` : ''} accodata, turno del ${input.turnStartsAt.toISOString()}`,
        );
      }
    } catch (error) {
      // un'azienda o uno scopo non ferma gli altri; il giro successivo riprova
      this.warn(read.service, error);
    }
  }

  private warn(service: ScheduledReadService, error: unknown): void {
    this.options.logger.warn(`Letture pianificate: ${SERVICE_LABEL[service]} non accodata (${safeErrorLabel(error)})`);
  }
}

/** Accoda sulle code dei lavori di sempre, nella stessa transazione della riga del registro. */
export const scheduledReadSenders = (boss: PgBoss): Readonly<Record<ScheduledReadService, Send>> => ({
  fatture_in_cloud: sendInTransaction(boss),
  mail: sendMailInTransaction(boss),
  calendar: sendCalendarInTransaction(boss),
});

/** Toglie le pianificazioni di prima e le loro code, con i lavori rimasti in attesa. Ripetibile. */
export async function retireOldSchedules(boss: PgBoss): Promise<void> {
  for (const name of RETIRED_SCHEDULE_QUEUES) {
    await boss.unschedule(name);
    if (await boss.getQueue(name)) await boss.deleteQueue(name);
  }
}

export async function startScheduledReads(options: {
  boss: PgBoss;
  reads: ScheduledReads;
  schedules: ReadSchedules;
  logger: QueueLogger;
  clock?: { now(): Date };
}): Promise<void> {
  const { boss, reads, schedules, logger } = options;
  const clock = options.clock ?? { now: () => new Date() };
  if (!(await boss.getQueue(SCHEDULED_READS_QUEUE))) await boss.createQueue(SCHEDULED_READS_QUEUE, { ...SCHEDULED_READS_QUEUE_OPTIONS });
  for (const service of SCHEDULED_READ_SERVICES) {
    logger.log(`Letture pianificate: ${SERVICE_LABEL[service]} ${schedules[service] ? `${schedules[service]} (${FIC_SCHEDULE_TZ})` : 'spenta'}`);
  }
  if (SCHEDULED_READ_SERVICES.every((service) => schedules[service] === null)) {
    await boss.unschedule(SCHEDULED_READS_QUEUE);
    return;
  }
  await boss.schedule(SCHEDULED_READS_QUEUE, SCHEDULED_READS_CRON, null, { tz: FIC_SCHEDULE_TZ });
  await boss.work<unknown>(
    SCHEDULED_READS_QUEUE,
    guardedHandler(logger, SCHEDULED_READS_QUEUE, async () => {
      await reads.tick(clock.now());
    }),
  );
}
