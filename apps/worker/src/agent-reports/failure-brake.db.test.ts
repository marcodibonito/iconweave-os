import {
  and,
  createAgentTask,
  createDatabase,
  type Database,
  eq,
  insertModelBudgetVersion,
  loadHeartbeatSkips,
  requestAgentReport,
  schema,
  seedOwner,
  setAgentTaskHeartbeat,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { ModelGateway } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { AgentTaskHeartbeat } from './heartbeat.js';
import { AgentReportRunner } from './runner.js';

// Freno agli errori del battito (puntata 96) nel worker, dal giro alla porta dei modelli, su PostgreSQL reale con un modello
// locale simulato che non risponde: quante chiamate partono davvero.

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
});

afterAll(async () => {
  await connection?.close();
  await testDb?.drop();
});

const OUTPUT = {
  summary: 'Il compito è in corso.', progress: 'Risulta descritto il problema.', nextStep: 'Raccogliere le fonti.', questions: [], obstacles: [],
  suggestedStatus: 'continua', suggestedStatusReason: 'Il lavoro va avanti.', closure: null, proposedEmail: null, replies: [], proposedSubtasks: [],
};

it('modello che scade sempre: tre chiamate in dodici ore, poi nessuna; un aggiornamento a mano riuscito fa ripartire', async () => {
  const before = new Date('2026-12-01T08:00:00.000Z');
  let current = new Date('2026-12-13T08:00:00.000Z');
  const clock = { now: () => current };
  const advance = (minutes: number) => {
    current = new Date(current.getTime() + minutes * 60_000);
  };
  const { organizationId, userId } = await seedOwner(db, { organizationName: 'Freno', email: 'freno@example.test', fullName: 'Proprietario' });
  await insertModelBudgetVersion(db, {
    organizationId, userId, version: 1, monthlyLimitEur: '100.00', dailyLimitEur: '50.00', perCallLimitEur: '10.00', usdEurRate: '0.92', alertThresholds: [], reason: 'Prova', now: before,
  });
  const iso = before.toISOString();
  const [entry] = await db
    .insert(schema.modelCatalogEntries)
    .values({
      organizationId, key: 'locale', label: 'Modello locale', route: 'lmstudio', modelId: 'locale', routeConfig: {}, retention: 'zero', dpa: true, inputPricePerMtok: '0',
      outputPricePerMtok: '0', priceCurrency: 'EUR', pricesAsOf: '2026-11-17', capabilities: { structured_output: true, max_context_tokens: 128_000 }, version: 1, createdBy: userId,
      createdAt: iso, updatedAt: iso,
    })
    .returning({ id: schema.modelCatalogEntries.id });
  const [agent] = await db.select({ id: schema.agents.id }).from(schema.agents).where(and(eq(schema.agents.organizationId, organizationId), eq(schema.agents.key, 'rnd')));
  await db.insert(schema.modelAssignments).values({
    organizationId, agentId: agent?.id as string, version: 1, primaryEntryId: entry?.id as string, effort: 'medium', createdBy: userId, createdAt: iso,
  });
  await setAgentTaskHeartbeat(db, { organizationId, userId, now: before, expectedVersion: 0, enabled: true, interval: '1h', reason: 'Prova' });
  const task = await createAgentTask(db, {
    organizationId, userId, now: before, agentKey: 'rnd', title: 'Confrontare due fonti', description: 'Guardare le fonti.', deadline: null, maxCostEur: null, heartbeatEnabled: true,
    initiativeId: null, opportunityId: null, leadId: null, clientId: null,
  });

  const provider = new FakeLLMProvider('lmstudio');
  const logs: string[] = [];
  const logger = { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) };
  const queue: string[] = [];
  const send = async (_tx: unknown, job: { reportId: string }) => void queue.push(job.reportId);
  const heartbeat = new AgentTaskHeartbeat({ db, send: send as never, logger });
  const runner = new AgentReportRunner({ db, gateway: new ModelGateway({ db, providers: [provider], clock }), logger, clock });
  /** Un minuto del worker: il giro, poi i lavori in coda. */
  const minute = async () => {
    await heartbeat.tick(clock.now());
    for (const reportId of queue.splice(0)) await runner.run({ organizationId, reportId });
    advance(1);
  };
  const skipCode = async () => (await loadHeartbeatSkips(db, organizationId, [task.id]))[0]?.skipCode ?? null;

  // Quattro scadenze: le tre del battito e quella a mano. Senza il freno la quinta richiesta riceverebbe un testo fuori forma.
  provider.program(...Array.from({ length: 4 }, () => ({ kind: 'fail', code: 'TIMEOUT' }) as const));
  for (let n = 0; n < 12 * 60; n += 1) await minute();
  expect(provider.requests).toHaveLength(3);
  expect(await skipCode()).toBe('UPDATES_FAILING');
  expect(logs.filter((line) => line.includes('UPDATES_FAILING'))).toHaveLength(1);

  // A mano è sempre ammesso: fallisce ⇒ resta fermo.
  const manual = async () => {
    await requestAgentReport(db, send as never, { organizationId, userId, taskKey: 'rnd.task_update', now: clock.now(), agentTaskId: task.id });
    for (const reportId of queue.splice(0)) await runner.run({ organizationId, reportId });
    advance(1);
  };
  await manual();
  expect(provider.requests).toHaveLength(4);
  for (let n = 0; n < 3 * 60; n += 1) await minute();
  expect(provider.requests).toHaveLength(4);

  // Riesce ⇒ il motivo sparisce e il battito torna al suo passo (dopo 24 ore senza novità ne chiede uno).
  provider.program({ kind: 'complete', text: JSON.stringify(OUTPUT) }, { kind: 'complete', text: JSON.stringify(OUTPUT) });
  await manual();
  await minute();
  expect(await skipCode()).toBeNull();
  advance(25 * 60);
  await minute();
  expect(provider.requests).toHaveLength(6);
}, 60_000);
