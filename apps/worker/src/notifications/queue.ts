import { NOTIFICATION_TICK_QUEUE, NOTIFICATION_TICK_QUEUE_OPTIONS } from '@iconweave/contracts';
import type { PgBoss } from 'pg-boss';
import { FIC_SCHEDULE_TZ } from '../fic/config.js';
import type { QueueLogger } from '../fic/queue.js';
import type { Notifier } from './notifier.js';

// Coda del controllo periodico delle notifiche su pg-boss: pianificata ogni minuto, accodata anche dall'API dopo un
// avviso di prova. Solo con le notifiche configurate il worker la pianifica e la lavora; senza, la pianificazione si
// toglie e nessun giro parte (costo nullo, nessuna scrittura). Il lavoro non porta dati: il giro rilegge lo stato.
// Nessun consumatore di aggiornamenti di Telegram: il bot non ascolta (regole 3 e 11).

export async function createNotificationQueue(boss: PgBoss): Promise<void> {
  if (!(await boss.getQueue(NOTIFICATION_TICK_QUEUE))) {
    await boss.createQueue(NOTIFICATION_TICK_QUEUE, { ...NOTIFICATION_TICK_QUEUE_OPTIONS });
  }
}

export async function startNotificationWorkers(options: {
  boss: PgBoss;
  notifier: Notifier;
  /** Espressione cron del controllo; null = spento. */
  schedule: string | null;
  logger: QueueLogger;
  clock?: { now(): Date };
}): Promise<void> {
  const { boss, notifier, logger } = options;
  const clock = options.clock ?? { now: () => new Date() };
  await createNotificationQueue(boss);
  if (!notifier.configured || options.schedule === null) {
    await boss.unschedule(NOTIFICATION_TICK_QUEUE);
    return;
  }
  await boss.schedule(NOTIFICATION_TICK_QUEUE, options.schedule, null, { tz: FIC_SCHEDULE_TZ });
  await boss.work<unknown>(NOTIFICATION_TICK_QUEUE, async () => {
    try {
      await notifier.tick(clock.now());
    } catch (error) {
      // Solo il tipo dell'errore: il giro successivo riprende da dove si è fermato (tutto è ripetibile).
      logger.warn(`Notifiche: giro di controllo interrotto (${error instanceof Error ? error.name : 'errore'})`);
    }
  });
}
