import { randomUUID } from 'node:crypto';
import {
  checkLeadQualification,
  checkOfferAssessment,
  checkOfferEstimate,
  checkOfferReview,
  type LeadQualificationReportOutput,
  type OfferAssessmentReportOutput,
  type OfferEstimateReportOutput,
  type OfferReviewReportOutput,
} from '@iconweave/contracts';
import { payloadHash } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  AgentReportError,
  createDatabase,
  type Database,
  insertInternalCostVersion,
  OfferReviewMarginNotAvailable,
  OfferReviewSubjectClosed,
  OfferReviewSubjectMissing,
  readOfferAssessmentFacts,
  readOfferReviewFacts,
  recordDeniedModelCall,
  requestAgentReport,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Valutazione del CEO sull'offerta (migrazione 0036) su PostgreSQL reale: la trattativa come soggetto (obbligatoria, della
// stessa azienda, una alla volta, mai pianificata, controlli obbligatori al completamento), la richiesta che vuole il
// margine dell'ultima versione calcolato, e i dati inviati: gli stessi numeri del parere del CFO, gli esiti degli altri
// agenti solo se superati e con l'indicazione se sono attuali, le altre trattative solo contate; mai nomi, email,
// telefoni, partite IVA, titoli o identificativi delle altre trattative.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agents: {} as Record<string, string> };
const B = { org: '', user: '', agents: {} as Record<string, string> };
type Owner = typeof A;
const TASK = 'ceo.offer_assessment';
const INPUT = { schemaVersion: 1 };
const OUTPUT: OfferAssessmentReportOutput = {
  summary: 'Offerta da rivedere.',
  priority: 'media',
  priorityReason: 'Altre trattative aperte.',
  terms: 'reggono',
  termsReason: 'Voci chiare.',
  sustainability: 'a_rischio',
  sustainabilityReason: 'Margine basso.',
  suggestion: 'da_rivedere',
  reasons: ['Margine sotto la soglia.'],
  questions: [],
};
const REVIEW: OfferReviewReportOutput = {
  summary: 'Margine sotto la soglia.',
  assessment: 'rilievi',
  findings: [{ topic: 'margine', severity: 'attenzione', text: 'Margine minimo basso, scriva a laura@zefiro.it.' }],
  questions: ['L’integrazione è compresa?'],
  suggestions: ['Un suggerimento che non esce.'],
};
const ESTIMATE: OfferEstimateReportOutput = {
  solution: 'Negozio online su piattaforma pronta.',
  phases: [
    { name: 'Analisi', daysMin: 2, daysMax: 3, notes: null },
    { name: 'Sviluppo', daysMin: 10, daysMax: 15.5, notes: null },
  ],
  dependencies: ['Catalogo dal cliente'],
  risks: [{ text: 'Integrazione con il magazzino', impact: 'alto' }],
  assumptions: ['Grafica fornita'],
  confidence: 'media',
};
const send = async () => undefined;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    const rows = await sql`select key, id from agents where organization_id = ${target.org}`;
    for (const row of rows) target.agents[row.key as string] = row.id as string;
  }
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

/** Messaggio, vincolo e codice SQLSTATE del rifiuto. */
async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const inner = (error as { cause?: unknown }).cause ?? error;
    const { message, constraint_name: constraint, code } = inner as { message?: string; constraint_name?: string; code?: string };
    return `${message ?? ''} ${constraint ?? ''} ${code ?? ''}`;
  }
  throw new Error('Nessun errore: era atteso un rifiuto');
}

async function client(owner: Owner, fields: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql`insert into clients ${sql({ organization_id: owner.org, kind: 'company', name: 'Cliente Srl', ...fields } as never)} returning id`;
  return row?.id as string;
}

async function opportunity(owner: Owner, fields: Record<string, unknown> = {}): Promise<string> {
  const clientId = (fields.client_id as string | undefined) ?? (await client(owner));
  const [row] = await sql`insert into opportunities ${sql({
    organization_id: owner.org,
    client_id: clientId,
    title: 'Negozio online',
    stage: 'open',
    ...fields,
  } as never)} returning id`;
  return row?.id as string;
}

