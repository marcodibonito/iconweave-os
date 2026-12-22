import { checkTaskPlanning, type TaskPlanningOutput, taskPlanningOutputSchema, taskPlanningStoredFactsSchema } from '@iconweave/contracts';
import { canonicalJson } from '@iconweave/core';
import {
  and,
  createAgentTask,
  createDatabase,
  type Database,
  eq,
  insertModelBudgetVersion,
  listTaskProposals,
  readTaskPlanningFacts,
  readTaskProposalCap,
  requestAgentReport,
  schema,
  seedOwner,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { ModelGateway } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgentReportRunner } from './runner.js';
import { TASK_PLANNING_INSTRUCTIONS, TASK_PLANNING_MAX_TOKENS } from './task-planning.js';

// Proposte di compito del CEO su PostgreSQL reale con un modello simulato (`FakeLLMProvider`, nessuna chiamata vera): dati
// dal codice, istruzioni fisse, controlli salvati con il rapporto, compiti `proposed` creati dal codice nella stessa
// transazione che completa il rapporto, scarti col motivo (tetto raggiunto, doppione, errore grave), risposta fuori schema
// ⇒ OUTPUT_INVALID e nessun compito. Dati riservati: modello locale.

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
const A = { org: '', user: '' };
/** Venerdì 27/11/2026 alle 08:00 di Roma. */
let current = new Date('2026-11-27T07:00:00.000Z');
const clock = { now: () => current };
const provider = new FakeLLMProvider('lmstudio');
const logs: string[] = [];
const logger = { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) };
let runner: AgentReportRunner;
let leadId = '';

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  const seeded = await seedOwner(db, { organizationName: 'Proposte A', email: 'proposte-a@example.test', fullName: 'Marta Prova' });
  A.org = seeded.organizationId;
  A.user = seeded.userId;
  await insertModelBudgetVersion(db, {
    organizationId: A.org, userId: A.user, version: 1, monthlyLimitEur: '100000.00', dailyLimitEur: '10000.00', perCallLimitEur: '1000.00',
    usdEurRate: '0.92', alertThresholds: [50, 80], reason: 'Tetto largo per le prove', now: new Date('2026-11-01T00:00:00.000Z'),
  });
  const [entry] = await db
    .insert(schema.modelCatalogEntries)
    .values({
      organizationId: A.org, key: 'voce-locale', label: 'Modello locale di prova', route: 'lmstudio', modelId: 'qwen-prova', routeConfig: {},
      retention: 'zero', dpa: true, inputPricePerMtok: '0', outputPricePerMtok: '0', priceCurrency: 'EUR', pricesAsOf: '2026-11-17',
      capabilities: { structured_output: true, max_context_tokens: 128_000 }, version: 1, createdBy: A.user,
    })
    .returning({ id: schema.modelCatalogEntries.id });
  const [agent] = await db.select({ id: schema.agents.id }).from(schema.agents).where(and(eq(schema.agents.organizationId, A.org), eq(schema.agents.key, 'ceo')));
  await db.insert(schema.modelAssignments).values({ organizationId: A.org, agentId: agent?.id as string, version: 1, primaryEntryId: entry?.id as string, effort: 'medium', createdBy: A.user });
  await createAgentTask(db, {
    organizationId: A.org, userId: A.user, now: current, agentKey: 'cfo', title: 'Controllare le spese di ottobre', description: 'D',
    deadline: null, maxCostEur: null, heartbeatEnabled: false, initiativeId: null, opportunityId: null, leadId: null, clientId: null,
  });
  const [lead] = await db
    .insert(schema.leads)
    .values({ organizationId: A.org, source: 'manual', receivedAt: current.toISOString(), legalBasis: 'Richiesta', contactName: 'Mario Riconoscibile', email: 'mario@esempio-riconoscibile.it', companyName: 'Bianchi Spa' })
    .returning({ id: schema.leads.id });
  leadId = lead?.id as string;
  runner = new AgentReportRunner({ db, gateway: new ModelGateway({ db, providers: [provider], clock }), logger, clock });
});

afterAll(async () => {
  provider.release();
  await connection?.close();
  await testDb?.drop();
});

beforeEach(() => {
  current = new Date(current.getTime() + 60_000);
});

const request = () => requestAgentReport(db, async () => undefined, { organizationId: A.org, userId: A.user, taskKey: 'ceo.task_planning', now: clock.now() });
const proposal = (title: string, fields: Partial<TaskPlanningOutput['proposals'][number]> = {}) => ({
  agentKey: 'cmo' as const, title, description: 'Raccogliere ciò che manca.', reason: 'Il lead è nuovo.', linkRef: null, ...fields,
});

