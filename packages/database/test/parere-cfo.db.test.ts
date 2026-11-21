import { randomUUID } from 'node:crypto';
import { checkOfferEstimate, checkOfferReview, type OfferEstimateReportOutput, type OfferReviewReportOutput } from '@iconweave/contracts';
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
  readOfferReviewFacts,
  readOpportunityMarginIn,
  recordDeniedModelCall,
  requestAgentReport,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Parere del CFO sull'offerta (migrazione 0033) su PostgreSQL reale: la trattativa come soggetto del parere (obbligatoria,
// della stessa azienda, una alla volta, mai pianificato, controlli obbligatori al completamento), la richiesta che vuole il
// margine dell'ultima versione calcolato, e i dati inviati: i numeri del margine dalla stessa funzione dell'API, i
// pagamenti del cliente in soli conteggi e somme, mai nomi, email, telefoni o partite IVA.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agents: {} as Record<string, string> };
const B = { org: '', user: '', agents: {} as Record<string, string> };
type Owner = typeof A;
const TASK = 'cfo.offer_review';
const INPUT = { schemaVersion: 1 };
const OUTPUT: OfferReviewReportOutput = {
  summary: 'Margine sotto la soglia.',
  assessment: 'rilievi',
  findings: [{ topic: 'margine', severity: 'attenzione', text: 'Margine minimo basso.' }],
  questions: [],
  suggestions: [],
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
    agent_id: owner.agents.cfo as string,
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
async function completedEstimate(owner: Owner, opportunityId: string): Promise<string> {
  const [row] = await sql`insert into agent_reports ${sql({
    organization_id: owner.org,
    agent_id: owner.agents.cto as string,
    task_key: 'cto.offer_estimate',
    requested_by: owner.user,
    requested_at: new Date(Date.now() - 60_000),
    opportunity_id: opportunityId,
  } as never)} returning id`;
  const id = row?.id as string;
  await set(id, running());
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

describe('parere con la trattativa (vincoli)', () => {
  afterEach(closeActive);

  it('trattativa obbligatoria per il parere; dell’agente cfo; della stessa azienda', async () => {
    expect(await rejection(queued(A))).toMatch(/agent_reports_subject_ck/);
    const op = await opportunity(A);
    expect(await rejection(queued(A, { agent_id: A.agents.cto, opportunity_id: op }))).toMatch(/non è dell'agente cto/);
    const opB = await opportunity(B);
    expect(await rejection(queued(A, { opportunity_id: opB }))).toMatch(/agent_reports_opportunity_id_fkey/);
    // Il vecchio commento ai numeri del cruscotto resta senza trattativa.
    expect(await rejection(queued(A, { task_key: 'cfo.commentary', opportunity_id: op, period_year: 2026 }))).toMatch(/agent_reports_subject_ck/);
  });

  it('un parere in corso per trattativa, indipendente dalla stima del CTO; mai pianificato; trattativa immutabile', async () => {
    const op = await opportunity(A);
    const id = await queued(A, { opportunity_id: op });
    expect(await rejection(queued(A, { opportunity_id: op }))).toMatch(/agent_reports_active_opportunity_uq/);
    await queued(A, { agent_id: A.agents.cto, task_key: 'cto.offer_estimate', opportunity_id: op });
    const other = await opportunity(A);
    await queued(A, { opportunity_id: other });
    expect(await rejection(set(id, { ...running(), opportunity_id: other }))).toMatch(/l'identità del rapporto non cambia/);
    const third = await opportunity(A);
    const withoutGuard = await rejection(
      sql.begin(async (tx) => {
        await tx`alter table agent_reports disable trigger agent_reports_guard`;
        await tx`insert into agent_reports ${tx({
          organization_id: A.org,
          agent_id: A.agents.cfo as string,
          task_key: TASK,
          requested_by: A.user,
          opportunity_id: third,
          origin: 'scheduled',
          scheduled_for: '2026-11-20',
        } as never)}`;
      }),
    );
    expect(withoutGuard).toMatch(/agent_reports_subject_origin_ck/);
  });

  it('esito dei controlli obbligatorio per il parere completato', async () => {
    const op = await opportunity(A);
    const id = await queued(A, { opportunity_id: op });
    await set(id, running());
    expect(await rejection(complete(A, id, 'cfo', TASK, OUTPUT, null))).toMatch(/agent_reports_output_checks_ck/);
    await complete(A, id, 'cfo', TASK, OUTPUT, checkOfferReview(OUTPUT, INPUT));
  });
});

describe('richiesta del parere', () => {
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
    // Nessuna versione, poi una versione senza costo né stima: il margine non c'è.
    expect(await code(request(op))).toBe('AGENT_REPORT_SUBJECT_MARGIN_NOT_AVAILABLE');
    await version(B, op, 1);
    expect(await code(request(op))).toBe('AGENT_REPORT_SUBJECT_MARGIN_NOT_AVAILABLE');
    await cost(B);
    expect(await code(request(op))).toBe('AGENT_REPORT_SUBJECT_MARGIN_NOT_AVAILABLE');
    await completedEstimate(B, op);
    const first = await request(op);
    expect(first).toMatchObject({ status: 'queued', taskKey: TASK, opportunityId: op });
    expect(await request(op).catch((error: unknown) => error)).toMatchObject({ code: 'AGENT_REPORT_PENDING', reportId: first.id });
  });
});

describe('dati del parere inviati al CFO', () => {
  it('margine dalla stessa funzione dell’API, pagamenti del cliente in soli numeri, nessun dato personale', async () => {
    const now = new Date('2026-11-20T09:00:00Z');
    const clientA = await client(A, {
      name: 'Zefiro Logistica Srl',
      email: 'amministrazione@zefiro.it',
      phone: '+39 081 5551234',
      vat_number: '01234567890',
      address: 'Via Pagatore 1, Napoli',
    });
    const op = await opportunity(A, { client_id: clientA, estimated_value: '9000', expected_close_date: '2026-12-31', currency: 'EUR' });
    await version(A, op, 1, { work: '5000.00' });
    await version(A, op, 2);
    await completedEstimate(A, op);
    await cost(A);

    // Fatture del cliente: due con rate scadute non pagate, una con la rata in scadenza oggi (non scaduta), una pagata,
    // una nota di credito, una rimossa; un'altra fattura di un altro cliente non conta.
    const invoice = async (number: string, issueDate: string, fields: Record<string, unknown> = {}) => {
      const [row] = await sql`insert into invoices ${sql({
        organization_id: A.org,
        direction: 'issued',
        client_id: clientA,
        fic_document_id: `d-${number}`,
        number,
        issue_date: issueDate,
        net_amount: '100.00',
        vat_amount: '22.00',
        total_amount: '122.00',
        source_hash: 'h',
        ...fields,
      } as never)} returning id`;
      return row?.id as string;
    };
    const payment = (invoiceId: string, ficId: string, dueDate: string, amount: string, status = 'not_paid', removed = false) =>
      sql`insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, paid_on, removed_at, source_hash)
        values (${A.org}, ${invoiceId}, ${ficId}, ${dueDate}, ${amount}, ${status}, ${status === 'paid' ? '2026-10-01' : null}, ${removed ? new Date() : null}, 'h')`;
    const i1 = await invoice('10', '2026-09-01');
    await payment(i1, 'p1', '2026-10-01', '500.00');
    await payment(i1, 'p2', '2026-11-01', '330.50');
    const i2 = await invoice('11', '2026-10-01');
    await payment(i2, 'p3', '2026-10-15', '1000.00');
    await payment(i2, 'p4', '2026-11-20', '999.00');
    await payment(i2, 'p5', '2026-09-15', '50.00', 'paid');
    await payment(i2, 'p6', '2026-09-15', '70.00', 'not_paid', true);
    const nc = await invoice('12/NC', '2026-10-05', { document_type: 'credit_note' });
    await payment(nc, 'p7', '2026-10-10', '40.00');
    await invoice('3', '2025-06-01');
    const other = await client(A, { name: 'Altro Srl' });
    const io = await invoice('99', '2026-10-01', { client_id: other });
    await payment(io, 'p8', '2026-10-01', '5000.00');

    const facts = await readOfferReviewFacts(db, { organizationId: A.org, opportunityId: op, now });
    const text = JSON.stringify(facts);
    for (const secret of ['Zefiro', 'zefiro', 'amministrazione@', '5551234', '01234567890', 'Pagatore', 'laura@', '1112223', 'Cliente Srl', clientA]) {
      expect(text).not.toContain(secret);
    }

    // Il margine è quello dell'API, per costruzione.
    const margin = await db.transaction((tx) => readOpportunityMarginIn(tx, { organizationId: A.org, opportunityId: op, now }), {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
    const latest = margin?.response.versions[0];
    expect(latest?.version).toBe(2);
    expect(facts.margin).toEqual({
      basis: 'work_items',
      workTotal: latest?.workTotal,
      productTotal: latest?.productTotal,
      daysMin: '12.0',
      daysMax: '18.5',
      costMin: margin?.response.estimatedCost?.min,
      costMax: margin?.response.estimatedCost?.max,
      marginMin: latest?.marginMin,
      marginMax: latest?.marginMax,
      marginMinPercent: latest?.marginMinPercent?.value,
      marginMaxPercent: latest?.marginMaxPercent?.value,
      thresholdPercent: '25.00',
      belowThreshold: latest?.belowThreshold,
      dailyCost: '350.00',
      costVersion: 1,
    });
    expect(facts.margin).toMatchObject({ workTotal: '7500.00', productTotal: '160.00', costMin: '4200.00', costMax: '6475.00', marginMin: '1025.00', belowThreshold: true });

    expect(facts.opportunity).toEqual({ title: 'Negozio online', stage: 'open', currency: 'EUR', expectedCloseDate: '2026-12-31', estimatedValue: '9000.00' });
    expect(facts.offer).toEqual({
      version: 2,
      status: 'draft',
      total: '7660.00',
      vatAmount: '0.00',
      grossAmount: '7660.00',
      currency: 'EUR',
      validUntil: '2026-12-15',
      items: [
        {
          code: 'WEB-ECOM',
          description: 'Negozio online, info [numero omesso]',
          kind: 'work',
          quantity: '1.00',
          unit: 'forfait',
          unitAmount: '7500.00',
          lineAmount: '7500.00',
          discountPercent: '0.00',
          lineNetAmount: '7500.00',
          vatRate: '0',
          vatNature: 'N2.2',
        },
        {
          code: 'HOST',
          description: 'Hosting annuale',
          kind: 'product',
          quantity: '1.00',
          unit: 'anno',
          unitAmount: '160.00',
          lineAmount: '160.00',
          discountPercent: '0.00',
          lineNetAmount: '160.00',
          vatRate: '0',
          vatNature: 'N2.2',
        },
      ],
    });
    expect(facts.previousVersions).toBe(1);
    expect(facts.estimate).toMatchObject({
      solution: ESTIMATE.solution,
      phases: [
        { name: 'Analisi', daysMin: 2, daysMax: 3 },
        { name: 'Sviluppo', daysMin: 10, daysMax: 15.5 },
      ],
      confidence: 'media',
      warnings: [],
    });
    // Scadute: p1 (50 giorni), p2 e p3; non p4 (scade oggi), p5 (pagata), p6 (rimossa), la nota di credito né l'altro cliente.
    expect(facts.client).toEqual({
      overdueInstallments: 3,
      overdueInvoices: 2,
      overdueAmount: '1830.50',
      maxDaysLate: 50,
      invoicesLast12Months: 2,
    });
    expect(facts.today).toBe('2026-11-20');
  });

  it('trattativa chiusa, di un’altra azienda o senza margine: nessun dato, con il motivo', async () => {
    const lost = await opportunity(A, { stage: 'lost', lost_reason: 'Prezzo' });
    await expect(readOfferReviewFacts(db, { organizationId: A.org, opportunityId: lost, now: new Date() })).rejects.toBeInstanceOf(OfferReviewSubjectClosed);
    const opB = await opportunity(B);
    await expect(readOfferReviewFacts(db, { organizationId: A.org, opportunityId: opB, now: new Date() })).rejects.toBeInstanceOf(OfferReviewSubjectMissing);

    const empty = await opportunity(A);
    const none = await readOfferReviewFacts(db, { organizationId: A.org, opportunityId: empty, now: new Date() }).catch((error: unknown) => error);
    expect(none).toBeInstanceOf(OfferReviewMarginNotAvailable);
    expect((none as OfferReviewMarginNotAvailable).state).toEqual({ available: false, version: null, reasons: expect.arrayContaining(['ESTIMATE_MISSING']) });

    // Ultima versione con una riga senza tipo: il motivo della versione.
    const unknownKind = await opportunity(A);
    await completedEstimate(A, unknownKind);
    await sql.begin(async (tx) => {
      const [row] = await tx`insert into proposals (organization_id, opportunity_id, version, amount) values (${A.org}, ${unknownKind}, 1, '100.00') returning id`;
      await tx`set local session_replication_role = replica`;
      await tx`insert into proposal_items (organization_id, proposal_id, position, code, description, quantity, unit, unit_amount, line_amount, kind, line_net_amount)
        values (${A.org}, ${row?.id as string}, 1, null, 'Riga vecchia', '1', 'forfait', '100.00', '100.00', null, '100.00')`;
    });
    const unknown = await readOfferReviewFacts(db, { organizationId: A.org, opportunityId: unknownKind, now: new Date() }).catch((error: unknown) => error);
    expect((unknown as OfferReviewMarginNotAvailable).state).toEqual({ available: false, version: 1, reasons: ['ITEM_KIND_UNKNOWN'] });
  });
});
