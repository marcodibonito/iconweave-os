import type {
  LeadQualificationReportOutput,
  OfferAssessmentReportOutput,
  OfferDraftReportOutput,
  OfferEstimateReportOutput,
  OfferReviewReportOutput,
} from '@iconweave/contracts';
import { formatEurAmount } from '@iconweave/core';
import {
  type AgentReportSend,
  and,
  cancelCommercialChain,
  claimAgentReport,
  count,
  createDatabase,
  type Database,
  eq,
  insertInternalCostVersion,
  insertModelBudgetVersion,
  loadCommercialChainPlan,
  readCommercialChain,
  schema,
  seedOwner,
  sql,
  startCommercialChain,
  COMMERCIAL_CHAIN_CAP_SQLSTATE,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { ModelGateway, setEmergencyStop } from '@iconweave/integrations';
import { FakeLLMProvider } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgentReportRunner } from './runner.js';

// Catena commerciale (puntata 82) su PostgreSQL reale con un modello simulato (`FakeLLMProvider`, nessuna chiamata vera):
// passi in ordine fisso, ognuno accodato nella transazione che completa il precedente; versione in bozza scritta dal
// codice dal listino; arresto col motivo al primo problema, mai un nuovo tentativo; tetto della catena controllato prima
// di ogni passo; annullamento in qualunque momento. La catena non crea email, consensi né righe del registro delle
// azioni e non cambia lo stato della trattativa.

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
const A = { org: '', user: '' };
let current = new Date('2026-12-10T09:00:00.000Z');
const clock = { now: () => current };
const provider = new FakeLLMProvider('lmstudio');
const logs: string[] = [];
const logger = { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) };
const jobs: Array<{ organizationId: string; reportId: string }> = [];
const send: AgentReportSend = async (_tx, job) => {
  jobs.push(job);
};
let runner: AgentReportRunner;
const entries = { cheap: '', dear: '' };
const agentIds: Record<string, string> = {};

const QUALIFICATION: LeadQualificationReportOutput = {
  fit: 'media',
  need: 'Un gestionale per le consegne dei magazzini.',
  context: 'Arriva dal sito; nessun doppione segnalato.',
  missingInfo: ['Quanti autisti lavorano con voi?'],
  nextStep: 'chiedere_informazioni',
  risks: [],
  draft: {
    subject: 'La sua richiesta di un gestionale',
    body: 'Buongiorno Laura,\n\ngrazie per averci scritto. Ci può dire quanti autisti lavorano con voi?\n\nCordiali saluti,\nIl team commerciale',
  },
};
const DRAFT: OfferDraftReportOutput = {
  subject: 'Proposta per il gestionale delle consegne',
  body: 'Buongiorno,\n\nle proponiamo lo sviluppo del gestionale e il servizio di hosting.\n\n{{voci}}\n\nCordiali saluti,\nIl team commerciale',
  items: [
    { code: 'SVIL', quantity: 1, note: 'Sviluppo del gestionale' },
    { code: 'HOST', quantity: 1, note: null },
  ],
  openQuestions: ['Quanti magazzini vanno collegati?'],
  assumptions: ['Hosting incluso.'],
};
const ESTIMATE: OfferEstimateReportOutput = {
  solution: 'Applicazione web per le consegne con un pannello per il magazzino.',
  phases: [
    { name: 'Analisi', daysMin: 2, daysMax: 3, notes: 'Incontri con il cliente' },
    { name: 'Sviluppo', daysMin: 10, daysMax: 15.5, notes: null },
  ],
  dependencies: ['Accesso ai dati delle consegne'],
  risks: [{ text: 'Integrazione con il gestionale esistente', impact: 'alto' }],
  assumptions: ['Un solo magazzino'],
  confidence: 'media',
};
const REVIEW: OfferReviewReportOutput = {
  summary: 'Il margine va guardato con attenzione.',
  assessment: 'rilievi',
  findings: [{ topic: 'margine', severity: 'attenzione', text: 'Il margine dipende dalla stima del lavoro.' }],
  questions: ['La stima comprende i test?'],
  suggestions: [],
};
const ASSESSMENT: OfferAssessmentReportOutput = {
  summary: 'Offerta da rivedere con il parere del CFO.',
  priority: 'media',
  priorityReason: 'Chiusura prevista non indicata.',
  terms: 'da_rivedere',
  termsReason: 'Il CFO segnala rilievi sul margine.',
  sustainability: 'a_rischio',
  sustainabilityReason: 'Il margine dipende dalla stima.',
  suggestion: 'da_rivedere',
  reasons: ['Il parere del CFO ha rilievi.'],
  questions: ['La stima comprende i test?'],
};
const OUTPUTS: Record<string, unknown> = {
  'cmo.lead_qualification': QUALIFICATION,
  'cmo.offer_draft': DRAFT,
  'cto.offer_estimate': ESTIMATE,
  'cfo.offer_review': REVIEW,
  'ceo.offer_assessment': ASSESSMENT,
};

