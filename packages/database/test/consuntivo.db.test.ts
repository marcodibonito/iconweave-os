import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { checkLeadQualification, checkOfferEstimate, type LeadQualificationReportOutput, type OfferEstimateReportOutput } from '@iconweave/contracts';
import { composeProposalEmail, payloadHash, romeDate } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabase,
  type Database,
  finishModelCall,
  insertInternalCostVersion,
  insertModelBudgetVersion,
  type ModelCallTarget,
  OUTCOME_READ_TRANSACTION,
  readOpportunityMarginIn,
  readOpportunityOutcomeIn,
  readOpportunityOutcomeSummaryIn,
  readProposalForEmail,
  recordStartedModelCall,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Data di chiusura della trattativa (migrazione 0038) e consuntivo con gli indicatori dell'anno, su PostgreSQL reale:
// `closed_at` lo scrive solo il database (ora della transazione all'ingresso in won/lost, ferma finché resta chiusa,
// nulla fuori), le chiusure di prima restano senza data; il consuntivo legge percorso, tempi, costi delle chiamate dei
// rapporti della trattativa e del suo lead, interventi del proprietario e margine previsto della versione inviata più
// recente (lo stesso di `readOpportunityMarginIn`); gli indicatori contano le chiuse dell'anno a Roma.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
interface Org {
  org: string;
  user: string;
  agents: Record<string, string>;
  client: string;
  budget: string;
  targets: Record<string, ModelCallTarget>;
}
const A = { agents: {}, targets: {} } as Org;
const B = { agents: {}, targets: {} } as Org;
const C = { agents: {}, targets: {} } as Org;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');

const ESTIMATE: OfferEstimateReportOutput = {
  solution: 'Sito su piattaforma pronta.',
  phases: [{ name: 'Sviluppo', daysMin: 2, daysMax: 4, notes: null }],
  dependencies: [],
  risks: [],
  assumptions: [],
  confidence: 'media',
};
const QUALIFICATION: LeadQualificationReportOutput = {
  fit: 'alta',
  need: 'Sito vetrina.',
  context: 'Arrivato a mano.',
  missingInfo: [],
  nextStep: 'preparare_offerta',
  risks: [],
  draft: null,
};

async function seed(target: Org, name: string) {
  const seeded = await seedOwner(db, { organizationName: `Azienda ${name}`, email: `${name}@example.test`, fullName: name });
  target.org = seeded.organizationId;
  target.user = seeded.userId;
  for (const row of await sql`select key, id from agents where organization_id = ${target.org}`) target.agents[row.key as string] = row.id as string;
  const [client] = await sql`insert into clients (organization_id, kind, name, email) values (${target.org}, 'company', 'Rossi', 'amm@rossi.example') returning id`;
  target.client = client?.id as string;
  const budget = await insertModelBudgetVersion(db, {
    organizationId: target.org,
    userId: target.user,
    version: 1,
    monthlyLimitEur: '100.00',
    dailyLimitEur: '50.00',
    perCallLimitEur: '2.00',
    usdEurRate: '0.92',
    alertThresholds: [],
    reason: 'Tetto di prova',
    now: new Date(),
  });
  target.budget = budget.id;
  for (const key of ['cmo', 'cto']) {
    const [entry] = await sql`
      insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
        input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, version, created_by)
      values (${target.org}, ${`voce-${key}`}, 'Modello', 'anthropic_bedrock', 'eu.anthropic.claude-opus-5-5', '{"awsRegion": "eu-west-1"}'::jsonb,
        'standard', true, '5', '25', 'USD', '2026-11-17', '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, 1, ${target.user})
      returning id`;
    const [assignment] = await sql`
      insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
      values (${target.org}, ${target.agents[key] as string}, 1, ${entry?.id as string}, 'medium', ${target.user}) returning id`;
    target.targets[key] = {
      agentId: target.agents[key] as string,
      dataClass: 'confidential',
      assignmentId: assignment?.id as string,
      entryId: entry?.id as string,
      route: 'anthropic_bedrock',
      modelId: 'eu.anthropic.claude-opus-5-5',
      region: 'eu',
      overrideId: null,
      attempt: 1,
    };
  }
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
  await seed(A, 'A');
  await seed(B, 'B');
  await seed(C, 'C');
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const inner = (error as { cause?: unknown }).cause ?? error;
    const { message, constraint_name: constraint } = inner as { message?: string; constraint_name?: string };
    return `${message ?? ''} ${constraint ?? ''}`;
  }
  throw new Error('Nessun errore: era atteso un rifiuto');
}

