import {
  AGENT_REPORT_LEASE_SECONDS,
  AGENT_REPORT_QUEUE,
  type SystemReportOutput,
  systemReportOutputSchema,
} from '@iconweave/contracts';
import { canonicalJson, payloadHash } from '@iconweave/core';
import {
  and,
  claimAgentReport,
  createDatabase,
  type Database,
  eq,
  insertModelBudgetVersion,
  loadAgentReport,
  readSystemReportFacts,
  registerWorkerInstance,
  requestAgentReport,
  schema,
  seedOwner,
  sql,
  stopWorkerInstance,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { ModelGateway, setEmergencyStop } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { fromDrizzle, PgBoss } from 'pg-boss';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startAgentReportWorkers } from './queue.js';
import { AgentReportRunner } from './runner.js';
import { SYSTEM_REPORT_INSTRUCTIONS, SYSTEM_REPORT_MAX_TOKENS } from './system-report.js';

// Rapporto tecnico del CTO su PostgreSQL reale con un modello simulato (`FakeLLMProvider`, nessuna chiamata vera).
// La porta d'ingresso dei modelli e la decisione pura non si simulano: si sostituiscono solo il fornitore e l'orologio.

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
const A = { org: '', user: '' };
const B = { org: '', user: '' };
let current = new Date('2026-11-18T09:00:00.000Z');
const clock = { now: () => current };
const advance = (ms: number) => {
  current = new Date(current.getTime() + ms);
};
const provider = new FakeLLMProvider('anthropic_api');
const logs: string[] = [];
const logger = { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) };
let gateway: ModelGateway;
let runner: AgentReportRunner;
let entryId = '';