async function catalogEntry(key: string, price: string): Promise<string> {
  const [entry] = await db
    .insert(schema.modelCatalogEntries)
    .values({
      organizationId: A.org,
      key,
      label: `Modello ${key}`,
      route: 'lmstudio',
      modelId: `qwen-${key}`,
      routeConfig: {},
      retention: 'zero',
      dpa: true,
      inputPricePerMtok: price,
      outputPricePerMtok: price,
      priceCurrency: 'EUR',
      pricesAsOf: '2026-11-17',
      capabilities: { structured_output: true, max_context_tokens: 128_000 },
      version: 1,
      createdBy: A.user,
    })
    .returning({ id: schema.modelCatalogEntries.id });
  return entry?.id as string;
}

/** Assegna a ogni agente indicato la voce (una nuova versione dell'assegnazione). */
async function assign(map: Record<string, string>): Promise<void> {
  for (const [key, entryId] of Object.entries(map)) {
    const versions = await db
      .select({ version: schema.modelAssignments.version })
      .from(schema.modelAssignments)
      .where(and(eq(schema.modelAssignments.organizationId, A.org), eq(schema.modelAssignments.agentId, agentIds[key] as string)));
    const next = versions.reduce((max, row) => Math.max(max, row.version), 0) + 1;
    await db.insert(schema.modelAssignments).values({
      organizationId: A.org,
      agentId: agentIds[key] as string,
      version: next,
      primaryEntryId: entryId,
      effort: 'medium',
      createdBy: A.user,
    });
  }
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  const seeded = await seedOwner(db, { organizationName: 'Catena A', email: 'catena-a@example.test', fullName: 'A' });
  A.org = seeded.organizationId;
  A.user = seeded.userId;
  await insertModelBudgetVersion(db, {
    organizationId: A.org,
    userId: A.user,
    version: 1,
    monthlyLimitEur: '100000.00',
    dailyLimitEur: '10000.00',
    perCallLimitEur: '1000.00',
    usdEurRate: '0.92',
    alertThresholds: [50, 80],
    reason: 'Tetto largo per le prove',
    now: new Date('2026-12-01T00:00:00.000Z'),
  });
  entries.cheap = await catalogEntry('economica', '0.10');
  entries.dear = await catalogEntry('cara', '500.00');
  for (const key of ['cmo', 'cto', 'cfo', 'ceo']) {
    const [agent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(and(eq(schema.agents.organizationId, A.org), eq(schema.agents.key, key)));
    agentIds[key] = agent?.id as string;
  }
  await assign({ cmo: entries.cheap, cto: entries.cheap, cfo: entries.cheap, ceo: entries.cheap });
  await insertInternalCostVersion(db, {
    organizationId: A.org,
    userId: A.user,
    version: 1,
    dailyCost: '350',
    currency: 'EUR',
    marginThresholdPercent: '25',
    reason: 'Costo medio',
    now: new Date('2026-12-01T00:00:00.000Z'),
  });
  for (const [code, kind, amount] of [
    ['SVIL', 'work', '9000.00'],
    ['HOST', 'product', '240.00'],
  ] as const) {
    await db.insert(schema.serviceCatalogItems).values({
      organizationId: A.org,
      code,
      description: `Servizio ${code}`,
      unitAmount: amount,
      currency: 'EUR',
      unit: 'forfait',
      kind,
      vatRate: '22',
      createdBy: A.user,
      updatedBy: A.user,
    });
  }
  runner = new AgentReportRunner({ db, gateway: new ModelGateway({ db, providers: [provider], clock }), logger, clock, send });
});