async function lead(t: Org, createdAt: Date): Promise<string> {
  const [row] = await sql`insert into leads (organization_id, source, received_at, legal_basis, email, created_at)
    values (${t.org}, 'manual', ${createdAt}, 'prova', 'lead@rossi.example', ${createdAt}) returning id`;
  return row?.id as string;
}

async function opportunity(t: Org, fields: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql`insert into opportunities ${sql({ organization_id: t.org, client_id: t.client, title: 'Sito vetrina', stage: 'open', ...fields } as never)} returning id`;
  return row?.id as string;
}

const closedAt = async (id: string): Promise<string | null> => {
  const [row] = await sql`select closed_at from opportunities where id = ${id}`;
  return row?.closed_at ? new Date(row.closed_at as string).toISOString() : null;
};

/** Chiusa «prima della migrazione»: la guardia spenta nella sola transazione, così la data resta nulla. */
async function closedBeforeTracking(t: Org, stage: 'won' | 'lost', fields: Record<string, unknown> = {}): Promise<string> {
  return sql.begin(async (tx) => {
    await tx`alter table opportunities disable trigger opportunities_closed_at_guard`;
    const [row] = await tx`insert into opportunities ${tx({
      organization_id: t.org,
      client_id: t.client,
      title: 'Chiusa prima',
      stage,
      lost_reason: stage === 'lost' ? 'Prezzo' : null,
      ...fields,
    } as never)} returning id`;
    await tx`alter table opportunities enable trigger opportunities_closed_at_guard`;
    return row?.id as string;
  });
}

let versionNumber = 0;
/** Versione in bozza con una riga di lavoro da 1.500 €. */
async function draft(t: Org, opportunityId: string, version = ++versionNumber): Promise<string> {
  return sql.begin(async (tx) => {
    const [row] = await tx`insert into proposals ${tx({
      organization_id: t.org,
      opportunity_id: opportunityId,
      version,
      amount: '1500.00',
      vat_amount: '330.00',
      gross_amount: '1830.00',
      subject: 'Offerta sito',
      body: 'Gentile cliente,\necco la proposta.',
      valid_until: '2099-12-31',
    } as never)} returning id`;
    const id = row?.id as string;
    await tx`insert into proposal_items (organization_id, proposal_id, position, description, quantity, unit, unit_amount, line_amount, kind, line_net_amount, vat_rate)
      values (${t.org}, ${id}, 1, 'Sito vetrina', 1, 'forfait', 1500, 1500, 'work', 1500, 22)`;
    return id;
  });
}