async function queued(owner: Owner, fields: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql`insert into agent_reports ${sql({
    organization_id: owner.org,
    agent_id: owner.agents.ceo as string,
    task_key: TASK,
    requested_by: owner.user,
    requested_at: new Date(Date.now() - 60_000),
    ...fields,
  } as never)} returning id`;
  return row?.id as string;
}

const set = (id: string, fields: Record<string, unknown>) => sql`update agent_reports set ${sql(fields as never)} where id = ${id}`;

async function closeActive(): Promise<void> {
  await sql`update agent_reports set status = 'failed', outcome_code = 'QUEUE_EXPIRED', finished_at = now() + interval '1 second'
    where organization_id in (${A.org}, ${B.org}) and status = 'queued'`;
  await sql`update agent_reports set status = 'failed', outcome_code = 'TIMEOUT', lease_until = null,
      finished_at = greatest(now(), started_at) + interval '1 second'
    where organization_id in (${A.org}, ${B.org}) and status = 'running'`;
}

const running = () => ({
  status: 'running',
  started_at: new Date(),
  lease_until: new Date(Date.now() + 60_000),
  input: sql.json(INPUT),
  input_hash: payloadHash(INPUT),
});

async function modelEntry(owner: Owner): Promise<string> {
  const [row] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, active, version, created_by)
    values (${owner.org}, ${`voce-${randomUUID().slice(0, 8)}`}, 'Modello di prova', 'anthropic_bedrock', 'eu.anthropic.claude-opus-5-5',
      '{"awsRegion": "eu-west-1"}'::jsonb, 'standard', true, '5', '25', 'USD', '2026-11-17',
      '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, true, 1, ${owner.user})
    returning id`;
  return row?.id as string;
}

async function complete(owner: Owner, id: string, agentKey: string, taskKey: string, output: unknown, checks: unknown) {
  const call = await recordDeniedModelCall(db, {
    organizationId: owner.org,
    agentKey,
    taskKey,
    denyCode: 'MODEL_NOT_ASSIGNED',
    agentId: owner.agents[agentKey] as string,
    now: new Date(),
  });
  return set(id, {
    status: 'completed',
    finished_at: new Date(Date.now() + 1000),
    lease_until: null,
    output: sql.json(output as never),
    output_checks: checks === null ? null : sql.json(checks as never),
    model_call_ids: [call],
    model_entry_id: await modelEntry(owner),
    region: 'eu',
    forced: false,
    estimated_cost: '0.0100',
    currency: 'USD',
  });
}

/** Stima del CTO completata con i controlli superati sulla trattativa. */
async function completedEstimate(owner: Owner, opportunityId: string, offerVersion: number | null = null): Promise<string> {
  const [row] = await sql`insert into agent_reports ${sql({
    organization_id: owner.org,
    agent_id: owner.agents.cto as string,
    task_key: 'cto.offer_estimate',
    requested_by: owner.user,
    requested_at: new Date(Date.now() - 60_000),
    opportunity_id: opportunityId,
  } as never)} returning id`;
  const id = row?.id as string;
  const input = { schemaVersion: 2, offer: offerVersion === null ? null : { version: offerVersion } };
  await set(id, { ...running(), input: sql.json(input), input_hash: payloadHash(input) });
  await complete(owner, id, 'cto', 'cto.offer_estimate', ESTIMATE, checkOfferEstimate(ESTIMATE, { offer: null }));
  return id;
}

/** Versione dell'offerta con una riga di lavoro e una di prodotto. */
async function version(owner: Owner, opportunityId: string, number: number, fields: { work?: string; product?: string } = {}): Promise<string> {
  const work = fields.work ?? '7500.00';
  const product = fields.product ?? '160.00';
  const total = (Number(work) + Number(product)).toFixed(2);
  return sql.begin(async (tx) => {
    // IVA zero (natura N2.2): il totale con l'IVA è l'imponibile.
    const [row] = await tx`insert into proposals (organization_id, opportunity_id, version, amount, vat_amount, gross_amount, valid_until, subject, body)
      values (${owner.org}, ${opportunityId}, ${number}, ${total}, '0.00', ${total}, '2026-12-15', 'Offerta per Zefiro', 'Scriva a laura@zefiro.it')
      returning id`;
    const id = row?.id as string;
    await tx`insert into proposal_items (organization_id, proposal_id, position, code, description, quantity, unit, unit_amount, line_amount, kind, line_net_amount, vat_rate, vat_nature)
      values (${owner.org}, ${id}, 1, 'WEB-ECOM', 'Negozio online, info 333 1112223', '1', 'forfait', ${work}, ${work}, 'work', ${work}, 0, 'N2.2'),
             (${owner.org}, ${id}, 2, 'HOST', 'Hosting annuale', '1', 'anno', ${product}, ${product}, 'product', ${product}, 0, 'N2.2')`;
    return id;
  });
}

async function cost(owner: Owner, fields: { version?: number; dailyCost?: string; threshold?: string } = {}) {
  await insertInternalCostVersion(db, {
    organizationId: owner.org,
    userId: owner.user,
    version: fields.version ?? 1,
    dailyCost: fields.dailyCost ?? '350',
    currency: 'EUR',
    marginThresholdPercent: fields.threshold ?? '25',
    reason: 'Costo medio',
    now: new Date(),
  });
}

/** Rapporto completato di un altro agente sulla trattativa o sul lead, con i dati inviati indicati. */
async function completedOther(
  owner: Owner,
  agentKey: string,
  taskKey: string,
  subject: Record<string, string>,
  input: Record<string, unknown>,
  output: unknown,
  checks: unknown,
): Promise<string> {
  const id = await queued(owner, { agent_id: owner.agents[agentKey], task_key: taskKey, ...subject });
  await set(id, { ...running(), input: sql.json(input as never), input_hash: payloadHash(input as never) });
  await complete(owner, id, agentKey, taskKey, output, checks);
  return id;
}

const finishedAt = async (id: string): Promise<string> => {
  const [row] = await sql`select finished_at from agent_reports where id = ${id}`;
  return new Date(row?.finished_at as string).toISOString();
};

describe('valutazione con la trattativa (vincoli)', () => {
  afterEach(closeActive);

  it('trattativa obbligatoria per la valutazione; dell’agente ceo; della stessa azienda; il briefing resta senza', async () => {
    expect(await rejection(queued(A))).toMatch(/agent_reports_subject_ck/);
    const op = await opportunity(A);
    expect(await rejection(queued(A, { agent_id: A.agents.cfo, opportunity_id: op }))).toMatch(/non è dell'agente cfo/);
    const opB = await opportunity(B);
    expect(await rejection(queued(A, { opportunity_id: opB }))).toMatch(/agent_reports_opportunity_id_fkey/);
    expect(await rejection(queued(A, { task_key: 'ceo.briefing', opportunity_id: op }))).toMatch(/agent_reports_subject_ck/);
  });

  it('una valutazione in corso per trattativa, indipendente dal parere del CFO; mai pianificata; trattativa immutabile', async () => {
    const op = await opportunity(A);
    const id = await queued(A, { opportunity_id: op });
    expect(await rejection(queued(A, { opportunity_id: op }))).toMatch(/agent_reports_active_opportunity_uq/);
    await queued(A, { agent_id: A.agents.cfo, task_key: 'cfo.offer_review', opportunity_id: op });
    const other = await opportunity(A);
    await queued(A, { opportunity_id: other });
    expect(await rejection(set(id, { ...running(), opportunity_id: other }))).toMatch(/l'identità del rapporto non cambia/);
    const third = await opportunity(A);
    const withoutGuard = await rejection(
      sql.begin(async (tx) => {
        await tx`alter table agent_reports disable trigger agent_reports_guard`;
        await tx`insert into agent_reports ${tx({
          organization_id: A.org,
          agent_id: A.agents.ceo as string,
          task_key: TASK,
          requested_by: A.user,
          opportunity_id: third,
          origin: 'scheduled',
          scheduled_for: '2026-11-20',
        } as never)}`;
      }),
    );
    expect(withoutGuard).toMatch(/agent_reports_subject_origin_ck/);
    // Nemmeno una pianificazione del compito.
    expect(
      await rejection(sql`insert into agent_report_schedules ${sql({
        organization_id: A.org,
        task_key: TASK,
        version: 1,
        enabled: false,
        run_minute: 450,
        weekdays: [1],
        created_by: A.user,
        reason: 'Prova',
      } as never)}`),
    ).toMatch(/agent_report_schedules_task_key_ck/);
  });

  it('esito dei controlli obbligatorio per la valutazione completata', async () => {
    const op = await opportunity(A);
    const id = await queued(A, { opportunity_id: op });
    await set(id, running());
    expect(await rejection(complete(A, id, 'ceo', TASK, OUTPUT, null))).toMatch(/agent_reports_output_checks_ck/);
    await complete(A, id, 'ceo', TASK, OUTPUT, checkOfferAssessment(OUTPUT, INPUT));
  });
});

describe('richiesta della valutazione', () => {
  afterEach(closeActive);

  const code = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      return error instanceof AgentReportError ? error.code : String(error);
    }
    return 'nessun errore';
  };

  it('trattativa obbligatoria, dell’azienda, aperta, con il margine dell’ultima versione; una alla volta', async () => {
    const now = new Date();
    const request = (opportunityId?: string) =>
      requestAgentReport(db, send, { organizationId: B.org, userId: B.user, taskKey: TASK, ...(opportunityId ? { opportunityId } : {}), now });
    const opA = await opportunity(A);
    const won = await opportunity(B, { stage: 'won' });
    const op = await opportunity(B);
    expect(await code(request())).toBe('AGENT_REPORT_SUBJECT_REQUIRED');
    expect(await code(request(opA))).toBe('AGENT_REPORT_SUBJECT_NOT_FOUND');
    expect(await code(request(won))).toBe('AGENT_REPORT_SUBJECT_CLOSED');
    expect(await code(request(op))).toBe('AGENT_REPORT_SUBJECT_MARGIN_NOT_AVAILABLE');
    await version(B, op, 1);
    await cost(B);
    expect(await code(request(op))).toBe('AGENT_REPORT_SUBJECT_MARGIN_NOT_AVAILABLE');
    await completedEstimate(B, op, 1);
    const first = await request(op);
    expect(first).toMatchObject({ status: 'queued', taskKey: TASK, opportunityId: op });
    expect(await request(op).catch((error: unknown) => error)).toMatchObject({ code: 'AGENT_REPORT_PENDING', reportId: first.id });
  });
});

describe('dati della valutazione inviati al CEO', () => {
  it('stessi numeri del parere del CFO, esiti degli altri agenti come dati, altre trattative solo contate', async () => {
    const now = new Date('2026-11-20T09:00:00Z');
    const clientA = await client(A, {
      name: 'Zefiro Logistica Srl',
      email: 'amministrazione@zefiro.it',
      phone: '+39 081 5551234',
      vat_number: '01234567890',
      address: 'Via Pagatore 1, Napoli',
    });
    const [leadRow] = await sql`insert into leads (organization_id, source, received_at, legal_basis, contact_name, company_name, email, phone)
      values (${A.org}, 'email', now(), 'Richiesta del contatto', 'Laura Fenzi', 'Zefiro', 'laura@zefiro.it', '+39 333 1112223') returning id`;
    const leadId = leadRow?.id as string;
    const op = await opportunity(A, { client_id: clientA, lead_id: leadId, estimated_value: '9000', expected_close_date: '2026-12-31', currency: 'EUR' });
    await version(A, op, 1, { work: '5000.00' });
    await version(A, op, 2);
    const estimateId = await completedEstimate(A, op, 2);
    await cost(A);

    // Qualificazione del lead: una più recente con errori gravi non si usa, si usa quella superata.
    const qualification: LeadQualificationReportOutput = {
      fit: 'alta',
      need: 'Negozio collegato al magazzino.',
      context: 'Arrivato dalla posta, scrive da laura@zefiro.it.',
      missingInfo: ['Quanti prodotti?'],
      nextStep: 'preparare_offerta',
      risks: ['Un rischio che non esce'],
      draft: null,
    };
    await completedOther(A, 'cmo', 'cmo.lead_qualification', { lead_id: leadId }, { x: 1 }, qualification, checkLeadQualification(qualification, { x: 1 }));
    const badChecks = { ...checkLeadQualification(qualification, { x: 1 }), passed: false, graveErrors: ['INVENTED_NUMBER'] };
    await completedOther(A, 'cmo', 'cmo.lead_qualification', { lead_id: leadId }, { x: 1 }, { ...qualification, fit: 'bassa' }, badChecks);

    // Parere del CFO sulla versione 2, con la stima usata e il costo 1: attuale.
    const reviewInput = { offer: { version: 2 }, estimate: { completedAt: await finishedAt(estimateId) }, margin: { costVersion: 1 } };
    await completedOther(A, 'cfo', 'cfo.offer_review', { opportunity_id: op }, reviewInput, REVIEW, checkOfferReview(REVIEW, reviewInput));

    // Le trattative delle prove precedenti contano già: si guarda quanto aggiungono queste.
    const start = (await readOfferAssessmentFacts(db, { organizationId: A.org, opportunityId: op, now })).pipeline;
    // Altre trattative: due aperte in euro (una chiude entro 30 giorni), una in dollari, una senza valore, una vinta
    // (non conta), una di un'altra azienda (non conta); una versione in attesa di consenso.
    const segreta = await opportunity(A, { title: 'Trattativa segreta', estimated_value: '1000.50', expected_close_date: '2026-12-10' });
    await opportunity(A, { title: 'Trattativa segreta due', stage: 'proposal', estimated_value: '2000', expected_close_date: '2027-03-01' });
    await opportunity(A, { title: 'Trattativa in dollari', estimated_value: '500', currency: 'USD', expected_close_date: '2026-11-20' });
    await opportunity(A, { title: 'Senza valore' });
    await opportunity(A, { title: 'Vinta', stage: 'won', estimated_value: '99999' });
    await opportunity(B, { title: 'Altra azienda', estimated_value: '77777' });

    const [before] = await sql`select count(*)::int as n from proposals where organization_id = ${A.org} and status = 'pending_approval'`;
    const facts = await readOfferAssessmentFacts(db, { organizationId: A.org, opportunityId: op, now });
    const text = JSON.stringify(facts);
    for (const secret of ['Zefiro', 'zefiro', 'amministrazione@', '5551234', '01234567890', 'Pagatore', 'laura@', '1112223', 'Cliente Srl', clientA, 'Laura', 'segreta', 'dollari', segreta, 'non esce', 'Richiesta del contatto']) {
      expect(text).not.toContain(secret);
    }

    // Gli stessi numeri del parere del CFO, per costruzione.
    const review = await readOfferReviewFacts(db, { organizationId: A.org, opportunityId: op, now });
    expect(facts.opportunity).toEqual(review.opportunity);
    expect(facts.offer).toEqual(review.offer);
    expect(facts.margin).toEqual(review.margin);
    expect(facts.previousVersions).toBe(1);
    expect(facts.client).toEqual({ overdueInstallments: 0, overdueInvoices: 0, overdueAmount: '0.00', maxDaysLate: null });

    expect(facts.estimate).toMatchObject({ current: true, confidence: 'media', completedAt: review.estimate.completedAt });
    expect(facts.leadQualification).toEqual({
      completedAt: expect.any(String),
      fit: 'alta',
      need: 'Negozio collegato al magazzino.',
      context: 'Arrivato dalla posta, scrive da [indirizzo omesso]',
      missingInfo: ['Quanti prodotti?'],
      nextStep: 'preparare_offerta',
    });
    expect(facts.cfoReview).toEqual({
      completedAt: expect.any(String),
      current: true,
      staleBecause: [],
      offerVersion: 2,
      assessment: 'rilievi',
      findings: [{ topic: 'margine', severity: 'attenzione', text: 'Margine minimo basso, scriva a [indirizzo omesso]' }],
      questions: ['L’integrazione è compresa?'],
    });
    expect(facts.missing).toEqual({ estimate: null, leadQualification: null, cfoReview: null });
    expect(start.otherEstimatedValueEur).toBe('0.00');
    expect(facts.pipeline).toEqual({
      otherOpenOpportunities: start.otherOpenOpportunities + 4,
      otherEstimatedValueEur: '3000.50',
      otherWithoutValue: start.otherWithoutValue + 1,
      otherInOtherCurrencies: start.otherInOtherCurrencies + 1,
      otherByStage: { open: start.otherByStage.open + 3, proposal: start.otherByStage.proposal + 1 },
      closingWindowDays: 30,
      otherClosingWithin30Days: start.otherClosingWithin30Days + 2,
      offersAwaitingApproval: Number(before?.n ?? 0),
    });

    // Una nuova versione: la stima e il parere non riguardano più l'ultima; il costo cambia.
    await version(A, op, 3);
    await cost(A, { version: 2, dailyCost: '400' });
    const later = await readOfferAssessmentFacts(db, { organizationId: A.org, opportunityId: op, now });
    expect(later.estimate?.current).toBe(false);
    expect(later.cfoReview).toMatchObject({ current: false, staleBecause: ['offer_version', 'cost'], offerVersion: 2 });
  });

  it('senza lead né parere: nulli con il motivo; parere con errori gravi non usato; errori come nel parere del CFO', async () => {
    const now = new Date('2026-11-20T09:00:00Z');
    const op = await opportunity(A);
    await version(A, op, 1);
    await completedEstimate(A, op, 1);
    const none = await readOfferAssessmentFacts(db, { organizationId: A.org, opportunityId: op, now });
    expect(none).toMatchObject({
      leadQualification: null,
      cfoReview: null,
      missing: { estimate: null, leadQualification: 'NO_LEAD', cfoReview: 'NONE' },
    });
    const bad = { ...checkOfferReview(REVIEW, { x: 1 }), passed: false, graveErrors: ['ACTION_CLAIM'] };
    await completedOther(A, 'cfo', 'cfo.offer_review', { opportunity_id: op }, { offer: { version: 1 } }, REVIEW, bad);
    const notPassed = await readOfferAssessmentFacts(db, { organizationId: A.org, opportunityId: op, now });
    expect(notPassed).toMatchObject({ cfoReview: null, missing: { cfoReview: 'NOT_PASSED' } });

    const lost = await opportunity(A, { stage: 'lost', lost_reason: 'Prezzo' });
    await expect(readOfferAssessmentFacts(db, { organizationId: A.org, opportunityId: lost, now })).rejects.toBeInstanceOf(OfferReviewSubjectClosed);
    const opB = await opportunity(B);
    await expect(readOfferAssessmentFacts(db, { organizationId: A.org, opportunityId: opB, now })).rejects.toBeInstanceOf(OfferReviewSubjectMissing);
    const empty = await opportunity(A);
    await expect(readOfferAssessmentFacts(db, { organizationId: A.org, opportunityId: empty, now })).rejects.toBeInstanceOf(OfferReviewMarginNotAvailable);
  });
});
