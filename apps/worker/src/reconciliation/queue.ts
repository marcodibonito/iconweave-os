import { LEDGER_VERIFICATION_QUEUE, LEDGER_VERIFICATION_QUEUE_OPTIONS, ledgerVerificationJobSchema } from '@iconweave/contracts';
import type { Job, PgBoss } from 'pg-boss';
import type { QueueLogger } from '../fic/queue.js';
import { guardedHandler } from '../safe-steps.js';
import { describeVerification, type LedgerVerifier } from './verifier.js';

// Coda della verifica presso il fornitore delle azioni incerte, su pg-boss: accodata dall'API nella stessa transazione
// della richiesta del proprietario (audit), al più un lavoro in coda o in corso per riga (politica `exclusive`).

export async function createVerificationQueue(boss: PgBoss): Promise<void> {
  if (!(await boss.getQueue(LEDGER_VERIFICATION_QUEUE))) {
    await boss.createQueue(LEDGER_VERIFICATION_QUEUE, { ...LEDGER_VERIFICATION_QUEUE_OPTIONS });
  }
}

export async function startVerificationWorkers(options: { boss: PgBoss; verifier: LedgerVerifier; logger: QueueLogger }): Promise<void> {
  const { boss, verifier, logger } = options;
  await createVerificationQueue(boss);
  await boss.work<unknown>(
    LEDGER_VERIFICATION_QUEUE,
    guardedHandler(logger, LEDGER_VERIFICATION_QUEUE, async (jobs: Job<unknown>[]) => {
      for (const job of jobs) {
        const parsed = ledgerVerificationJobSchema.safeParse(job.data);
        if (!parsed.success) {
          logger.warn(`Lavoro di verifica scartato: dati non validi (${job.id})`);
          continue;
        }
        // Un errore (database, audit) fa ripetere il lavoro a pg-boss: la ripetizione è sicura (è una verifica).
        describeVerification(parsed.data, await verifier.run(parsed.data), logger);
      }
    }),
  );
}
