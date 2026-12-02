import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { LOAD_TEST_DB_SAMPLE_MS, roundMs, summarizeLatencies } from '@iconweave/core';
import type { LoadScenarioReport } from '@iconweave/contracts';
import { type Database, sql } from '@iconweave/database';

// Strumenti di misura della prova: tempi, esecuzione con concorrenza limitata, campionamento del database e del
// processo. Nessun dato dell'azienda: solo conteggi e durate.

export const elapsed = (start: number) => roundMs(performance.now() - start);

/** Esegue `work` su ogni elemento, al più `concurrency` insieme; gli errori risalgono (dopo che gli altri finiscono). */
export async function runPool<T>(items: readonly T[], concurrency: number, work: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const errors: unknown[] = [];
  const lane = async () => {
    while (next < items.length) {
      const index = next++;
      try {
        await work(items[index] as T, index);
      } catch (error) {
        errors.push(error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, lane));
  if (errors.length > 0) throw errors[0];
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Riepilogo dei tempi nel formato del rapporto, arrotondato al decimo di millisecondo. */
export function latency(key: string, label: string, values: readonly number[]): LoadScenarioReport['latencies'][number] {
  const summary = summarizeLatencies(values);
  const r = (v: number | null) => (v === null ? null : roundMs(v));
  return { key, label, count: summary.count, p50: r(summary.p50), p95: r(summary.p95), p99: r(summary.p99), max: r(summary.max) };
}

export function measure(key: string, label: string, unit: string, value: number | null): LoadScenarioReport['measures'][number] {
  return { key, label, unit, value };
}

export interface DatabaseSample {
  connections: number;
  lockWaits: number;
  locksNotGranted: number;
  deadlocks: number;
}

/** Una lettura delle statistiche del database usa e getta (connessioni, attese sui lock, deadlock dall'avvio). */
export async function sampleDatabase(db: Database): Promise<DatabaseSample> {
  const rows = await db.execute<{ connections: number; lock_waits: number; locks_not_granted: number; deadlocks: string | number }>(sql`
    select
      (select count(*) from pg_stat_activity where datname = current_database())::int as connections,
      (select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock')::int as lock_waits,
      (select count(*) from pg_locks l join pg_stat_activity a on a.pid = l.pid
        where not l.granted and a.datname = current_database())::int as locks_not_granted,
      coalesce((select deadlocks from pg_stat_database where datname = current_database()), 0)::bigint as deadlocks
  `);
  const row = rows[0];
  return {
    connections: Number(row?.connections ?? 0),
    lockWaits: Number(row?.lock_waits ?? 0),
    locksNotGranted: Number(row?.locks_not_granted ?? 0),
    deadlocks: Number(row?.deadlocks ?? 0),
  };
}

export interface SamplerResult {
  samples: number;
  failedSamples: number;
  connectionsPeak: number | null;
  lockWaitsPeak: number | null;
  locksNotGrantedPeak: number | null;
  deadlocksAtStart: number | null;
  deadlocksAtEnd: number | null;
  rssMbPeak: number;
  heapUsedMbPeak: number;
  cpuUserMs: number;
  cpuSystemMs: number;
  loadAverage: [number, number, number];
  durationMs: number;
}

const mb = (bytes: number) => Math.round((bytes / (1024 * 1024)) * 10) / 10;

/**
 * Campionamento durante tutta la prova: database ogni 250 ms (una connessione sua), memoria del processo allo stesso
 * passo, CPU del processo e carico della macchina alla fine. Un campione non riuscito si conta, non ferma nulla.
 */
export class Sampler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private samples = 0;
  private failed = 0;
  private connectionsPeak: number | null = null;
  private lockWaitsPeak: number | null = null;
  private locksNotGrantedPeak: number | null = null;
  private deadlocksAtStart: number | null = null;
  private deadlocksAtEnd: number | null = null;
  private rssPeak = 0;
  private heapPeak = 0;
  private cpuStart = process.cpuUsage();
  private startedAt = performance.now();

  constructor(private readonly db: Database) {}

  private sampleProcess(): void {
    const memory = process.memoryUsage();
    this.rssPeak = Math.max(this.rssPeak, memory.rss);
    this.heapPeak = Math.max(this.heapPeak, memory.heapUsed);
  }

  private async tick(): Promise<void> {
    this.sampleProcess();
    if (this.busy) return;
    this.busy = true;
    try {
      const sample = await sampleDatabase(this.db);
      this.samples++;
      this.connectionsPeak = Math.max(this.connectionsPeak ?? 0, sample.connections);
      this.lockWaitsPeak = Math.max(this.lockWaitsPeak ?? 0, sample.lockWaits);
      this.locksNotGrantedPeak = Math.max(this.locksNotGrantedPeak ?? 0, sample.locksNotGranted);
      if (this.deadlocksAtStart === null) this.deadlocksAtStart = sample.deadlocks;
      this.deadlocksAtEnd = sample.deadlocks;
    } catch {
      this.failed++;
    } finally {
      this.busy = false;
    }
  }

  async start(): Promise<void> {
    this.cpuStart = process.cpuUsage();
    this.startedAt = performance.now();
    await this.tick();
    this.timer = setInterval(() => void this.tick(), LOAD_TEST_DB_SAMPLE_MS);
    this.timer.unref?.();
  }

  async stop(): Promise<SamplerResult> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    while (this.busy) await sleep(10);
    // Le statistiche dei deadlock arrivano alla fine delle transazioni: un'ultima lettura dopo una breve attesa.
    await sleep(LOAD_TEST_DB_SAMPLE_MS);
    await this.tick();
    const cpu = process.cpuUsage(this.cpuStart);
    const load = os.loadavg();
    return {
      samples: this.samples,
      failedSamples: this.failed,
      connectionsPeak: this.connectionsPeak,
      lockWaitsPeak: this.lockWaitsPeak,
      locksNotGrantedPeak: this.locksNotGrantedPeak,
      deadlocksAtStart: this.deadlocksAtStart,
      deadlocksAtEnd: this.deadlocksAtEnd,
      rssMbPeak: mb(this.rssPeak),
      heapUsedMbPeak: mb(this.heapPeak),
      cpuUserMs: Math.round(cpu.user / 1000),
      cpuSystemMs: Math.round(cpu.system / 1000),
      loadAverage: [load[0] ?? 0, load[1] ?? 0, load[2] ?? 0].map((v) => Math.round(v * 100) / 100) as [number, number, number],
      durationMs: elapsed(this.startedAt),
    };
  }
}
