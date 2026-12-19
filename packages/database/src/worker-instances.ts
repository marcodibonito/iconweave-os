import { randomUUID } from 'node:crypto';
import { WORKER_LOST_AFTER_MS } from '@iconweave/core';
import { sql } from 'drizzle-orm';
import { workerInstances } from './generated/schema.js';
import type { Database } from './index.js';

// Istanze del worker e chiusura del lavoro interrotto (migrazione 0063, puntata 65). Ogni avvio del worker registra
// un'istanza con un identificativo casuale e batte ogni 15 secondi; le esecuzioni prese in carico (rapporti, righe dei
// confronti, backup, importazioni, letture della posta, sincronizzazioni del calendario, pulizie della conservazione) portano l'istanza che le ha
// prese. All'arresto ordinato l'istanza si segna ferma e chiude le sue esecuzioni `failed WORKER_STOPPED` nella stessa
// transazione; un'istanza senza battito da oltre `WORKER_LOST_AFTER_MS` è persa e le sue esecuzioni si chiudono
// `WORKER_LOST`. Ogni chiusura è un compare-and-set su stato `running` e istanza: un'esecuzione finita nel frattempo, o
// ripresa da un'altra istanza, non si tocca. Nessuna nuova chiamata, nessun nuovo tentativo: una chiamata a un modello
// rimasta aperta resta in `model_calls` come `started` con la sua prenotazione; il registro delle azioni esterne non
// cambia (un esito incerto resta `UNKNOWN` e si riconcilia con la prova).

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Executor = Pick<Transaction, 'execute'>;

export type WorkerInterruptionCode = 'WORKER_STOPPED' | 'WORKER_LOST';
export type WorkerInstanceRow = typeof workerInstances.$inferSelect;

/** Esecuzioni chiuse, per tipo; i confronti toccati vanno ripresi (o chiusi) da chi chiama. */
export interface ClosedExecutions {
  agentReports: number;
  comparisonItems: number;
  backups: number;
  imports: number;
  mail: number;
  calendar: number;
  /** Pulizie della conservazione (puntata 66). */
  retention: number;
  /** Confronti con una riga appena chiusa: `continueComparisonsAfterInterruption` li chiude o accoda il seguito. */
  comparisons: Array<{ organizationId: string; comparisonId: string }>;
}

const MESSAGES: Record<WorkerInterruptionCode, { import: string; mail: string; calendar: string }> = {
  WORKER_STOPPED: {
    import: 'Importazione interrotta: il worker si è fermato durante il lavoro. Se era pianificata si riprova da sola, altrimenti chiedila di nuovo.',
    mail: 'Lettura interrotta: il worker si è fermato durante il lavoro. Se era pianificata si riprova da sola, altrimenti chiedila di nuovo.',
    calendar: 'Sincronizzazione interrotta: il worker si è fermato durante il lavoro. Se era pianificata si riprova da sola, altrimenti chiedila di nuovo.',
  },
  WORKER_LOST: {
    import: 'Importazione interrotta: il worker ha smesso di dare segni di vita (arresto imprevisto). Se era pianificata si riprova da sola, altrimenti chiedila di nuovo.',
    mail: 'Lettura interrotta: il worker ha smesso di dare segni di vita (arresto imprevisto). Se era pianificata si riprova da sola, altrimenti chiedila di nuovo.',
    calendar: 'Sincronizzazione interrotta: il worker ha smesso di dare segni di vita (arresto imprevisto). Se era pianificata si riprova da sola, altrimenti chiedila di nuovo.',
  },
};

/** Registra un'istanza nuova (all'avvio del worker). */
export async function registerWorkerInstance(
  db: Database,
  input: { now: Date; codeVersion: string | null; hostHash: string | null },
): Promise<WorkerInstanceRow> {
  const at = input.now.toISOString();
  const [row] = await db
    .insert(workerInstances)
    .values({ id: randomUUID(), startedAt: at, lastSeenAt: at, codeVersion: input.codeVersion, hostHash: input.hostHash })
    .returning();
  if (!row) throw new Error('Istanza del worker non registrata');
  return row;
}

/** Battito: aggiorna l'ultimo segno di vita (mai indietro). False se l'istanza è ferma o non esiste. */
export async function touchWorkerInstance(db: Executor, input: { id: string; now: Date }): Promise<boolean> {
  const rows = await db.execute<{ id: string }>(sql`
    update worker_instances set last_seen_at = greatest(last_seen_at, ${input.now.toISOString()}::timestamptz)
    where id = ${input.id} and stopped_at is null
    returning id`);
  return rows.length === 1;
}

