import { randomUUID } from 'node:crypto';
import {
  type CfoCommentaryOutput,
  cfoCommentaryFactsFromDashboard,
  cfoCommentaryFactsSchema,
  checkCfoCommentary,
} from '@iconweave/contracts';
import { addDays, payloadHash, romeDate } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  AgentReportError,
  createDatabase,
  type Database,
  loadFinanceDashboard,
  readCfoCommentaryFacts,
  recordDeniedModelCall,
  requestAgentReport,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Commento del CFO ai numeri del cruscotto (migrazione 0040) su PostgreSQL reale: l'anno è obbligatorio per il compito e
// vietato per gli altri, solo a mano, immutabile; un solo commento in corso per azienda qualunque sia l'anno; i controlli
// sono obbligatori al completamento. I dati sono quelli del cruscotto dello stesso anno, senza nomi né identificativi.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agents: {} as Record<string, string> };
const B = { org: '', user: '', agents: {} as Record<string, string> };
type Owner = typeof A;
const TASK = 'cfo.commentary';
const NOW = new Date(Math.floor(Date.now() / 1000) * 1000);
const TODAY = romeDate(NOW);
const YEAR = Number(TODAY.slice(0, 4));
const noSend = async () => undefined;

/** Testi riconoscibili che non devono mai uscire nei dati. */
const SECRET = {
  clientName: 'Rossi Costruzioni Riconoscibili',
  clientEmail: 'mario.rossi@cliente-riconoscibile.it',
  supplierName: 'Fornitore Bianchi Riconoscibile',
  vat: '01234567891',
  invoiceNumber: 'FATT-RICONOSCIBILE-77',
  opportunity: 'Trattativa segreta Riconoscibile',
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(db, { organizationName: `Commento ${name}`, email: `commento-${name}@example.test`, fullName: name });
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

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AgentReportError) return error.code;
    throw error;
  }
  throw new Error('Nessun errore');
}

async function queued(owner: Owner, fields: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql`insert into agent_reports ${sql({
    organization_id: owner.org,
    agent_id: owner.agents.cfo as string,
    task_key: TASK,
    requested_by: owner.user,
    requested_at: new Date(Date.now() - 60_000),
    period_year: YEAR,
    ...fields,
  } as never)} returning id`;
  return row?.id as string;
}

async function closeActive(): Promise<void> {
  await sql`update agent_reports set status = 'failed', outcome_code = 'QUEUE_EXPIRED', finished_at = now() + interval '1 second'
    where organization_id in (${A.org}, ${B.org}) and status = 'queued'`;
  await sql`update agent_reports set status = 'failed', outcome_code = 'TIMEOUT', lease_until = null,
      finished_at = greatest(now(), started_at) + interval '1 second'
    where organization_id in (${A.org}, ${B.org}) and status = 'running'`;
}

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