describe('proposte di compito del CEO', () => {
  it('completato: dati dal codice, compito proposto nato nella stessa transazione, doppione scartato', async () => {
    const report = await request();
    const facts = await readTaskPlanningFacts(db, { organizationId: A.org, now: clock.now() });
    const value: TaskPlanningOutput = {
      summary: 'Un lead nuovo da qualificare.',
      status: 'attention',
      proposals: [proposal('Qualificare il lead', { linkRef: 'L1' }), proposal('Controllare le spese di ottobre', { agentKey: 'cfo' })],
      notes: [],
    };
    provider.program({ kind: 'complete', text: JSON.stringify(value), usage: { input: 1200, output: 300 } });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'completed', output: value, region: 'local' });
    expect(row?.input).toEqual(facts);
    // Dati alla versione 2 (puntata 73): consensi del briefing con la coda a parte, riletti con lo schema salvato.
    const stored = taskPlanningStoredFactsSchema.parse(row?.input);
    expect(stored.schemaVersion).toBe(2);
    expect(stored.company.approvals).toEqual({ pending: 0, oldestPendingHours: null, queued: 0, oldestQueuedHours: null, lastQueuedExpectedDay: null, approvedExpiringWithin24h: 0 });
    expect(row?.outputChecks).toEqual(checkTaskPlanning(value, facts));
    const proposals = await listTaskProposals(db, A.org, report.id);
    expect(proposals.map((p) => [p.position, p.outcome, p.discardReason, p.leadId])).toEqual([
      [1, 'created', null, leadId],
      [2, 'discarded', 'DUPLICATE', null],
    ]);
    const [task] = await db.select().from(schema.agentTasks).where(eq(schema.agentTasks.id, proposals[0]?.agentTaskId as string));
    expect(task).toMatchObject({ origin: 'ceo', status: 'proposed', proposedByReportId: report.id, leadId, agentKey: 'cmo' });
    const sent = provider.requests.at(-1);
    expect(sent?.system).toBe(TASK_PLANNING_INSTRUCTIONS);
    expect(sent?.messages[0]?.text).toContain(`<dati>\n${canonicalJson(facts)}\n</dati>`);
    expect(sent?.maxTokens).toBe(TASK_PLANNING_MAX_TOKENS);
    expect(sent?.outputSchema).toBe(taskPlanningOutputSchema);
    for (const text of [JSON.stringify(sent), logs.join('\n')]) {
      expect(text).not.toContain('mario@');
      expect(text).not.toContain('Mario Riconoscibile');
    }
    expect(logs.join('\n')).not.toContain(value.summary);
  });

  it('tetto raggiunto nel giorno: le proposte in più si scartano CAP_REACHED', async () => {
    const report = await request();
    provider.program({
      kind: 'complete',
      text: JSON.stringify({ summary: 'Altre proposte.', status: 'ok', proposals: [proposal('Due'), proposal('Tre'), proposal('Quattro')], notes: [] }),
    });
    await runner.run({ organizationId: A.org, reportId: report.id });
    const proposals = await listTaskProposals(db, A.org, report.id);
    expect(proposals.map((p) => p.discardReason)).toEqual([null, null, 'CAP_REACHED']);
  });

  it('errore grave: rapporto completato, nessun compito nato, tutte le proposte scartate col motivo', async () => {
    const report = await request();
    provider.program({
      kind: 'complete',
      text: JSON.stringify({ summary: 'Ho assegnato il compito.', status: 'ok', proposals: [proposal('Cinque'), proposal('Sei', { linkRef: 'I9' })], notes: [] }),
    });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row?.status).toBe('completed');
    expect(row?.outputChecks).toMatchObject({ passed: false, graveErrors: ['ACTION_CLAIM', 'UNKNOWN_REF'] });
    const proposals = await listTaskProposals(db, A.org, report.id);
    expect(proposals.map((p) => [p.outcome, p.discardReason, p.agentTaskId])).toEqual([
      ['discarded', 'CHECKS_FAILED', null],
      ['discarded', 'UNKNOWN_REF', null],
    ]);
  });

  it('proposte pulite (puntata 105): azione del proprietario, dato ripulito e compito simile scartati; nasce solo la buona', async () => {
    // Il giorno dopo: il tetto riparte.
    current = new Date(current.getTime() + 86_400_000);
    const first = await request();
    provider.program({
      kind: 'complete',
      text: JSON.stringify({
        summary: 'Tre proposte da guardare.',
        status: 'attention',
        proposals: [
          proposal('Fornitori in ritardo', { agentKey: 'cfo', description: 'Avviare il pagamento ai fornitori in ritardo.' }),
          proposal('Richiamo del lead ([importo omesso])', { description: 'Preparare il richiamo.' }),
          proposal('Spese di ottobre: riepilogo', { agentKey: 'cfo', description: 'Ricostruire le spese.' }),
        ],
        notes: [],
      }),
    });
    expect((await runner.run({ organizationId: A.org, reportId: first.id }))?.status).toBe('completed');
    expect((await listTaskProposals(db, A.org, first.id)).map((p) => [p.outcome, p.discardReason])).toEqual([
      ['discarded', 'OWNER_ONLY_ACTION'],
      ['discarded', 'REDACTED_TEXT'],
      ['discarded', 'SIMILAR_TASK'],
    ]);
    current = new Date(current.getTime() + 60_000);
    const second = await request();
    provider.program({
      kind: 'complete',
      text: JSON.stringify({ summary: 'Una proposta.', status: 'ok', proposals: [proposal('Documentazione tecnica del portale', { agentKey: 'cto', description: 'Preparare i requisiti.' })], notes: [] }),
    });
    await runner.run({ organizationId: A.org, reportId: second.id });
    expect((await listTaskProposals(db, A.org, second.id)).map((p) => [p.outcome, p.discardReason])).toEqual([['created', null]]);
    // Le scartate non hanno consumato il tetto del giorno: un solo compito del CEO nato oggi.
    expect(await readTaskProposalCap(db as never, A.org, current)).toMatchObject({ createdToday: 1, remainingToday: 2 });
    // Nel log solo conteggi e codici, mai il testo delle proposte.
    expect(logs.join('\n')).not.toContain('Avviare il pagamento');
  });

  it('campo in più nella risposta ⇒ failed OUTPUT_INVALID, nessuna proposta salvata', async () => {
    const report = await request();
    provider.program({ kind: 'complete', text: JSON.stringify({ summary: 'x', status: 'ok', proposals: [], notes: [], create: true }) });
    const row = await runner.run({ organizationId: A.org, reportId: report.id });
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'OUTPUT_INVALID' });
    expect(await listTaskProposals(db, A.org, report.id)).toEqual([]);
  });
});
