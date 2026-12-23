import { routeTiming } from '@iconweave/core';
import {
  and,
  claimBackupRun,
  completeBackup,
  eq,
  insertBackupRun,
  insertModelBudgetVersion,
  loadAgentReport,
  requestAgentReport,
  schema,
  sql,
} from '@iconweave/database';
import { FattureInCloudProvider, ModelGateway, ToolGateway } from '@iconweave/integrations';
import { FakeFattureInCloud, FakeLLMProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AgentReportRunner } from './agent-reports/runner.js';
import { FicImporter } from './fic/importer.js';
import { FAKE_COMPANY, FAKE_TOKEN, type FicBench, grantFicReads, queueRun, startFicBench } from './testing/fic-bench.js';
import { hostHash, WorkerInstanceMonitor } from './worker-instance.js';

// Ripresa dopo un crash (puntata 65, prove T05 e T12) su PostgreSQL reale, con worker di prova dentro Vitest (nessun
// worker vero, nessuna rete): un'istanza registrata, un rapporto con il modello finto che tiene aperta la chiamata, un
// backup preso in carico e un'importazione con Fatture in Cloud finto che non risponde. All'arresto ordinato tutto si
// chiude subito `WORKER_STOPPED`, nessuna nuova chiamata, la prenotazione della spesa resta; un'istanza senza battito
// si chiude `WORKER_LOST` dal giro di un'altra; un esito tardivo si scarta.

let bench: FicBench;
const logs: string[] = [];
const logger = { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) };
const llm = new FakeLLMProvider('anthropic_api');
let modelGateway: ModelGateway;