/** Email d'offerta con il consenso in attesa, come la crea l'API (versione in attesa, allegato). */
async function prepareEmail(t: Org, proposalId: string): Promise<string> {
  const loaded = await readProposalForEmail(db, t.org, proposalId);
  if (!loaded) throw new Error('versione non trovata');
  const composed = composeProposalEmail(loaded.content);
  if (!composed.ok) throw new Error('versione non componibile');
  const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n', 'latin1'), randomBytes(32)]);
  const attachment = {
    filename: 'offerta-1-sito-vetrina.pdf',
    contentType: 'application/pdf',
    sizeBytes: pdf.length,
    sha256: createHash('sha256').update(pdf).digest('hex'),
  };
  return sql.begin(async (tx) => {
    const logical = `mail:send:${randomBytes(6).toString('hex')}`;
    const hash = hex();
    const [a] = await tx`insert into approvals ${tx({
      organization_id: t.org,
      logical_action_id: logical,
      idempotency_key: hex(),
      operation_type: 'mail.message.send',
      provider: 'gmail',
      agent_id: t.agents.cmo as string,
      payload: tx.json({ mailbox: 'mail:casella-configurata', to: ['amm@rossi.example'], subject: composed.subject, body: composed.body, attachments: [attachment] }),
      payload_hash: hash,
      risk_level: 'L2',
      policy_version: 1,
      max_cost_cents: 0,
      requested_at: new Date(Date.now() - 50 * HOUR),
      presented_at: new Date(Date.now() - 50 * HOUR),
      presentation: 'urgent', // presentata: fuori dal tetto, non è il caso provato qui
    })} returning id`;
    const approvalId = a?.id as string;
    await tx`update proposals set status = 'pending_approval', approval_request_id = ${approvalId}, payload_hash = ${hash} where id = ${proposalId}`;
    const [e] = await tx`insert into outbound_emails ${tx({
      organization_id: t.org,
      origin: 'proposal',
      agent_key: 'cmo',
      counterparty_kind: 'client',
      client_id: t.client,
      recipient: 'amm@rossi.example',
      subject: composed.subject,
      body: composed.body,
      logical_action_id: logical,
      approval_id: approvalId,
      payload_hash: hash,
      proposal_id: proposalId,
      proposal_content_hash: composed.contentHash,
      created_by: t.user,
    } as never)} returning id`;
    await tx`insert into outbound_email_attachments ${tx({
      organization_id: t.org,
      outbound_email_id: e?.id as string,
      filename: attachment.filename,
      content_type: attachment.contentType,
      size_bytes: attachment.sizeBytes,
      sha256: attachment.sha256,
      content: pdf,
    } as never)}`;
    return approvalId;
  });
}

/** Chiamata al modello partita con la prenotazione e, se indicato, chiusa con il costo in euro. */
async function call(t: Org, key: string, task: string, reserved: string, cost: string | null, status: 'completed' | 'failed' = 'completed'): Promise<string> {
  const startedAt = new Date(Date.now() - 2 * HOUR);
  const id = await recordStartedModelCall(db, {
    organizationId: t.org,
    agentKey: key,
    taskKey: task,
    target: t.targets[key] as ModelCallTarget,
    now: startedAt,
    reservation: { budgetVersionId: t.budget, reservedEur: reserved },
  });
  if (cost !== null) {
    const usage = { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0, estimatedCost: '0.0100', currency: 'USD' as const };
    await finishModelCall(db, {
      organizationId: t.org,
      callId: id,
      startedAt,
      finishedAt: new Date(startedAt.getTime() + 1000),
      outcome: status === 'completed' ? { status: 'completed', usage } : { status: 'failed', errorCode: 'TIMEOUT', usage: null },
      costEur: cost,
    });
  }
  return id;
}

interface ReportOptions {
  subject: Record<string, string>;
  requestedAt: Date;
  finishedAt: Date;
  calls: string[];
  status?: 'completed' | 'failed' | 'queued';
  origin?: 'manual';
}

/** Rapporto sulla trattativa o sul lead: in coda, oppure preso in carico e finito con le chiamate indicate. */
async function report(t: Org, key: 'cmo' | 'cto', task: string, options: ReportOptions): Promise<string> {
  const [row] = await sql`insert into agent_reports ${sql({
    organization_id: t.org,
    agent_id: t.agents[key] as string,
    task_key: task,
    requested_by: t.user,
    requested_at: options.requestedAt,
    ...options.subject,
  } as never)} returning id`;
  const id = row?.id as string;
  if (options.status === 'queued') return id;
  const input = task === 'cto.offer_estimate' ? { schemaVersion: 2, offer: null } : { x: 1 };
  const startedAt = new Date(options.requestedAt.getTime() + 1000);
  await sql`update agent_reports set ${sql({
    status: 'running',
    started_at: startedAt,
    lease_until: new Date(options.finishedAt.getTime() + HOUR),
    input: sql.json(input),
    input_hash: payloadHash(input),
  } as never)} where id = ${id}`;
  if (options.status === 'failed') {
    await sql`update agent_reports set ${sql({
      status: 'failed',
      outcome_code: 'LEASE_EXPIRED',
      finished_at: options.finishedAt,
      lease_until: null,
      model_call_ids: options.calls,
    } as never)} where id = ${id}`;
    return id;
  }
  const output = task === 'cto.offer_estimate' ? ESTIMATE : QUALIFICATION;
  const checks = task === 'cto.offer_estimate' ? checkOfferEstimate(ESTIMATE, { offer: null }) : checkLeadQualification(QUALIFICATION, input);
  await sql`update agent_reports set ${sql({
    status: 'completed',
    finished_at: options.finishedAt,
    lease_until: null,
    output: sql.json(output as never),
    output_checks: sql.json(checks as never),
    model_call_ids: options.calls,
    model_entry_id: t.targets[key]?.entryId as string,
    region: 'eu',
    forced: false,
    estimated_cost: '0.0100',
    currency: 'USD',
  } as never)} where id = ${id}`;
  return id;
}