/**
 * Chiude le esecuzioni `running` delle istanze scelte da `instances` (frammento SQL con gli identificativi), con il
 * codice indicato. Compare-and-set su stato e istanza, dentro la transazione di chi chiama.
 */
async function closeExecutions(tx: Executor, instances: ReturnType<typeof sql>, code: WorkerInterruptionCode, now: Date): Promise<ClosedExecutions> {
  const at = now.toISOString();
  const messages = MESSAGES[code];
  const reports = await tx.execute<{ id: string }>(sql`
    update agent_reports set status = 'failed', outcome_code = ${code}, finished_at = ${at}::timestamptz, lease_until = null
    where status = 'running' and worker_instance_id in (${instances})
    returning id`);
  const items = await tx.execute<{ organization_id: string; comparison_id: string }>(sql`
    update model_comparison_items set status = 'failed', outcome_code = ${code}, finished_at = ${at}::timestamptz, lease_until = null
    where status = 'running' and worker_instance_id in (${instances})
    returning organization_id, comparison_id`);
  const backups = await tx.execute<{ id: string }>(sql`
    update backup_runs set status = 'failed', error_code = ${code}, finished_at = ${at}::timestamptz, lease_until = null
    where status = 'running' and worker_instance_id in (${instances})
    returning id`);
  const imports = await tx.execute<{ id: string }>(sql`
    update import_runs set status = 'failed', outcome_code = ${code}, message = ${messages.import}, finished_at = ${at}::timestamptz
    where status = 'running' and worker_instance_id in (${instances})
    returning id`);
  const mail = await tx.execute<{ id: string }>(sql`
    update mail_runs set status = 'failed', outcome_code = ${code}, message = ${messages.mail}, finished_at = ${at}::timestamptz
    where status = 'running' and worker_instance_id in (${instances})
    returning id`);
  const calendar = await tx.execute<{ id: string }>(sql`
    update calendar_sync_runs set status = 'failed', outcome_code = ${code}, message = ${messages.calendar}, finished_at = ${at}::timestamptz
    where status = 'running' and worker_instance_id in (${instances})
    returning id`);
  const retention = await tx.execute<{ id: string }>(sql`
    update retention_runs set status = 'failed', error_code = ${code}, finished_at = ${at}::timestamptz, lease_until = null
    where status = 'running' and worker_instance_id in (${instances})
    returning id`);
  return {
    agentReports: reports.length,
    comparisonItems: items.length,
    backups: backups.length,
    imports: imports.length,
    mail: mail.length,
    calendar: calendar.length,
    retention: retention.length,
    comparisons: items.map((row) => ({ organizationId: row.organization_id, comparisonId: row.comparison_id })),
  };
}

/**
 * Arresto ordinato (`SIGTERM`, `SIGINT`), prima di fermare la coda: in una transazione l'istanza si segna ferma e le
 * sue esecuzioni in corso si chiudono `failed WORKER_STOPPED`. Ripetibile: una seconda chiamata non trova nulla.
 */
export async function stopWorkerInstance(db: Database, input: { id: string; now: Date }): Promise<ClosedExecutions> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`
      update worker_instances set stopped_at = greatest(last_seen_at, ${input.now.toISOString()}::timestamptz)
      where id = ${input.id} and stopped_at is null`);
    return closeExecutions(tx, sql`${input.id}::uuid`, 'WORKER_STOPPED', input.now);
  });
}

/**
 * Giro di controllo (all'avvio e periodico): le esecuzioni in corso delle istanze perse (nessun arresto ordinato,
 * battito più vecchio di `lostAfterMs`) si chiudono `failed WORKER_LOST`. L'istanza persa resta com'è (senza arresto:
 * la storia dice che non si è fermata in ordine). `exceptId` esclude l'istanza di chi chiama.
 */
export async function closeLostWorkerExecutions(
  db: Database,
  input: { now: Date; lostAfterMs?: number; exceptId?: string | null },
): Promise<ClosedExecutions> {
  const limit = new Date(input.now.getTime() - (input.lostAfterMs ?? WORKER_LOST_AFTER_MS)).toISOString();
  return db.transaction(async (tx) => {
    const instances = sql`select w.id from worker_instances w
      where w.stopped_at is null and w.last_seen_at < ${limit}::timestamptz
        ${input.exceptId ? sql`and w.id <> ${input.exceptId}::uuid` : sql``}`;
    return closeExecutions(tx, instances, 'WORKER_LOST', input.now);
  });
}

/** Totale delle esecuzioni chiuse (per il registro del worker). */
export function closedExecutionsCount(closed: ClosedExecutions): number {
  return closed.agentReports + closed.comparisonItems + closed.backups + closed.imports + closed.mail + closed.calendar + closed.retention;
}