describe('migrazione 0040: anno del rapporto', () => {
  afterEach(closeActive);

  it('obbligatorio per il commento, vietato per gli altri, tra il 2000 e il 2099, solo a mano', async () => {
    expect(await rejection(queued(A, { period_year: null }))).toMatch(/agent_reports_period_year_ck/);
    for (const year of [1999, 2100]) expect(await rejection(queued(A, { period_year: year }))).toMatch(/agent_reports_period_year_ck/);
    expect(await rejection(queued(A, { agent_id: A.agents.ceo, task_key: 'ceo.briefing', period_year: YEAR }))).toMatch(
      /agent_reports_period_year_ck/,
    );
    // Pianificato: lo ferma prima il guardiano (nessuna pianificazione del compito può esistere), poi il vincolo.
    expect(await rejection(queued(A, { origin: 'scheduled', scheduled_for: TODAY }))).toMatch(/pianificazione accesa|agent_reports_period_year_ck/);
    const id = await queued(A, { period_year: 2000 });
    const [row] = await sql`select period_year, origin from agent_reports where id = ${id}`;
    expect(row).toEqual({ period_year: 2000, origin: 'manual' });
  });

  it('un solo commento in corso per azienda, qualunque sia l’anno; l’altra azienda no', async () => {
    await queued(A, { period_year: YEAR });
    expect(await rejection(queued(A, { period_year: YEAR - 1 }))).toMatch(/agent_reports_active_uq/);
    await queued(B, { period_year: YEAR - 1 });
  });

  it('l’anno non cambia (guardiano) passando a running', async () => {
    const id = await queued(A);
    const input = { schemaVersion: 1 };
    expect(
      await rejection(sql`update agent_reports set ${sql({
        status: 'running',
        started_at: new Date(),
        lease_until: new Date(Date.now() + 60_000),
        input: sql.json(input),
        input_hash: payloadHash(input),
        period_year: YEAR - 1,
      } as never)} where id = ${id}`),
    ).toMatch(/identità del rapporto/);
  });

  it('l’indice per l’ultimo commento di un anno esiste ed è parziale', async () => {
    const [index] = await sql`select indexdef from pg_indexes where indexname = 'agent_reports_period_idx'`;
    expect(index?.indexdef).toMatch(/\(organization_id, task_key, period_year, requested_at DESC, id DESC\)/);
    expect(index?.indexdef).toMatch(/WHERE \(period_year IS NOT NULL\)/);
  });

  it('i controlli sono obbligatori al completamento', async () => {
    const row = await requestAgentReport(db, noSend, { organizationId: B.org, userId: B.user, taskKey: TASK, now: NOW, periodYear: YEAR });
    expect(row).toMatchObject({ taskKey: TASK, origin: 'manual', status: 'queued', periodYear: YEAR });
    const facts = await readCfoCommentaryFacts(db, { organizationId: B.org, now: NOW, year: YEAR });
    await sql`update agent_reports set ${sql({
      status: 'running',
      started_at: new Date(),
      lease_until: new Date(Date.now() + 60_000),
      input: sql.json(facts as never),
      input_hash: payloadHash(facts as never),
    } as never)} where id = ${row.id}`;
    const call = await recordDeniedModelCall(db, {
      organizationId: B.org,
      agentKey: 'cfo',
      taskKey: TASK,
      denyCode: 'MODEL_NOT_ASSIGNED',
      agentId: B.agents.cfo as string,
      now: new Date(),
    });
    const entry = await modelEntry(B);
    const output: CfoCommentaryOutput = {
      summary: 'Nessun documento nell’anno.',
      status: 'ok',
      observations: [],
      signals: [],
      questions: [],
      suggestions: [],
    };
    const completion = (checks: unknown) =>
      sql`update agent_reports set ${sql({
        status: 'completed',
        finished_at: new Date(Date.now() + 1000),
        lease_until: null,
        output: sql.json(output as never),
        output_checks: checks === null ? null : sql.json(checks as never),
        model_call_ids: [call],
        model_entry_id: entry,
        region: 'eu',
        forced: false,
        estimated_cost: '0.0100',
        currency: 'USD',
      } as never)} where id = ${row.id}`;
    expect(await rejection(completion(null))).toMatch(/agent_reports_output_checks_ck/);
    await completion(checkCfoCommentary(output, facts));
    const [saved] = await sql`select status, output_checks from agent_reports where id = ${row.id}`;
    expect(saved).toMatchObject({ status: 'completed', output_checks: { passed: true, graveErrors: [], warnings: [] } });
  });
});

describe('richiesta del commento', () => {
  afterEach(closeActive);

  it('anno mancante ⇒ AGENT_REPORT_PERIOD_REQUIRED, fuori dall’intervallo ⇒ INVALID; su un altro compito ⇒ NOT_ALLOWED; nulla scritto', async () => {
    const before = await sql`select count(*)::int as n from agent_reports`;
    const base = { organizationId: A.org, userId: A.user, now: NOW };
    expect(await code(requestAgentReport(db, noSend, { ...base, taskKey: TASK }))).toBe('AGENT_REPORT_PERIOD_REQUIRED');
    for (const periodYear of [1999, 2100, 2026.5]) {
      expect(await code(requestAgentReport(db, noSend, { ...base, taskKey: TASK, periodYear }))).toBe('AGENT_REPORT_PERIOD_INVALID');
    }
    expect(await code(requestAgentReport(db, noSend, { ...base, taskKey: 'ceo.briefing', periodYear: YEAR }))).toBe('AGENT_REPORT_PERIOD_NOT_ALLOWED');
    expect(
      await code(requestAgentReport(db, noSend, { organizationId: A.org, taskKey: TASK, now: NOW, origin: 'scheduled', scheduledFor: TODAY, scheduleId: randomUUID() })),
    ).toBe('AGENT_REPORT_TASK_NOT_ALLOWED');
    expect(await sql`select count(*)::int as n from agent_reports`).toEqual(before);
  });

  it('uno in corso per azienda: un secondo, anche su un altro anno, ⇒ AGENT_REPORT_PENDING con il rapporto', async () => {
    const first = await requestAgentReport(db, noSend, { organizationId: A.org, userId: A.user, taskKey: TASK, now: NOW, periodYear: YEAR });
    try {
      await requestAgentReport(db, noSend, { organizationId: A.org, userId: A.user, taskKey: TASK, now: NOW, periodYear: YEAR - 1 });
      throw new Error('Nessun errore');
    } catch (error) {
      expect(error).toBeInstanceOf(AgentReportError);
      expect(error).toMatchObject({ code: 'AGENT_REPORT_PENDING', reportId: first.id });
    }
  });
});