const read = (t: Org, opportunityId: string) =>
  db.transaction((tx) => readOpportunityOutcomeIn(tx, { organizationId: t.org, opportunityId, now: new Date() }), OUTCOME_READ_TRANSACTION);
const summary = (t: Org, year?: number, page = { limit: 50, offset: 0 }) =>
  db.transaction((tx) => readOpportunityOutcomeSummaryIn(tx, { organizationId: t.org, year, ...page, now: new Date() }), OUTCOME_READ_TRANSACTION);

describe('data di chiusura (migrazione 0038)', () => {
  it('la scrive il database: ora della transazione all’ingresso in won o lost, ferma finché resta chiusa', async () => {
    const id = await opportunity(A);
    expect(await closedAt(id)).toBeNull();
    await sql`update opportunities set stage = 'proposal' where id = ${id}`;
    expect(await closedAt(id)).toBeNull();
    const now = await sql.begin(async (tx) => {
      await tx`update opportunities set stage = 'won' where id = ${id}`;
      const [row] = await tx`select now() as now`;
      return new Date(row?.now as string).toISOString();
    });
    expect(await closedAt(id)).toBe(now);
    // altri cambi, e anche una data scritta a mano, non la toccano
    await sql`update opportunities set title = 'Sito vetrina 2', closed_at = '2020-01-01T00:00:00Z' where id = ${id}`;
    expect(await closedAt(id)).toBe(now);
    await sql`update opportunities set closed_at = null where id = ${id}`;
    expect(await closedAt(id)).toBe(now);
    // da vinta a persa resta la data della prima chiusura
    await sql`update opportunities set stage = 'lost', lost_reason = 'Ripensamento' where id = ${id}`;
    expect(await closedAt(id)).toBe(now);
    // riaperta (l'API non lo fa, il database resta coerente): torna nulla
    await sql`update opportunities set stage = 'open', lost_reason = null where id = ${id}`;
    expect(await closedAt(id)).toBeNull();
  });

  it('su una trattativa aperta non si scrive: la guardia la azzera', async () => {
    const id = await opportunity(A, { closed_at: new Date('2026-01-01T00:00:00Z') });
    expect(await closedAt(id)).toBeNull();
    await sql`update opportunities set closed_at = now() where id = ${id}`;
    expect(await closedAt(id)).toBeNull();
    // nata già chiusa: la data è quella dell'inserimento, non quella scritta
    const lost = await opportunity(A, { stage: 'lost', lost_reason: 'Prezzo', closed_at: new Date('2020-01-01T00:00:00Z') });
    expect(await closedAt(lost)).not.toBe('2020-01-01T00:00:00.000Z');
    expect(await closedAt(lost)).not.toBeNull();
  });

  it('vincolo: data solo per una trattativa vinta o persa (anche senza la guardia)', async () => {
    const id = await opportunity(A);
    const message = await rejection(
      sql.begin(async (tx) => {
        await tx`alter table opportunities disable trigger opportunities_closed_at_guard`;
        await tx`update opportunities set closed_at = now() where id = ${id}`;
      }),
    );
    expect(message).toMatch(/opportunities_closed_at_ck/);
    // la transazione è stata annullata: la guardia è di nuovo attiva
    await sql`update opportunities set closed_at = now() where id = ${id}`;
    expect(await closedAt(id)).toBeNull();
  });

  it('le chiusure di prima restano senza data, anche dopo altri cambi', async () => {
    const id = await closedBeforeTracking(A, 'won');
    expect(await closedAt(id)).toBeNull();
    await sql`update opportunities set title = 'Ancora senza data', closed_at = now() where id = ${id}`;
    expect(await closedAt(id)).toBeNull();
  });
});