afterAll(async () => {
  provider.release();
  await connection?.close();
  await testDb?.drop();
});

beforeEach(() => {
  current = new Date(current.getTime() + 60_000);
  provider.onCall = null;
});

async function newOpportunity(withLead: boolean): Promise<string> {
  const [client] = await db
    .insert(schema.clients)
    .values({ organizationId: A.org, kind: 'company', name: 'Zefiro Logistica Srl', email: 'acquisti@zefiro.example' })
    .returning({ id: schema.clients.id });
  let leadId: string | null = null;
  if (withLead) {
    const [lead] = await db
      .insert(schema.leads)
      .values({
        organizationId: A.org,
        source: 'site_form',
        receivedAt: '2026-12-01T08:30:00.000Z',
        contactName: 'Laura Fenzi',
        companyName: 'Zefiro Logistica Srl',
        email: 'laura@zefiro.example',
        message: 'Cerchiamo un gestionale per le consegne.',
        legalBasis: 'Richiesta del contatto',
      })
      .returning({ id: schema.leads.id });
    leadId = lead?.id as string;
  }
  const [row] = await db
    .insert(schema.opportunities)
    .values({ organizationId: A.org, clientId: client?.id as string, leadId, title: 'Gestionale consegne', stage: 'open', currency: 'EUR' })
    .returning({ id: schema.opportunities.id });
  return row?.id as string;
}

async function start(opportunityId: string, capEur = '10.00', acceptCapBelowMax = false) {
  const plan = await loadCommercialChainPlan(db, { organizationId: A.org, opportunityId, now: clock.now() });
  expect(plan?.blockers).toEqual([]);
  return startCommercialChain(db, send, {
    organizationId: A.org,
    opportunityId,
    userId: A.user,
    capEur,
    expectedMaxCostEur: formatEurAmount(plan?.maxCostEur as bigint),
    acceptCapBelowMax,
    now: clock.now(),
  });
}

/** Il passo in coda della catena (al più uno). */
async function queuedStep(chainId: string) {
  const rows = await db
    .select()
    .from(schema.agentReports)
    .where(and(eq(schema.agentReports.commercialChainId, chainId), eq(schema.agentReports.status, 'queued')));
  expect(rows.length).toBeLessThanOrEqual(1);
  return rows[0] ?? null;
}

/** Esegue il passo in coda con la risposta programmata del suo compito (o quella indicata). */
async function runStep(chainId: string, behaviour?: Parameters<FakeLLMProvider['program']>[0]) {
  const report = await queuedStep(chainId);
  expect(report).not.toBeNull();
  provider.program(behaviour ?? { kind: 'complete', text: JSON.stringify(OUTPUTS[report?.taskKey as string]) });
  current = new Date(current.getTime() + 1000);
  return runner.run({ organizationId: A.org, reportId: report?.id as string });
}

async function chainOf(chainId: string) {
  const read = await readCommercialChain(db, A.org, chainId);
  return read as NonNullable<typeof read>;
}

async function rowsOf(table: typeof schema.outboundEmails | typeof schema.approvals | typeof schema.externalActionLedger): Promise<number> {
  const [row] = await db.select({ n: count() }).from(table).where(eq(table.organizationId, A.org));
  return row?.n ?? 0;
}