const SECRET = ['Cliente Riconoscibile Verdi', 'giulia.verdi@cliente-riconoscibile.it', '45678.91', 'Oggetto riservato Verdi'];
const REPORT: SystemReportOutput = {
  summary: 'Arresto di emergenza non attivo. Una scadenza è scaduta: dato non disponibile sulla causa.',
  status: 'attention',
  findings: [{ severity: 'warning', area: 'deadlines', text: 'Una scadenza aperta risulta scaduta.' }],
  suggestions: ['Controlla lo scadenzario.'],
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(db, { organizationName: `Rapporti ${name}`, email: `rapporti-${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    // Tetto di spesa largo (migrazione 0024): senza, ogni chiamata sarebbe negata BUDGET_NOT_SET.
    await insertModelBudgetVersion(db, {
      organizationId: seeded.organizationId,
      userId: seeded.userId,
      version: 1,
      monthlyLimitEur: '100000.00',
      dailyLimitEur: '10000.00',
      perCallLimitEur: '1000.00',
      usdEurRate: '0.92',
      alertThresholds: [50, 80],
      reason: 'Tetto largo per le prove',
      now: new Date('2026-11-01T00:00:00.000Z'),
    });
  }
  // Dati riconoscibili nell'azienda A: non devono arrivare né al modello né nei dati salvati né nei log.
  const [client] = await db
    .insert(schema.clients)
    .values({ organizationId: A.org, kind: 'company', name: SECRET[0] as string, email: SECRET[1] as string })
    .returning({ id: schema.clients.id });
  await db.insert(schema.deadlines).values({
    organizationId: A.org,
    kind: 'manual',
    title: `${SECRET[3]} ${SECRET[0]} ${SECRET[2]}`,
    dueOn: '2026-11-10',
  });
  expect(client?.id).toBeTruthy();
  // Modello per il CTO nell'azienda A (la B non ne ha).
  const [entry] = await db
    .insert(schema.modelCatalogEntries)
    .values({
      organizationId: A.org,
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
      createdBy: A.user,
    })
    .returning({ id: schema.modelCatalogEntries.id });
  entryId = entry?.id as string;
  const [cto] = await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(and(eq(schema.agents.organizationId, A.org), eq(schema.agents.key, 'cto')));
  await db.insert(schema.modelAssignments).values({
    organizationId: A.org,
    agentId: cto?.id as string,
    version: 1,
    primaryEntryId: entryId,
    effort: 'medium',
    createdBy: A.user,
  });
  gateway = new ModelGateway({ db, providers: [provider], clock });
  runner = new AgentReportRunner({ db, gateway, logger, clock });
});

afterAll(async () => {
  provider.release();
  await connection?.close();
  await testDb?.drop();
});

beforeEach(() => {
  advance(60_000);
});

const request = (owner = A) =>
  requestAgentReport(db, async () => undefined, { organizationId: owner.org, userId: owner.user, taskKey: 'cto.system_report', now: clock.now() });

const job = (owner: typeof A, reportId: string) => ({ organizationId: owner.org, reportId });

/** Attende che il fornitore simulato abbia ricevuto `count` richieste. */
async function callsReach(count: number): Promise<void> {
  for (let i = 0; i < 200 && provider.requests.length < count; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(provider.requests.length).toBe(count);
}

describe('rapporto tecnico del CTO', () => {
  it('completato: dati salvati esatti e senza dati personali, rapporto validato, modello e costo registrati', async () => {
    const report = await request();
    provider.program({ kind: 'complete', text: JSON.stringify(REPORT), usage: { input: 2000, output: 500 } });
    const before = provider.requests.length;
    // Gli stessi dati che il lavoro leggerà (stesso istante, prima della chiamata che si aggiunge al registro).
    const facts = await readSystemReportFacts(db, { organizationId: A.org, now: clock.now() });
    const row = await runner.run(job(A, report.id));
    expect(provider.requests.length).toBe(before + 1);
    expect(row).toMatchObject({
      status: 'completed',
      output: REPORT,
      outcomeCode: null,
      modelEntryId: entryId,
      region: 'us',
      forced: false,
      estimatedCost: '0.0135',
      currency: 'USD',
      leaseUntil: null,
    });
    expect(row?.modelCallIds).toHaveLength(1);
    const [call] = await db.select().from(schema.modelCalls).where(eq(schema.modelCalls.id, row?.modelCallIds[0] as string));
    expect(call).toMatchObject({ status: 'completed', agentKey: 'cto', taskKey: 'cto.system_report', organizationId: A.org });

    // Dati in ingresso: esattamente quelli letti, con l'impronta; nessuna stringa riconoscibile.
    expect(row?.input).toEqual(facts);
    expect(row?.inputHash).toBe(payloadHash(row?.input));
    expect(facts.deadlines.overdue).toBe(1);
    const sent = provider.requests.at(-1);
    expect(sent?.system).toBe(SYSTEM_REPORT_INSTRUCTIONS);
    expect(sent?.messages).toHaveLength(1);
    expect(sent?.messages[0]?.text).toContain(canonicalJson(row?.input));
    expect(sent?.maxTokens).toBe(SYSTEM_REPORT_MAX_TOKENS);
    expect(sent?.outputSchema).toBe(systemReportOutputSchema);
    expect(sent?.effort).toBe('medium');
    for (const text of [JSON.stringify(row?.input), JSON.stringify(sent), logs.join('\n')]) {
      for (const secret of SECRET) expect(text).not.toContain(secret);
    }
    // I log non portano né i dati né il rapporto.
    expect(logs.join('\n')).not.toContain(REPORT.summary);
    expect(logs.join('\n')).not.toContain('deadlines');
  });

  it('lavoro consegnato di nuovo dopo l’esito ⇒ nessuna nuova chiamata, nulla cambia', async () => {
    const report = await request();
    provider.program({ kind: 'complete', text: JSON.stringify(REPORT) });
    const done = await runner.run(job(A, report.id));
    const before = provider.requests.length;
    expect(await runner.run(job(A, report.id))).toEqual(done);
    expect(provider.requests.length).toBe(before);
  });

  it('doppia consegna contemporanea ⇒ una sola presa in carico e una sola chiamata', async () => {
    const report = await request();
    provider.program({ kind: 'hang', then: { kind: 'complete', text: JSON.stringify(REPORT) } });
    const before = provider.requests.length;
    const first = runner.run(job(A, report.id));
    await callsReach(before + 1);
    const second = await runner.run(job(A, report.id));
    expect(second?.status).toBe('running');
    provider.release();
    expect((await first)?.status).toBe('completed');
    expect(provider.requests.length).toBe(before + 1);
    const third = await Promise.all([runner.run(job(A, report.id)), runner.run(job(A, report.id))]);
    expect(third.map((r) => r?.status)).toEqual(['completed', 'completed']);
    expect(provider.requests.length).toBe(before + 1);
  });

  it('risposta non conforme allo schema ⇒ failed OUTPUT_INVALID, nessun rapporto salvato, nessun nuovo tentativo', async () => {
    for (const text of [
      JSON.stringify({ ...REPORT, status: 'benissimo' }),
      JSON.stringify({ ...REPORT, summary: '<b>Tutto bene</b>' }),
      JSON.stringify({ ...REPORT, extra: 'campo in più' }),
      JSON.stringify({ ...REPORT, suggestions: Array.from({ length: 9 }, () => 'Controlla.') }),
      'non è JSON',
    ]) {
      const report = await request();
      provider.program({ kind: 'complete', text });
      const before = provider.requests.length;
      const row = await runner.run(job(A, report.id));
      expect(row).toMatchObject({ status: 'failed', outcomeCode: 'OUTPUT_INVALID', output: null, modelEntryId: entryId, region: 'us' });
      expect(row?.modelCallIds).toHaveLength(1);
      expect(provider.requests.length).toBe(before + 1);
    }
  });

  it('rifiuto o errore del modello ⇒ failed con il codice', async () => {
    const refused = await request();
    provider.program({ kind: 'refuse', category: 'policy' });
    expect(await runner.run(job(A, refused.id))).toMatchObject({ status: 'failed', outcomeCode: 'MODEL_REFUSED' });
    const failed = await request();
    provider.program({ kind: 'fail', code: 'CONTEXT_TOO_LONG' });
    expect(await runner.run(job(A, failed.id))).toMatchObject({ status: 'failed', outcomeCode: 'CONTEXT_TOO_LONG' });
    const thrown = await request();
    provider.program({ kind: 'throw' });
    expect(await runner.run(job(A, thrown.id))).toMatchObject({ status: 'failed', outcomeCode: 'UNKNOWN' });
  });

  it('arresto di emergenza ⇒ denied EMERGENCY_STOP senza chiamare il modello', async () => {
    await setEmergencyStop(db, { organizationId: A.org, userId: A.user, active: true, reason: 'Prova', now: clock.now() });
    try {
      const report = await request();
      const before = provider.requests.length;
      const row = await runner.run(job(A, report.id));
      expect(row).toMatchObject({ status: 'denied', outcomeCode: 'EMERGENCY_STOP', output: null });
      expect(row?.input).toMatchObject({ emergencyStop: { active: true } });
      expect(row?.modelCallIds).toHaveLength(1);
      expect(provider.requests.length).toBe(before);
    } finally {
      await setEmergencyStop(db, { organizationId: A.org, userId: A.user, active: false, reason: 'Fine prova', now: clock.now() });
    }
  });

  it('nessun modello assegnato ⇒ denied MODEL_NOT_ASSIGNED senza chiamare il modello', async () => {
    const report = await request(B);
    const before = provider.requests.length;
    const row = await runner.run(job(B, report.id));
    expect(row).toMatchObject({ status: 'denied', outcomeCode: 'MODEL_NOT_ASSIGNED' });
    expect(provider.requests.length).toBe(before);
  });

  it('lease scaduto a metà chiamata ⇒ failed LEASE_EXPIRED dal controllo periodico; l’esito tardivo si scarta', async () => {
    const report = await request();
    provider.program({ kind: 'hang', then: { kind: 'complete', text: JSON.stringify(REPORT) } });
    const before = provider.requests.length;
    const pending = runner.run(job(A, report.id));
    await callsReach(before + 1);
    advance((AGENT_REPORT_LEASE_SECONDS + 1) * 1000);
    const closed = await runner.expire();
    expect(closed.map((r) => [r.id, r.status, r.outcomeCode])).toEqual([[report.id, 'failed', 'LEASE_EXPIRED']]);
    provider.release();
    expect(await pending).toMatchObject({ status: 'failed', outcomeCode: 'LEASE_EXPIRED', output: null });
    expect(provider.requests.length).toBe(before + 1);
    expect(logs.at(-1)).toMatch(/non più in corso alla fine della chiamata/);
  });

  it('lavoro morto dopo la presa in carico ⇒ la richiesta successiva lo chiude LEASE_EXPIRED senza richiamare il modello', async () => {
    const dead = await request();
    const facts = await readSystemReportFacts(db, { organizationId: A.org, now: clock.now() });
    await claimAgentReport(db, { organizationId: A.org, reportId: dead.id, input: facts as never, now: clock.now() });
    // Un'altra consegna del lavoro morto, prima della scadenza: non lo riprende.
    const before = provider.requests.length;
    expect((await runner.run(job(A, dead.id)))?.status).toBe('running');
    advance((AGENT_REPORT_LEASE_SECONDS + 1) * 1000);
    const next = await request();
    expect(await loadAgentReport(db, A.org, dead.id)).toMatchObject({ status: 'failed', outcomeCode: 'LEASE_EXPIRED' });
    provider.program({ kind: 'complete', text: JSON.stringify(REPORT) });
    expect((await runner.run(job(A, next.id)))?.status).toBe('completed');
    expect(provider.requests.length).toBe(before + 1);
  });

  // Costi attribuiti (migrazione 0067, puntata 76): ogni chiamata nasce col rapporto e la chiusura la ritrova da sé.
  it('costi attribuiti: il fornitore lancia ⇒ la chiamata è del rapporto e nel suo elenco', async () => {
    const report = await request();
    provider.program({ kind: 'throw' });
    const row = await runner.run(job(A, report.id));
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'UNKNOWN' });
    expect(row?.modelCallIds).toHaveLength(1);
    const [call] = await db.select().from(schema.modelCalls).where(eq(schema.modelCalls.id, row?.modelCallIds[0] as string));
    expect(call).toMatchObject({ agentReportId: report.id, status: 'failed', errorCode: 'UNKNOWN' });
  });

  it('costi attribuiti: la porta lancia dopo aver scritto la chiamata (runner `modelCallIds: []`) ⇒ la chiamata resta nel rapporto', async () => {
    const throwing = {
      run: async (input: Parameters<ModelGateway['run']>[0]) => {
        await gateway.run(input);
        throw new Error('database non raggiungibile (simulato)');
      },
    };
    const brittle = new AgentReportRunner({ db, gateway: throwing, logger, clock });
    const report = await request();
    provider.program({ kind: 'complete', text: JSON.stringify(REPORT) });
    const before = provider.requests.length;
    const row = await brittle.run(job(A, report.id));
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'UNKNOWN' });
    // nessun secondo tentativo
    expect(provider.requests.length).toBe(before + 1);
    const calls = await db.select().from(schema.modelCalls).where(eq(schema.modelCalls.agentReportId, report.id));
    expect(calls).toHaveLength(1);
    expect(row?.modelCallIds).toEqual(calls.map((item) => item.id));
  });

  it('costi attribuiti: il worker si ferma a metà chiamata ⇒ WORKER_STOPPED con la chiamata in volo nel suo elenco', async () => {
    const instance = (await registerWorkerInstance(db, { now: clock.now(), codeVersion: '0067_prova', hostHash: '0123456789ab' })).id;
    const stopping = new AgentReportRunner({ db, gateway, logger, clock, workerInstanceId: instance });
    const report = await request();
    provider.program({ kind: 'hang', then: { kind: 'complete', text: JSON.stringify(REPORT) } });
    const before = provider.requests.length;
    const pending = stopping.run(job(A, report.id));
    await callsReach(before + 1);
    await stopWorkerInstance(db, { id: instance, now: clock.now() });
    const stopped = await loadAgentReport(db, A.org, report.id);
    expect(stopped).toMatchObject({ status: 'failed', outcomeCode: 'WORKER_STOPPED' });
    expect(stopped?.modelCallIds).toHaveLength(1);
    const [inFlight] = await db.select().from(schema.modelCalls).where(eq(schema.modelCalls.id, stopped?.modelCallIds[0] as string));
    // dalla 0084 la chiamata in volo si chiude come interrotta con il rapporto, con tutta la prenotazione
    expect(inFlight).toMatchObject({ agentReportId: report.id, status: 'failed', errorCode: 'INTERRUPTED', inputTokens: null });
    expect(inFlight?.costEur).toBe(inFlight?.reservedEur);
    provider.release();
    // l'esito tardivo si scarta, il rapporto finito non cambia; nessuna chiamata nuova
    expect(await pending).toMatchObject({ status: 'failed', outcomeCode: 'WORKER_STOPPED' });
    expect(provider.requests.length).toBe(before + 1);
    expect((await loadAgentReport(db, A.org, report.id))?.modelCallIds).toEqual(stopped?.modelCallIds);
    // l'esito tardivo non riscrive la chiamata
    const [after] = await db.select().from(schema.modelCalls).where(eq(schema.modelCalls.id, stopped?.modelCallIds[0] as string));
    expect(after).toMatchObject({ status: 'failed', errorCode: 'INTERRUPTED', inputTokens: null });
  });

  it('isolamento: il lavoro con l’azienda sbagliata non fa nulla', async () => {
    const report = await request();
    const before = provider.requests.length;
    expect(await runner.run(job(B, report.id))).toBeNull();
    expect((await loadAgentReport(db, A.org, report.id))?.status).toBe('queued');
    expect(provider.requests.length).toBe(before);
    provider.program({ kind: 'complete', text: JSON.stringify(REPORT) });
    const row = await runner.run(job(A, report.id));
    expect(row?.status).toBe('completed');
    // I dati di A non contano nulla di B e viceversa.
    const factsB = await readSystemReportFacts(db, { organizationId: B.org, now: clock.now() });
    expect(factsB.deadlines.open).toBe(0);
    expect((row?.input as { deadlines: { open: number } }).deadlines.open).toBe(1);
  });

  it('coda pg-boss: accodata nella stessa transazione della richiesta, nessun ritentativo, eseguita dal worker', async () => {
    const boss = new PgBoss({ connectionString: testDb.url, supervise: false, schedule: false, migrate: true });
    boss.on('error', () => undefined);
    await boss.start();
    try {
      await startAgentReportWorkers({ boss, runner, logger, expirySchedule: null });
      expect(await boss.getQueue(AGENT_REPORT_QUEUE)).toMatchObject({ name: AGENT_REPORT_QUEUE, retryLimit: 0 });
      provider.program({ kind: 'complete', text: JSON.stringify(REPORT) });
      const report = await requestAgentReport(
        db,
        async (tx, data) => {
          await boss.send(AGENT_REPORT_QUEUE, data, { db: fromDrizzle(tx, sql) });
        },
        { organizationId: A.org, userId: A.user, taskKey: 'cto.system_report', now: clock.now() },
      );
      let status = report.status;
      for (let i = 0; i < 300 && status !== 'completed'; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        status = (await loadAgentReport(db, A.org, report.id))?.status ?? 'queued';
      }
      expect(status).toBe('completed');
      // Accodamento fallito ⇒ nessuna riga.
      await expect(
        requestAgentReport(
          db,
          async () => {
            throw new Error('coda');
          },
          { organizationId: A.org, userId: A.user, taskKey: 'cto.system_report', now: clock.now() },
        ),
      ).rejects.toThrow('coda');
      const open = await db
        .select({ id: schema.agentReports.id })
        .from(schema.agentReports)
        .where(and(eq(schema.agentReports.organizationId, A.org), eq(schema.agentReports.status, 'queued')));
      expect(open).toEqual([]);
    } finally {
      await boss.stop({ graceful: false });
    }
  });
});

describe('chiamate rimaste aperte (puntata 106)', () => {
  it('il controllo periodico chiude le chiamate senza padrone oltre la soglia e le righe di prima, una riga di registro ciascuna e nessun dato', async () => {
    const [cto] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(and(eq(schema.agents.organizationId, A.org), eq(schema.agents.key, 'cto')));
    const [assignment] = await db.execute<{ id: string }>(sql`select id from model_assignments where organization_id = ${A.org} order by version desc limit 1`);
    const [budget] = await db.execute<{ id: string }>(sql`select id from model_budget_versions where organization_id = ${A.org} order by version desc limit 1`);
    const insertCall = async (startedAt: Date, reportId: string | null) => {
      const [row] = await db.execute<{ id: string }>(sql`
        insert into model_calls (organization_id, budget_version_id, reserved_eur, agent_key, agent_id, task_key, data_class,
          assignment_id, entry_id, route, model_id, region, attempt, status, started_at, agent_report_id)
        values (${A.org}, ${budget?.id as string}, '0.25', 'cto', ${cto?.id as string}, 'cto.system_report', 'internal',
          ${assignment?.id as string}, ${entryId}, 'anthropic_api', 'claude-opus-5-5', 'us', 1, 'started', ${startedAt.toISOString()}, ${reportId})
        returning id`);
      return row?.id as string;
    };
    const orphan = await insertCall(new Date(Date.now() - 3 * 60 * 60_000), null);
    const young = await insertCall(new Date(Date.now() - 5 * 60_000), null);
    // Riga di prima della 0084: il rapporto chiuso senza chiudere la chiamata (trigger spento solo qui).
    const report = await request();
    const facts = await readSystemReportFacts(db, { organizationId: A.org, now: clock.now() });
    await claimAgentReport(db, { organizationId: A.org, reportId: report.id, input: facts as never, now: clock.now() });
    const legacy = await insertCall(new Date(Date.now() - 60_000), report.id);
    await db.execute(sql`alter table agent_reports disable trigger agent_reports_close_interrupted_calls`);
    try {
      await db.execute(sql`update agent_reports set status = 'failed', outcome_code = 'WORKER_STOPPED', finished_at = now(), lease_until = null where id = ${report.id}`);
    } finally {
      await db.execute(sql`alter table agent_reports enable trigger agent_reports_close_interrupted_calls`);
    }
    logs.length = 0;
    await runner.expire();
    const rows = await db.execute<{ id: string; status: string; error_code: string | null; cost_eur: string | null }>(
      sql`select id, status, error_code, cost_eur from model_calls where id in (${orphan}, ${young}, ${legacy})`,
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(orphan)).toMatchObject({ status: 'failed', error_code: 'INTERRUPTED', cost_eur: '0.2500' });
    expect(byId.get(legacy)).toMatchObject({ status: 'failed', error_code: 'INTERRUPTED', cost_eur: '0.2500' });
    expect(byId.get(young)).toMatchObject({ status: 'started', error_code: null });
    expect(logs.filter((line) => line.startsWith('Chiamata ')).sort()).toEqual(
      [`Chiamata ${orphan}: chiusa come interrotta (orphan_expired)`, `Chiamata ${legacy}: chiusa come interrotta (report_closed)`].sort(),
    );
    for (const secret of SECRET) expect(logs.join('\n')).not.toContain(secret);
    // un secondo giro non trova nulla
    logs.length = 0;
    await runner.expire();
    expect(logs.filter((line) => line.startsWith('Chiamata '))).toEqual([]);
  });
});