describe('consuntivo di una trattativa', () => {
  let opportunityId = '';
  let leadId = '';
  let leadAt: Date;
  let qualificationId = '';
  let estimateId = '';
  let firstVersion = '';
  let sentAt: Date;

  beforeAll(async () => {
    leadAt = new Date(Date.now() - 10 * DAY);
    leadId = await lead(A, leadAt);
    opportunityId = await opportunity(A, { lead_id: leadId, created_at: new Date(leadAt.getTime() + DAY) });
    // qualificazione del lead dopo 12 ore, con una chiamata da 0,045 €
    const qualificationCall = await call(A, 'cmo', 'cmo.lead_qualification', '0.10', '0.0450');
    qualificationId = await report(A, 'cmo', 'cmo.lead_qualification', {
      subject: { lead_id: leadId },
      requestedAt: new Date(leadAt.getTime() + 11 * HOUR),
      finishedAt: new Date(leadAt.getTime() + 12 * HOUR),
      calls: [qualificationCall],
    });
    // stima del CTO con due chiamate (una fallita con il costo addebitato) e una stima finita male con la prenotazione aperta
    const estimateCalls = [await call(A, 'cto', 'cto.offer_estimate', '0.20', '0.0100', 'failed'), await call(A, 'cto', 'cto.offer_estimate', '0.30', '0.1200')];
    estimateId = await report(A, 'cto', 'cto.offer_estimate', {
      subject: { opportunity_id: opportunityId },
      requestedAt: new Date(leadAt.getTime() + 2 * DAY),
      finishedAt: new Date(leadAt.getTime() + 2 * DAY + HOUR),
      calls: estimateCalls,
    });
    const open = await call(A, 'cto', 'cto.offer_estimate', '0.30', null);
    await report(A, 'cto', 'cto.offer_estimate', {
      subject: { opportunity_id: opportunityId },
      requestedAt: new Date(leadAt.getTime() + 3 * DAY),
      finishedAt: new Date(leadAt.getTime() + 3 * DAY + HOUR),
      calls: [open],
      status: 'failed',
    });
    // un rapporto di un'altra trattativa non conta
    const other = await opportunity(A);
    await report(A, 'cto', 'cto.offer_estimate', {
      subject: { opportunity_id: other },
      requestedAt: new Date(leadAt.getTime() + 3 * DAY),
      finishedAt: new Date(leadAt.getTime() + 3 * DAY + HOUR),
      calls: [await call(A, 'cto', 'cto.offer_estimate', '0.50', '0.5000')],
    });
    await insertInternalCostVersion(db, {
      organizationId: A.org,
      userId: A.user,
      version: 1,
      dailyCost: '300',
      currency: 'EUR',
      marginThresholdPercent: '25',
      reason: 'Costo medio',
      now: new Date(),
    });
    // v1 inviata a mano; v2 preparata per l'invio con il consenso, poi rifiutato
    firstVersion = await draft(A, opportunityId, 1);
    sentAt = new Date(leadAt.getTime() + 4 * DAY);
    await sql`update proposals set status = 'sent', sent_at = ${sentAt} where id = ${firstVersion}`;
    const second = await draft(A, opportunityId, 2);
    const approvalId = await prepareEmail(A, second);
    await sql`update approvals set status = 'REJECTED', version = 2, decided_by = ${A.user}, decided_at = now(), decision_reason = 'No'
      where id = ${approvalId}`;
  });

  it('percorso, tempi, costi per compito, interventi e margine previsto della versione inviata più recente', async () => {
    const outcome = await read(A, opportunityId);
    expect(outcome).not.toBeNull();
    if (!outcome) return;
    expect(outcome.stage).toBe('open');
    expect(outcome.path).toMatchObject({
      leadArrivedAt: leadAt.toISOString(),
      opportunityCreatedAt: new Date(leadAt.getTime() + DAY).toISOString(),
      firstQualification: { reportId: qualificationId, at: new Date(leadAt.getTime() + 12 * HOUR).toISOString() },
      firstEstimate: { reportId: estimateId },
      firstDraft: null,
      firstReview: null,
      firstAssessment: null,
      firstSent: { proposalId: firstVersion, version: 1, at: sentAt.toISOString() },
      closed: null,
    });
    expect(outcome.path.versions.map((v) => [v.version, v.status, v.sentAt !== null])).toEqual([
      [1, 'sent', true],
      [2, 'draft', false],
    ]);
    expect(outcome.durations).toEqual({
      qualification: { value: { hours: '12.0', days: '0.5' }, reason: null },
      toFirstSend: { value: { hours: '96.0', days: '4.0' }, reason: null, from: 'lead' },
      sendToClose: { value: null, reason: 'NOT_CLOSED' },
    });
    expect(outcome.agentCosts.tasks).toEqual([
      { taskKey: 'cmo.lead_qualification', reports: 1, calls: 1, chargedEur: '0.0450', reservedEur: '0.0000', interruptedCalls: 0, interruptedEur: '0.0000' },
      { taskKey: 'cto.offer_estimate', reports: 2, calls: 3, chargedEur: '0.1300', reservedEur: '0.3000', interruptedCalls: 0, interruptedEur: '0.0000' },
    ]);
    expect(outcome.agentCosts.total).toEqual({ reports: 3, calls: 4, chargedEur: '0.1750', reservedEur: '0.3000', interruptedCalls: 0, interruptedEur: '0.0000' });
    expect(outcome.interventions).toEqual({
      versionsCreated: 2,
      approvalsApproved: 0,
      approvalsRejected: 1,
      approvalsRevoked: 0,
      manualReports: 3,
      total: 6,
    });
    // stessi numeri di `GET /opportunities/{id}/margin` per la v1
    const margin = await db.transaction((tx) => readOpportunityMarginIn(tx, { organizationId: A.org, opportunityId, now: new Date() }), OUTCOME_READ_TRANSACTION);
    const v1 = margin?.response.versions.find((v) => v.version === 1);
    expect(outcome.expectedMargin).toEqual({
      version: { proposalId: firstVersion, version: 1 },
      reasons: [],
      value: {
        total: v1?.total,
        currency: 'EUR',
        basis: 'work_items',
        marginMin: v1?.marginMin,
        marginMax: v1?.marginMax,
        marginMinPercent: v1?.marginMinPercent,
        marginMaxPercent: v1?.marginMaxPercent,
        belowThreshold: v1?.belowThreshold,
      },
    });
    // 1.500 − 4 × 300 = 300 (20%); 1.500 − 2 × 300 = 900 (60%)
    expect(outcome.expectedMargin.value).toMatchObject({ marginMin: '300.00', marginMax: '900.00' });
    expect(outcome.actualMargin).toEqual({ value: null, reason: 'ACTUALS_NOT_TRACKED' });
    expect(outcome.basis.codes).toContain('MAIL_TRIAGE_EXCLUDED');
    expect(outcome.basis.codes).not.toContain('CLOSED_AT_BEFORE_TRACKING');
  });

  it('alla chiusura: data e tempo dal primo invio', async () => {
    await sql`update opportunities set stage = 'won' where id = ${opportunityId}`;
    const outcome = await read(A, opportunityId);
    const at = await closedAt(opportunityId);
    expect(outcome?.path.closed).toEqual({ stage: 'won', at });
    expect(outcome?.durations.sendToClose.reason).toBeNull();
    expect(outcome?.durations.sendToClose.value).not.toBeNull();
  });

  it('senza lead, senza invio, chiusa senza data: i motivi', async () => {
    const id = await closedBeforeTracking(A, 'lost');
    const outcome = await read(A, id);
    expect(outcome?.path.closed).toEqual({ stage: 'lost', at: null });
    expect(outcome?.durations.qualification.reason).toBe('NO_LEAD');
    expect(outcome?.durations.toFirstSend).toEqual({ value: null, reason: 'NOT_SENT', from: 'opportunity' });
    expect(outcome?.expectedMargin).toEqual({ version: null, reasons: ['NOT_SENT'], value: null });
    expect(outcome?.agentCosts).toEqual({ tasks: [], total: { reports: 0, calls: 0, chargedEur: '0.0000', reservedEur: '0.0000', interruptedCalls: 0, interruptedEur: '0.0000' } });
    expect(outcome?.interventions.total).toBe(0);
    expect(outcome?.basis.codes).toContain('CLOSED_AT_BEFORE_TRACKING');
  });

  it('margine della versione inviata non calcolato: i motivi del margine', async () => {
    const id = await opportunity(B);
    const version = await draft(B, id, 1);
    await sql`update proposals set status = 'sent', sent_at = now() where id = ${version}`;
    const outcome = await read(B, id);
    expect(outcome?.expectedMargin).toEqual({ version: { proposalId: version, version: 1 }, reasons: ['COST_NOT_SET', 'ESTIMATE_MISSING'], value: null });
  });

  it('altra azienda o inesistente ⇒ null', async () => {
    expect(await read(B, opportunityId)).toBeNull();
    expect(await read(A, randomUUID())).toBeNull();
  });
});