/** La scrittura è rifiutata dal trigger del tetto della catena: SQLSTATE proprio `IWC01` (mai dal testo). */
async function capViolation(write: PromiseLike<unknown>): Promise<boolean> {
  try {
    await write;
    return false;
  } catch (error) {
    for (let cause: unknown = error; cause; cause = (cause as { cause?: unknown }).cause) {
      if ((cause as { code?: unknown }).code === 'IWC01') return true;
    }
    return false;
  }
}

describe('catena commerciale', () => {
  it('fa i passi in ordine fino a «pronta per il consenso» senza email, consensi né azioni', async () => {
    const opportunityId = await newOpportunity(true);
    const chain = await start(opportunityId);
    expect(chain.plannedSteps).toEqual([
      'cmo.lead_qualification',
      'cmo.offer_draft',
      'proposal_version',
      'cto.offer_estimate',
      'cfo.offer_review',
      'ceo.offer_assessment',
    ]);
    const order: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const report = await queuedStep(chain.id);
      order.push(report?.taskKey as string);
      const row = await runStep(chain.id);
      expect(row?.status).toBe('completed');
    }
    expect(order).toEqual(['cmo.lead_qualification', 'cmo.offer_draft', 'cto.offer_estimate', 'cfo.offer_review', 'ceo.offer_assessment']);
    const read = await chainOf(chain.id);
    expect(read.chain).toMatchObject({ status: 'ready_for_consent', currentStep: 'ceo.offer_assessment', stopCode: null });
    expect(read.events.map((e) => e.kind)).toEqual([
      'started',
      'step_queued',
      'step_queued',
      'proposal_created',
      'step_queued',
      'step_queued',
      'step_queued',
      'ready_for_consent',
    ]);
    // Versione in bozza dal listino: importi, IVA e sconto dal codice, mai dal modello.
    const [proposal] = await db.select().from(schema.proposals).where(eq(schema.proposals.id, read.chain.proposalId as string));
    expect(proposal).toMatchObject({ status: 'draft', amount: '9240.00', vatAmount: '2032.80', grossAmount: '11272.80', approvalRequestId: null });
    const items = await db.select().from(schema.proposalItems).where(eq(schema.proposalItems.proposalId, proposal?.id as string));
    expect(items.map((i) => [i.code, i.discountPercent, i.vatRate, i.lineNetAmount]).sort()).toEqual([
      ['HOST', '0.00', '22.00', '240.00'],
      ['SVIL', '0.00', '22.00', '9000.00'],
    ]);
    // Nulla parte verso il cliente; la trattativa resta com'era.
    expect(await rowsOf(schema.outboundEmails)).toBe(0);
    expect(await rowsOf(schema.approvals)).toBe(0);
    expect(await rowsOf(schema.externalActionLedger)).toBe(0);
    const [opportunity] = await db.select().from(schema.opportunities).where(eq(schema.opportunities.id, opportunityId));
    expect(opportunity?.stage).toBe('open');
    const audit = await db
      .select({ kind: schema.auditEvents.kind, actorKind: schema.auditEvents.actorKind })
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.organizationId, A.org), eq(schema.auditEvents.kind, 'commercial_chain_started')));
    expect(audit).toContainEqual({ kind: 'commercial_chain_started', actorKind: 'owner' });
    expect(await queuedStep(chain.id)).toBeNull();
  });

  it('senza lead (o già qualificato) parte dalla bozza', async () => {
    const opportunityId = await newOpportunity(false);
    const chain = await start(opportunityId);
    expect(chain.plannedSteps[0]).toBe('cmo.offer_draft');
    expect((await queuedStep(chain.id))?.taskKey).toBe('cmo.offer_draft');
    await cancelCommercialChain(db, { organizationId: A.org, chainId: chain.id, userId: A.user, reason: 'Fine prova', now: clock.now() });
  });

  it('un passo non riuscito ferma la catena, senza un nuovo tentativo', async () => {
    const chain = await start(await newOpportunity(false));
    const row = await runStep(chain.id, { kind: 'fail', code: 'CONTEXT_TOO_LONG' });
    expect(row?.status).toBe('failed');
    const read = await chainOf(chain.id);
    expect(read.chain).toMatchObject({ status: 'stopped', stopCode: 'STEP_FAILED', stopDetail: 'CONTEXT_TOO_LONG' });
    expect(await queuedStep(chain.id)).toBeNull();
    expect(read.events.at(-1)).toMatchObject({ kind: 'stopped', code: 'STEP_FAILED', step: 'cmo.offer_draft' });
  });

  it('errori gravi nei controlli fermano la catena prima della versione', async () => {
    const chain = await start(await newOpportunity(false));
    const bad = { ...DRAFT, items: [{ code: 'NON-ESISTE', quantity: 1, note: null }] };
    await runStep(chain.id, { kind: 'complete', text: JSON.stringify(bad) });
    const read = await chainOf(chain.id);
    expect(read.chain).toMatchObject({ status: 'stopped', stopCode: 'CHECKS_FAILED', proposalId: null });
  });

  it('una bozza con soli prodotti si ferma: il margine non si calcolerebbe', async () => {
    const chain = await start(await newOpportunity(false));
    const onlyProducts = { ...DRAFT, items: [{ code: 'HOST', quantity: 1, note: null }] };
    await runStep(chain.id, { kind: 'complete', text: JSON.stringify(onlyProducts) });
    const read = await chainOf(chain.id);
    expect(read.chain).toMatchObject({ status: 'stopped', stopCode: 'MARGIN_NOT_AVAILABLE', stopDetail: 'NO_WORK_ITEMS' });
    // La versione resta scritta, in bozza: è un dato per il proprietario.
    expect(read.chain.proposalId).not.toBeNull();
  });

  it('una voce disattivata mentre il CMO scrive rende la bozza inutilizzabile', async () => {
    const opportunityId = await newOpportunity(false);
    const chain = await start(opportunityId);
    const [extra] = await db
      .insert(schema.serviceCatalogItems)
      .values({ organizationId: A.org, code: 'EXTRA', description: 'Servizio EXTRA', unitAmount: '10.00', currency: 'EUR', unit: 'ora', kind: 'work', vatRate: '22', createdBy: A.user, updatedBy: A.user })
      .returning({ id: schema.serviceCatalogItems.id });
    provider.onCall = async () => {
      await db.update(schema.serviceCatalogItems).set({ active: false }).where(eq(schema.serviceCatalogItems.id, extra?.id as string));
    };
    await runStep(chain.id, { kind: 'complete', text: JSON.stringify({ ...DRAFT, items: [{ code: 'EXTRA', quantity: 2, note: null }] }) });
    const read = await chainOf(chain.id);
    expect(read.chain).toMatchObject({ status: 'stopped', stopCode: 'DRAFT_NOT_USABLE', stopDetail: 'ITEMS_INACTIVE', proposalId: null });
  });

  it('arresto di emergenza: il passo è negato e la catena si ferma', async () => {
    const chain = await start(await newOpportunity(false));
    await setEmergencyStop(db, { organizationId: A.org, userId: A.user, active: true, reason: 'Prova', now: clock.now() });
    try {
      const calls = provider.requests.length;
      const row = await runStep(chain.id);
      expect(row).toMatchObject({ status: 'denied', outcomeCode: 'EMERGENCY_STOP' });
      expect(provider.requests.length).toBe(calls);
      expect((await chainOf(chain.id)).chain).toMatchObject({ status: 'stopped', stopCode: 'EMERGENCY_STOP' });
    } finally {
      await setEmergencyStop(db, { organizationId: A.org, userId: A.user, active: false, reason: 'Fine prova', now: clock.now() });
    }
  });

  it('trattativa chiusa dopo l’avvio: il passo è negato e la catena si ferma', async () => {
    const opportunityId = await newOpportunity(false);
    const chain = await start(opportunityId);
    await db.update(schema.opportunities).set({ stage: 'won' }).where(eq(schema.opportunities.id, opportunityId));
    await runStep(chain.id);
    expect((await chainOf(chain.id)).chain).toMatchObject({ status: 'stopped', stopCode: 'OPPORTUNITY_CLOSED' });
  });

  it('un passo interrotto (worker perso) ferma la catena: mai ripreso da solo', async () => {
    const chain = await start(await newOpportunity(false));
    const report = await queuedStep(chain.id);
    await db
      .update(schema.agentReports)
      .set({ status: 'failed', outcomeCode: 'WORKER_LOST', finishedAt: clock.now().toISOString() })
      .where(eq(schema.agentReports.id, report?.id as string));
    expect((await chainOf(chain.id)).chain).toMatchObject({ status: 'stopped', stopCode: 'STEP_INTERRUPTED', stopDetail: 'WORKER_LOST' });
    expect(await queuedStep(chain.id)).toBeNull();
  });

  it('tetto della catena: il passo che non ci sta non parte', async () => {
    await assign({ cto: entries.dear });
    try {
      const opportunityId = await newOpportunity(false);
      const plan = await loadCommercialChainPlan(db, { organizationId: A.org, opportunityId, now: clock.now() });
      const draftMax = plan?.steps[0]?.maxCostEur as bigint;
      const estimateMax = plan?.steps[2]?.maxCostEur as bigint;
      expect(estimateMax > draftMax).toBe(true);
      // Tetto: la bozza ci sta con un centesimo di margine, la stima del CTO no.
      const cap = formatEurAmount(draftMax + 100n).replace(/(\.\d{2})\d{2}$/, '$1');
      const chain = await start(opportunityId, cap, true);
      await runStep(chain.id);
      const read = await chainOf(chain.id);
      expect(read.chain).toMatchObject({ status: 'stopped', stopCode: 'CHAIN_BUDGET_REACHED', currentStep: 'cto.offer_estimate' });
      expect(read.chain.proposalId).not.toBeNull();
      expect(await queuedStep(chain.id)).toBeNull();
    } finally {
      await assign({ cto: entries.cheap });
    }
  });

  it('la porta dei modelli nega una chiamata oltre il residuo della catena (modello cambiato dopo l’accodamento)', async () => {
    const chain = await start(await newOpportunity(false), '0.50', true);
    await assign({ cmo: entries.dear });
    try {
      const calls = provider.requests.length;
      const row = await runStep(chain.id);
      expect(row).toMatchObject({ status: 'denied', outcomeCode: 'CHAIN_BUDGET_REACHED' });
      expect(provider.requests.length).toBe(calls);
      const [denied] = await db
        .select({ status: schema.modelCalls.status, denyCode: schema.modelCalls.denyCode })
        .from(schema.modelCalls)
        .where(eq(schema.modelCalls.agentReportId, row?.id as string));
      expect(denied).toEqual({ status: 'denied', denyCode: 'CHAIN_BUDGET_REACHED' });
      expect((await chainOf(chain.id)).chain).toMatchObject({ status: 'stopped', stopCode: 'CHAIN_BUDGET_REACHED' });
    } finally {
      await assign({ cmo: entries.cheap });
    }
  });

  it('il database rifiuta una chiamata oltre il tetto della catena', async () => {
    const chain = await start(await newOpportunity(false), '0.50', true);
    const report = await queuedStep(chain.id);
    const claimed = await claimAgentReport(db, { organizationId: A.org, reportId: report?.id as string, input: { schemaVersion: 1 }, now: clock.now() });
    expect(claimed?.status).toBe('running');
    // Una chiamata vera dello stesso agente e compito, presa come modello della riga.
    const [model] = await db
      .select()
      .from(schema.modelCalls)
      .where(and(eq(schema.modelCalls.organizationId, A.org), eq(schema.modelCalls.taskKey, 'cmo.offer_draft'), eq(schema.modelCalls.status, 'completed')))
      .limit(1);
    const values = {
      organizationId: A.org,
      agentKey: model?.agentKey as string,
      agentId: model?.agentId ?? null,
      taskKey: model?.taskKey as string,
      dataClass: model?.dataClass ?? null,
      assignmentId: model?.assignmentId ?? null,
      entryId: model?.entryId ?? null,
      route: model?.route ?? null,
      modelId: model?.modelId ?? null,
      region: model?.region ?? null,
      attempt: 1,
      agentReportId: report?.id as string,
      status: 'started',
      startedAt: clock.now().toISOString(),
      budgetVersionId: model?.budgetVersionId ?? null,
    };
    await expect(capViolation(db.insert(schema.modelCalls).values({ ...values, reservedEur: '0.6000' }))).resolves.toBe(true);
    await db.insert(schema.modelCalls).values({ ...values, reservedEur: '0.4000' });
    await expect(capViolation(db.insert(schema.modelCalls).values({ ...values, attempt: 2, reservedEur: '0.2000' }))).resolves.toBe(true);
    await cancelCommercialChain(db, { organizationId: A.org, chainId: chain.id, userId: A.user, reason: 'Fine prova', now: clock.now() });
  });

  it('il rifiuto del tetto ha il suo SQLSTATE, IWC01', () => {
    // Se il codice cambia nella migrazione o nel pacchetto, le prove del tetto qui sopra e sotto falliscono.
    expect(COMMERCIAL_CHAIN_CAP_SQLSTATE).toBe('IWC01');
  });

  it('un errore del database nell’avanzamento non annulla il completamento: la catena si ferma ADVANCE_FAILED', async () => {
    // L'accodamento del passo successivo fallisce con un errore vero del database (divisione per zero).
    const failingSend: AgentReportSend = async (tx) => {
      await tx.execute(sql`select 1 / 0`);
    };
    const failing = new AgentReportRunner({ db, gateway: new ModelGateway({ db, providers: [provider], clock }), logger, clock, send: failingSend });
    const opportunityId = await newOpportunity(false);
    const chain = await start(opportunityId);
    const report = await queuedStep(chain.id);
    provider.program({ kind: 'complete', text: JSON.stringify(DRAFT) });
    current = new Date(current.getTime() + 1000);
    const before = logs.length;
    const row = await failing.run({ organizationId: A.org, reportId: report?.id as string });
    expect(row?.status).toBe('completed');
    const read = await chainOf(chain.id);
    // Il savepoint ha annullato tutto l'avanzamento: nessuna versione, la catena ferma al passo della bozza.
    expect(read.chain).toMatchObject({ status: 'stopped', stopCode: 'ADVANCE_FAILED', stopDetail: null, currentStep: 'cmo.offer_draft', proposalId: null });
    expect(read.events.at(-1)).toMatchObject({ kind: 'stopped', code: 'ADVANCE_FAILED', step: 'cmo.offer_draft', reportId: report?.id });
    expect(await queuedStep(chain.id)).toBeNull();
    const proposalsOf = await db.select({ n: count() }).from(schema.proposals).where(eq(schema.proposals.opportunityId, opportunityId));
    expect(proposalsOf[0]?.n).toBe(0);
    // Nel log un avviso con la sola etichetta dell'errore: nessun dato, nessun testo del modello.
    const warning = logs.slice(before).find((line) => line.includes('avanzamento'));
    expect(warning).toBe(`Catena ${chain.id}: avanzamento dopo il rapporto ${report?.id} non riuscito (SQLSTATE 22012)`);
    expect(logs.slice(before).join('\n')).not.toMatch(/gestionale|Proposta|select/i);
  });

  it('se nemmeno l’arresto si scrive, resta la rete del lease', async () => {
    const opportunityId = await newOpportunity(false);
    const chain = await start(opportunityId);
    const report = await queuedStep(chain.id);
    // Nessuna scrittura sulla catena passa: l'avanzamento fallisce e così l'arresto.
    await db.execute(sql.raw(`create function iw_test_block_chain() returns trigger language plpgsql as $$
      begin raise exception 'prova: catena bloccata'; end $$`));
    await db.execute(sql.raw(`create trigger iw_test_block_chain before update on commercial_chains
      for each row when (old.id = '${chain.id}') execute function iw_test_block_chain()`));
    try {
      provider.program({ kind: 'complete', text: JSON.stringify(DRAFT) });
      current = new Date(current.getTime() + 1000);
      await expect(runner.run({ organizationId: A.org, reportId: report?.id as string })).rejects.toThrow();
      const [still] = await db.select().from(schema.agentReports).where(eq(schema.agentReports.id, report?.id as string));
      expect(still?.status).toBe('running');
      expect((await chainOf(chain.id)).chain).toMatchObject({ status: 'running', currentStep: 'cmo.offer_draft' });
    } finally {
      await db.execute(sql.raw('drop trigger iw_test_block_chain on commercial_chains'));
      await db.execute(sql.raw('drop function iw_test_block_chain()'));
    }
    // Il lease scade: il rapporto si chiude LEASE_EXPIRED e la catena si ferma come interrotta, mai un nuovo tentativo.
    current = new Date(current.getTime() + 3 * 60 * 60 * 1000);
    await runner.expire();
    const [closed] = await db.select().from(schema.agentReports).where(eq(schema.agentReports.id, report?.id as string));
    expect(closed).toMatchObject({ status: 'failed', outcomeCode: 'LEASE_EXPIRED' });
    expect((await chainOf(chain.id)).chain).toMatchObject({ status: 'stopped', stopCode: 'STEP_INTERRUPTED', stopDetail: 'LEASE_EXPIRED' });
    expect(await queuedStep(chain.id)).toBeNull();
  });

  it('annullata con un passo in coda: il passo si chiude negato, nessuna chiamata', async () => {
    const chain = await start(await newOpportunity(false));
    const report = await queuedStep(chain.id);
    await cancelCommercialChain(db, { organizationId: A.org, chainId: chain.id, userId: A.user, reason: 'Ci ho ripensato', now: clock.now() });
    const [denied] = await db.select().from(schema.agentReports).where(eq(schema.agentReports.id, report?.id as string));
    expect(denied).toMatchObject({ status: 'denied', outcomeCode: 'CHAIN_CANCELLED' });
    const calls = provider.requests.length;
    await runner.run({ organizationId: A.org, reportId: report?.id as string });
    expect(provider.requests.length).toBe(calls);
    const read = await chainOf(chain.id);
    expect(read.chain).toMatchObject({ status: 'cancelled', cancelReason: 'Ci ho ripensato', stopCode: null });
    const [audit] = await db
      .select({ reason: schema.auditEvents.reason, actorKind: schema.auditEvents.actorKind })
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.organizationId, A.org), eq(schema.auditEvents.kind, 'commercial_chain_cancelled')));
    expect(audit).toMatchObject({ reason: expect.any(String), actorKind: 'owner' });
  });

  it('annullata a metà di un passo: il passo finisce, il successivo non parte', async () => {
    const chain = await start(await newOpportunity(false));
    provider.onCall = async () => {
      await cancelCommercialChain(db, { organizationId: A.org, chainId: chain.id, userId: A.user, reason: 'Basta così', now: clock.now() });
    };
    const row = await runStep(chain.id);
    expect(row?.status).toBe('completed');
    const read = await chainOf(chain.id);
    expect(read.chain).toMatchObject({ status: 'cancelled', proposalId: null });
    expect(await queuedStep(chain.id)).toBeNull();
    const steps = await db.select({ n: count() }).from(schema.agentReports).where(eq(schema.agentReports.commercialChainId, chain.id));
    expect(steps[0]?.n).toBe(1);
  });
});