const until = async (check: () => boolean | Promise<boolean>, what: string) => {
  for (let i = 0; i < 300; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Attesa non soddisfatta: ${what}`);
};

beforeAll(async () => {
  bench = await startFicBench();
  for (const [org, user] of [[bench.orgA, bench.userA]] as const) {
    await insertModelBudgetVersion(bench.db, {
      organizationId: org,
      userId: user,
      version: 1,
      monthlyLimitEur: '100000.00',
      dailyLimitEur: '10000.00',
      perCallLimitEur: '1000.00',
      usdEurRate: '0.92',
      alertThresholds: [50, 80],
      reason: 'Tetto largo per le prove',
      now: new Date('2026-11-01T00:00:00.000Z'),
    });
    const [entry] = await bench.db
      .insert(schema.modelCatalogEntries)
      .values({
        organizationId: org,
        key: 'voce-cto',
        label: 'Modello di prova',
        route: 'anthropic_api',
        modelId: 'claude-opus-5-5',
        routeConfig: {},
        retention: 'standard',
        dpa: true,
        inputPricePerMtok: '3',
        outputPricePerMtok: '15',
        priceCurrency: 'USD',
        pricesAsOf: '2026-11-17',
        capabilities: { structured_output: true, max_context_tokens: 1_000_000 },
        version: 1,
        createdBy: user,
      })
      .returning({ id: schema.modelCatalogEntries.id });
    const [cto] = await bench.db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(and(eq(schema.agents.organizationId, org), eq(schema.agents.key, 'cto')));
    await bench.db.insert(schema.modelAssignments).values({
      organizationId: org,
      agentId: cto?.id as string,
      version: 1,
      primaryEntryId: entry?.id as string,
      effort: 'medium',
      createdBy: user,
    });
  }
  await grantFicReads(bench, bench.orgA, bench.userA);
  modelGateway = new ModelGateway({ db: bench.db, providers: [llm], clock: bench.clock });
});

afterAll(async () => {
  llm.release();
  await bench?.close();
});

const monitor = () => new WorkerInstanceMonitor({ db: bench.db, logger, clock: bench.clock, codeVersion: '0063_ripresa' });

describe('arresto ordinato a metà del lavoro (T05, T12)', () => {
  it('rapporto, backup e importazione chiusi subito WORKER_STOPPED; nessuna nuova chiamata; la prenotazione resta', async () => {
    const worker = monitor();
    const instanceId = await worker.register();
    expect(instanceId).toBeTruthy();
    const [row] = await bench.db.select().from(schema.workerInstances).where(eq(schema.workerInstances.id, instanceId as string));
    expect(row).toMatchObject({ codeVersion: '0063_ripresa', hostHash: hostHash(), stoppedAt: null });

    // 1. Rapporto: il modello finto tiene aperta la chiamata.
    const runner = new AgentReportRunner({ db: bench.db, gateway: modelGateway, logger, clock: bench.clock, workerInstanceId: instanceId });
    const report = await requestAgentReport(bench.db, async () => undefined, {
      organizationId: bench.orgA,
      userId: bench.userA,
      taskKey: 'cto.system_report',
      now: bench.clock.now(),
    });
    llm.program({ kind: 'hang', then: { kind: 'complete', text: JSON.stringify({ summary: 'Tardi.', status: 'ok', findings: [], suggestions: [] }) } });
    const callsBefore = llm.requests.length;
    const running = runner.run({ organizationId: bench.orgA, reportId: report.id });
    await until(() => llm.requests.length === callsBefore + 1, 'chiamata al modello partita');
    const claimed = await loadAgentReport(bench.db, bench.orgA, report.id);
    expect(claimed).toMatchObject({ status: 'running', workerInstanceId: instanceId });
    // lease dalla strada (rete): 360 s dall'inizio; timeout della richiesta 120 s
    expect(Date.parse(claimed?.leaseUntil as string) - Date.parse(claimed?.startedAt as string)).toBe(routeTiming('anthropic_api').leaseSeconds * 1000);
    expect(llm.requests.at(-1)?.timeoutMs).toBe(routeTiming('anthropic_api').timeoutSeconds * 1000);

    // 2. Backup preso in carico dalla stessa istanza.
    const inserted = await insertBackupRun(bench.db, { organizationId: bench.orgA, kind: 'backup', origin: 'manual', requestedBy: bench.userA, now: bench.clock.now() });
    if ('conflict' in inserted) throw new Error('conflitto inatteso');
    await claimBackupRun(bench.db, { organizationId: bench.orgA, runId: inserted.row.id, now: bench.clock.now(), workerInstanceId: instanceId });

    // 3. Importazione: Fatture in Cloud finto non risponde (timeout lungo: l'arresto arriva prima).
    const service = new FakeFattureInCloud({ token: FAKE_TOKEN, companyId: FAKE_COMPANY });
    service.script({ kind: 'hang' });
    const provider = new FattureInCloudProvider({ credentials: { accessToken: FAKE_TOKEN, companyId: FAKE_COMPANY }, fetch: service.fetch, timeoutMs: 1500 });
    const toolGateway = new ToolGateway({ db: bench.db, providers: [provider], executorId: 'worker-prova', clock: bench.clock, timeoutMs: 3000 });
    const importer = new FicImporter({
      db: bench.db,
      gateway: toolGateway,
      importFrom: '2025-01-01',
      executorId: 'worker-prova',
      workerInstanceId: instanceId,
      clock: bench.clock,
      sleep: async () => undefined,
      logger,
    });
    const runId = await queueRun(bench, bench.orgA, bench.userA);
    const importing = importer.run({ organizationId: bench.orgA, runId });
    await until(() => service.requests.length > 0, 'richiesta a Fatture in Cloud partita');

    // Arresto ordinato.
    const closed = await worker.stop();
    expect(closed).toMatchObject({ agentReports: 1, backups: 1, imports: 1 });
    expect(await loadAgentReport(bench.db, bench.orgA, report.id)).toMatchObject({ status: 'failed', outcomeCode: 'WORKER_STOPPED', leaseUntil: null });
    const [call] = await bench.db
      .select()
      .from(schema.modelCalls)
      .where(and(eq(schema.modelCalls.organizationId, bench.orgA), eq(schema.modelCalls.taskKey, 'cto.system_report')))
      .orderBy(sql`${schema.modelCalls.startedAt} desc`)
      .limit(1);
    // dalla 0084 (puntata 106) la chiamata si chiude come interrotta nella stessa transazione, con tutta la
    // prenotazione addebitata: non si finge che sia gratis, e non resta aperta per sempre
    expect(call).toMatchObject({ status: 'failed', errorCode: 'INTERRUPTED', inputTokens: null });
    expect(Number(call?.reservedEur)).toBeGreaterThan(0);
    expect(call?.costEur).toBe(call?.reservedEur);
    const [backup] = await bench.db.select().from(schema.backupRuns).where(eq(schema.backupRuns.id, inserted.row.id));
    expect(backup).toMatchObject({ status: 'failed', errorCode: 'WORKER_STOPPED' });
    const [run] = await bench.db.select().from(schema.importRuns).where(eq(schema.importRuns.id, runId));
    expect(run).toMatchObject({ status: 'failed', outcomeCode: 'WORKER_STOPPED' });

    // La chiamata in volo torna dopo: il suo esito non riscrive la riga chiusa (puntata 106); il rapporto resta interrotto.
    llm.release();
    await running;
    expect(llm.requests.length).toBe(callsBefore + 1);
    expect(await loadAgentReport(bench.db, bench.orgA, report.id)).toMatchObject({ status: 'failed', outcomeCode: 'WORKER_STOPPED' });
    const [after] = await bench.db.select().from(schema.modelCalls).where(eq(schema.modelCalls.id, call?.id as string));
    expect(after).toMatchObject({ status: 'failed', errorCode: 'INTERRUPTED', costEur: call?.costEur });
    // backup: la copia arrivata dopo non si registra
    expect(
      await completeBackup(bench.db, {
        organizationId: bench.orgA,
        runId: inserted.row.id,
        now: bench.clock.now(),
        fileName: 'iconweave-20261130-020000-00000001.iwbk',
        sizeBytes: 10,
        fileSha256: 'a'.repeat(64),
        keyFingerprint: '0123456789abcdef',
        migrationsCount: 64,
        tablesCount: 89,
      }),
    ).toBe(false);
    // importazione: il timeout arriva dopo, l'esito resta quello dell'arresto
    await importing;
    const [runAfter] = await bench.db.select().from(schema.importRuns).where(eq(schema.importRuns.id, runId));
    expect(runAfter).toMatchObject({ status: 'failed', outcomeCode: 'WORKER_STOPPED' });
    expect(service.requests.length).toBe(1);
    // l'istanza è ferma e non batte più; un secondo arresto non fa nulla
    expect(await worker.beat()).toBe(false);
    expect(await worker.stop()).toBeNull();
  });
});

describe('istanza persa (crash)', () => {
  it('senza battito da oltre 60 s ⇒ WORKER_LOST dal giro di un\'altra istanza; due giri in corsa ⇒ un solo esito', async () => {
    const crashed = monitor();
    const crashedId = await crashed.register();
    const report = await requestAgentReport(bench.db, async () => undefined, {
      organizationId: bench.orgA,
      userId: bench.userA,
      taskKey: 'cto.system_report',
      now: bench.clock.now(),
    });
    await bench.db.execute(sql`update agent_reports set status = 'running', started_at = ${bench.clock.now().toISOString()}::timestamptz,
      lease_until = ${new Date(bench.clock.now().getTime() + 360_000).toISOString()}::timestamptz,
      input = '{"schemaVersion":1}'::jsonb, input_hash = ${'a'.repeat(64)}, worker_instance_id = ${crashedId}
      where id = ${report.id}`);
    // nessun battito: il processo «è morto». Un'altra istanza, viva, fa il giro dopo 61 secondi.
    bench.clock.advance(61_000);
    const survivor = monitor();
    await survivor.register();
    const [first, second] = await Promise.all([survivor.sweep(), monitor().sweep()]);
    expect((first?.agentReports ?? 0) + (second?.agentReports ?? 0)).toBe(1);
    expect(await loadAgentReport(bench.db, bench.orgA, report.id)).toMatchObject({ status: 'failed', outcomeCode: 'WORKER_LOST' });
    expect(logs.some((line) => line.includes('WORKER_LOST'))).toBe(true);
    // i log non portano dati: solo conteggi e codici
    expect(logs.join('\n')).not.toContain(FAKE_TOKEN);
    await survivor.stop();
  });
});

describe('sonno lungo della propria istanza (puntata 109)', () => {
  it('al risveglio il proprio battito è vecchio, ma l\'istanza non dichiara perse le sue esecuzioni; un worker riavviato sì', async () => {
    const sleeper = monitor();
    const mine = await sleeper.register();
    const runId = await queueRun(bench, bench.orgA, bench.userA);
    const at = bench.clock.now().toISOString();
    await bench.db.execute(sql`update import_runs set status = 'running', started_at = ${at}::timestamptz, heartbeat_at = ${at}::timestamptz,
      window_from = '2025-01-01', executor = 'worker-prova', worker_instance_id = ${mine} where id = ${runId}`);
    // il computer dorme 20 minuti: nessun battito; al risveglio il giro di controllo scatta prima del battito
    bench.clock.advance(20 * 60_000);
    const own = await sleeper.sweep();
    expect(own?.imports).toBe(0);
    const [row] = await bench.db.execute<{ status: string }>(sql`select status from import_runs where id = ${runId}`);
    expect(row?.status).toBe('running');
    expect(await sleeper.beat()).toBe(true);
    // senza il battito (per esempio il processo è stato davvero ucciso nel sonno), un worker nuovo la chiude WORKER_LOST
    bench.clock.advance(61_000);
    const restarted = monitor();
    await restarted.register();
    expect((await restarted.sweep())?.imports).toBe(1);
    const [closed] = await bench.db.execute<{ outcome_code: string }>(sql`select outcome_code from import_runs where id = ${runId}`);
    expect(closed?.outcome_code).toBe('WORKER_LOST');
    await sleeper.stop();
    await restarted.stop();
  });
});