describe('indicatori dell’anno', () => {
  it('chiuse nell’anno a Roma; senza data contate a parte; sotto i tre casi nessuna media', async () => {
    const year = Number(romeDate(new Date()).slice(0, 4));
    const won = await opportunity(C, { title: 'Vinta' });
    await sql`update opportunities set stage = 'won' where id = ${won}`;
    await closedBeforeTracking(C, 'won');
    await closedBeforeTracking(C, 'lost');
    // chiusa alle 00:30 del primo gennaio a Roma (23:30 UTC del 31 dicembre): conta nell'anno nuovo
    await closedBeforeTracking(C, 'lost', { closed_at: new Date(`${year - 2}-12-31T23:30:00Z`), title: 'Capodanno' });
    const first = await summary(C);
    expect(first).toMatchObject({ year, currentYear: year, minSample: 3, closed: 1, won: 1, lost: 0, total: 1 });
    expect(first.closedWithoutDate).toEqual({ total: 2, won: 1, lost: 1 });
    expect(first.indicators.conversion).toEqual({ value: null, reason: 'INSUFFICIENT_DATA', sample: 1 });
    expect(first.items.map((item) => item.opportunityId)).toEqual([won]);
    expect(first.basis.codes).toContain('CLOSED_AT_BEFORE_TRACKING');

    const boundary = await summary(C, year - 1);
    expect(boundary.items.map((item) => item.title)).toEqual(['Capodanno']);
    expect((await summary(C, year - 2)).closed).toBe(0);

    // tre chiuse: le quote si calcolano
    for (const title of ['Persa 1', 'Persa 2']) {
      const id = await opportunity(C, { title });
      await sql`update opportunities set stage = 'lost', lost_reason = 'Prezzo' where id = ${id}`;
    }
    const second = await summary(C, year);
    expect(second).toMatchObject({ closed: 3, won: 1, lost: 2 });
    expect(second.indicators.conversion).toEqual({ value: '33.3', reason: null, sample: 3 });
    expect(second.indicators.costPerWon).toMatchObject({ value: '0.0000', reason: null, chargedEur: '0.0000' });
    expect(second.indicators.qualificationTime).toMatchObject({ value: null, reason: 'INSUFFICIENT_DATA', sample: 0 });
    expect(second.indicators.wonMarginMin).toMatchObject({ value: null, reason: 'INSUFFICIENT_DATA', sample: 0 });
    // pagine dell'elenco, dalla chiusura più recente
    const page = await summary(C, year, { limit: 2, offset: 2 });
    expect(page.total).toBe(3);
    expect(page.items.map((item) => item.title)).toEqual(['Vinta']);
  });

  it('isolamento: solo le trattative dell’azienda', async () => {
    const year = Number(romeDate(new Date()).slice(0, 4));
    const result = await summary(A, year);
    for (const item of result.items) expect((await read(A, item.opportunityId))?.opportunityId).toBe(item.opportunityId);
    expect(result.items.every((item) => item.title !== 'Capodanno')).toBe(true);
  });
});