describe('dati del commento', () => {
  it('gli stessi numeri del cruscotto dell’anno, solo dell’azienda, senza nomi né identificativi', async () => {
    const o = A.org;
    const one = async (query: Promise<postgres.RowList<postgres.Row[]>>): Promise<string> => (await query)[0]?.id as string;
    const client = await one(sql`insert into clients ${sql({ organization_id: o, kind: 'company', name: SECRET.clientName, email: SECRET.clientEmail, vat_number: SECRET.vat })} returning id`);
    const supplier = await one(sql`insert into suppliers ${sql({ organization_id: o, kind: 'supplier', name: SECRET.supplierName })} returning id`);
    const invoice = (direction: 'issued' | 'received', ref: string, net: string) =>
      one(sql`insert into invoices ${sql({
        organization_id: o,
        direction,
        number: `${SECRET.invoiceNumber}-${ref}`,
        fic_document_id: ref,
        issue_date: `${YEAR}-01-15`,
        ...(direction === 'issued' ? { client_id: client } : { supplier_id: supplier }),
        currency: 'EUR',
        net_amount: net,
        vat_amount: '0',
        total_amount: net,
        source_hash: 'h',
      })} returning id`);
    const issued = await invoice('issued', 'i1', '1000.00');
    await sql`insert into invoice_payments ${sql({ organization_id: o, invoice_id: issued, fic_payment_id: 'p1', due_date: addDays(TODAY, -10), amount: '1000.00', status: 'not_paid', source_hash: 'h' })}`;
    const received = await invoice('received', 'r1', '300.00');
    await sql`insert into invoice_payments ${sql({ organization_id: o, invoice_id: received, fic_payment_id: 'q1', due_date: addDays(TODAY, 5), amount: '300.00', status: 'not_paid', source_hash: 'h' })}`;
    await sql`insert into opportunities ${sql({ organization_id: o, client_id: client, title: SECRET.opportunity, stage: 'open', estimated_value: '5000.00', currency: 'EUR' })}`;

    const facts = await readCfoCommentaryFacts(db, { organizationId: o, now: NOW, year: YEAR });
    expect(cfoCommentaryFactsSchema.parse(facts)).toEqual(facts);
    const dashboard = await loadFinanceDashboard(db, { organizationId: o, now: NOW, year: YEAR });
    expect(facts).toEqual(cfoCommentaryFactsFromDashboard(dashboard));
    expect(facts.year).toBe(YEAR);
    expect(facts.trend.current.total.revenue).toBe('1000.00');
    expect(facts.trend.current.total.costs).toBe('300.00');
    expect(facts.receivables.overdue).toBe('1000.00');
    expect(facts.concentration.clients.top[0]).toMatchObject({ rank: 1, amount: '1000.00' });
    expect(facts.pipeline.open).toMatchObject({ count: 1, value: '5000.00' });

    const text = JSON.stringify(facts);
    for (const secret of Object.values(SECRET)) expect(text).not.toContain(secret);
    for (const id of [client, supplier, issued, received, o]) expect(text).not.toContain(id);
    expect(text).not.toMatch(/@/);

    // Un anno precedente: lo stesso cruscotto di quell'anno.
    const previous = await readCfoCommentaryFacts(db, { organizationId: o, now: NOW, year: YEAR - 1 });
    expect(previous.year).toBe(YEAR - 1);
    expect(previous.trend.current.total.revenue).toBe('0.00');
    expect(previous).toEqual(cfoCommentaryFactsFromDashboard(await loadFinanceDashboard(db, { organizationId: o, now: NOW, year: YEAR - 1 })));

    // L'altra azienda non vede nulla di A.
    const other = await readCfoCommentaryFacts(db, { organizationId: B.org, now: NOW, year: YEAR });
    expect(other.trend.current.total.revenue).toBe('0.00');
    expect(other.pipeline.open.count).toBe(0);
  });
});
