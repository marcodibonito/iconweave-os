import { randomUUID } from 'node:crypto';
import { checkLeadQualification, checkOfferEstimate, type LeadQualificationReportOutput, type OfferEstimateReportOutput } from '@iconweave/contracts';
import { payloadHash } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  AgentReportError,
  createDatabase,
  type Database,
  insertInternalCostVersion,
  latestInternalCost,
  listInternalCostVersions,
  OfferEstimateSubjectClosed,
  OfferEstimateSubjectMissing,
  readOfferEstimateFacts,
  recordDeniedModelCall,
  requestAgentReport,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Costo giornaliero interno e stima del CTO su una trattativa (migrazione 0031) su PostgreSQL reale: versioni del costo
// in sola aggiunta con i valori controllati dal database, audit del proprietario con il motivo, la trattativa come
// soggetto della stima, i dati minimi senza prezzi né contatti letti dal codice.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agents: {} as Record<string, string> };
const B = { org: '', user: '', agents: {} as Record<string, string> };
type Owner = typeof A;
const TASK = 'cto.offer_estimate';
const INPUT = { schemaVersion: 1 };
const OUTPUT: OfferEstimateReportOutput = {
  solution: 'Applicazione web.',
  phases: [{ name: 'Sviluppo', daysMin: 2, daysMax: 3, notes: null }],
  dependencies: [],
  risks: [],
  assumptions: [],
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

// ---------------------------------------------------------------------------------------------------------------
// Costo giornaliero interno
// ---------------------------------------------------------------------------------------------------------------

describe('versioni del costo interno', () => {
  const version = (owner: Owner, fields: Record<string, unknown>) =>
    sql`insert into internal_cost_versions ${sql({
      organization_id: owner.org,
      version: 1,
      daily_cost: '350.00',
      margin_threshold_percent: '25',
      reason: 'Costo medio di una giornata',
      created_by: owner.user,
      ...fields,
    } as never)}`;

  it('valori controllati: costo positivo, solo euro, soglia tra 0 e 100, motivo non vuoto e breve, versione ≥ 1', async () => {
    expect(await rejection(version(B, { daily_cost: '0' }))).toMatch(/internal_cost_versions_daily_cost_ck/);
    expect(await rejection(version(B, { daily_cost: '-1' }))).toMatch(/internal_cost_versions_daily_cost_ck/);
    expect(await rejection(version(B, { currency: 'USD' }))).toMatch(/internal_cost_versions_currency_ck/);
    expect(await rejection(version(B, { margin_threshold_percent: '100.01' }))).toMatch(/internal_cost_versions_threshold_ck/);
    expect(await rejection(version(B, { margin_threshold_percent: '-0.01' }))).toMatch(/internal_cost_versions_threshold_ck/);
    expect(await rejection(version(B, { reason: '  ' }))).toMatch(/internal_cost_versions_reason_ck/);
    expect(await rejection(version(B, { reason: 'x'.repeat(501) }))).toMatch(/internal_cost_versions_reason_ck/);
    expect(await rejection(version(B, { version: 0 }))).toMatch(/la versione nuova è 1, non 0/);
    const withoutGuard = await rejection(
      sql.begin(async (tx) => {
        await tx`alter table internal_cost_versions disable trigger internal_cost_versions_guard`;
        await tx`insert into internal_cost_versions ${tx({ organization_id: B.org, version: 0, daily_cost: '1', margin_threshold_percent: '1', reason: 'x', created_by: B.user } as never)}`;
      }),
    );
    expect(withoutGuard).toMatch(/internal_cost_versions_version_ck/);
    expect(await rejection(version(B, { created_by: A.user }))).toMatch(/internal_cost_versions_created_by_fkey/);
    await version(B, { margin_threshold_percent: '0' });
    await version(B, { version: 2, margin_threshold_percent: '100' });
  });

  it('versioni in fila, sola aggiunta: nessuna modifica né cancellazione', async () => {
    expect(await latestInternalCost(db, A.org)).toBeUndefined();
    expect(await rejection(version(A, { version: 2 }))).toMatch(/la versione nuova è 1, non 2/);
    const first = await insertInternalCostVersion(db, {
      organizationId: A.org,
      userId: A.user,
      version: 1,
      dailyCost: '350.5',
      currency: 'EUR',
      marginThresholdPercent: '25',
      reason: 'Primo costo',
      now: new Date(),
    });
    expect(first).toMatchObject({ version: 1, dailyCost: '350.50', marginThresholdPercent: '25.00', currency: 'EUR' });
    expect(await rejection(version(A, { version: 1 }))).toMatch(/la versione nuova è 2, non 1/);
    await version(A, { version: 2, daily_cost: '400' });
    expect((await latestInternalCost(db, A.org))?.version).toBe(2);
    expect(await rejection(sql`update internal_cost_versions set daily_cost = 1 where id = ${first.id}`)).toMatch(/non si modifica né si cancella/);
    expect(await rejection(sql`delete from internal_cost_versions where id = ${first.id}`)).toMatch(/non si modifica né si cancella/);
    const listed = await listInternalCostVersions(db, { organizationId: A.org, limit: 1, offset: 0 });
    expect(listed.total).toBe(2);
    expect(listed.rows.map((row) => row.version)).toEqual([2]);
  });

  it('audit `internal_cost_changed`: solo del proprietario e con il motivo', async () => {
    const event = (fields: Record<string, unknown>) =>
      sql`insert into audit_events ${sql({ organization_id: A.org, kind: 'internal_cost_changed', details: sql.json({}), ...fields } as never)}`;
    expect(await rejection(event({ actor_kind: 'owner', actor_user_id: A.user }))).toMatch(/audit_events_internal_cost_ck/);
    expect(await rejection(event({ actor_kind: 'agent', agent_key: 'cfo', reason: 'Alzato' }))).toMatch(/audit_events_internal_cost_ck/);
    await event({ actor_kind: 'owner', actor_user_id: A.user, reason: 'Nuovo costo' });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Stima del CTO: la trattativa come soggetto
// ---------------------------------------------------------------------------------------------------------------

async function client(owner: Owner, fields: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql`insert into clients ${sql({ organization_id: owner.org, kind: 'company', name: 'Cliente Srl', ...fields } as never)} returning id`;
  return row?.id as string;
}

async function opportunity(owner: Owner, fields: Record<string, unknown> = {}): Promise<string> {
  const clientId = (fields.client_id as string | undefined) ?? (await client(owner));
  const [row] = await sql`insert into opportunities ${sql({
    organization_id: owner.org,
    client_id: clientId,
    title: 'Gestionale',
    stage: 'open',
    ...fields,
  } as never)} returning id`;
  return row?.id as string;
}

async function queued(owner: Owner, fields: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql`insert into agent_reports ${sql({
    organization_id: owner.org,
    agent_id: owner.agents.cto as string,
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

async function complete(owner: Owner, id: string, agentKey: string, taskKey: string, output: unknown, checks: unknown, finishedAt = new Date(Date.now() + 1000)) {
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
    finished_at: finishedAt,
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

describe('stima con la trattativa', () => {
  afterEach(closeActive);

  it('trattativa obbligatoria per la stima; dello stesso agente; della stessa azienda', async () => {
    expect(await rejection(queued(A))).toMatch(/agent_reports_subject_ck/);
    const op = await opportunity(A);
    expect(await rejection(queued(A, { agent_id: A.agents.cmo, opportunity_id: op }))).toMatch(/non è dell'agente cmo/);
    const opB = await opportunity(B);
    expect(await rejection(queued(A, { opportunity_id: opB }))).toMatch(/agent_reports_opportunity_id_fkey/);
  });

  it('una stima in corso per trattativa, indipendente dalla bozza del CMO; mai pianificata', async () => {
    const op = await opportunity(A);
    await queued(A, { opportunity_id: op });
    expect(await rejection(queued(A, { opportunity_id: op }))).toMatch(/agent_reports_active_opportunity_uq/);
    await queued(A, { agent_id: A.agents.cmo, task_key: 'cmo.offer_draft', opportunity_id: op });
    const other = await opportunity(A);
    const withoutGuard = await rejection(
      sql.begin(async (tx) => {
        await tx`alter table agent_reports disable trigger agent_reports_guard`;
        await tx`insert into agent_reports ${tx({
          organization_id: A.org,
          agent_id: A.agents.cto as string,
          task_key: TASK,
          requested_by: A.user,
          opportunity_id: other,
          origin: 'scheduled',
          scheduled_for: '2026-11-19',
        } as never)}`;
      }),
    );
    expect(withoutGuard).toMatch(/agent_reports_subject_origin_ck/);
  });

  it('esito dei controlli obbligatorio per la stima completata', async () => {
    const op = await opportunity(A);
    const id = await queued(A, { opportunity_id: op });
    await set(id, running());
    expect(await rejection(complete(A, id, 'cto', TASK, OUTPUT, null))).toMatch(/agent_reports_output_checks_ck/);
    await complete(A, id, 'cto', TASK, OUTPUT, checkOfferEstimate(OUTPUT, INPUT));
  });

  it('richiesta: trattativa obbligatoria, dell’azienda, aperta; una alla volta', async () => {
    const now = new Date();
    const code = async (promise: Promise<unknown>) => {
      try {
        await promise;
      } catch (error) {
        return error instanceof AgentReportError ? error.code : String(error);
      }
      return 'nessun errore';
    };
    const op = await opportunity(A);
    const opB = await opportunity(B);
    const won = await opportunity(A, { stage: 'won' });
    const request = (opportunityId?: string) =>
      requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: TASK, ...(opportunityId ? { opportunityId } : {}), now });
    expect(await code(request())).toBe('AGENT_REPORT_SUBJECT_REQUIRED');
    expect(await code(request(opB))).toBe('AGENT_REPORT_SUBJECT_NOT_FOUND');
    expect(await code(request(won))).toBe('AGENT_REPORT_SUBJECT_CLOSED');
    const first = await request(op);
    expect(first).toMatchObject({ status: 'queued', taskKey: TASK, opportunityId: op });
    expect(await request(op).catch((error: unknown) => error)).toMatchObject({ code: 'AGENT_REPORT_PENDING', reportId: first.id });
  });
});

describe('dati della trattativa inviati al CTO', () => {
  it('niente prezzi né contatti: titolo, stadio, qualificazione superata, voci senza importi, testo ripulito', async () => {
    const now = new Date('2026-11-19T09:00:00Z');
    const clientA = await client(A, { name: 'Zefiro Logistica Srl', email: 'amministrazione@zefiro.it', vat_number: '01234567890' });
    const [leadRow] = await sql`insert into leads (organization_id, source, received_at, legal_basis, contact_name, company_name, email, phone)
      values (${A.org}, 'email', now(), 'Richiesta del contatto', 'Laura Fenzi', 'Zefiro', 'laura@zefiro.it', '+39 333 1112223') returning id`;
    const leadId = leadRow?.id as string;
    const op = await opportunity(A, { client_id: clientA, lead_id: leadId, estimated_value: '12000', expected_close_date: '2026-12-31' });
    const good: LeadQualificationReportOutput = {
      fit: 'alta',
      need: 'Gestionale per tre magazzini.',
      context: 'Arrivato dalla posta.',
      missingInfo: ['Quanti utenti?'],
      nextStep: 'preparare_offerta',
      risks: ['Un rischio che non esce'],
      draft: null,
    };
    const lq = await queued(A, { agent_id: A.agents.cmo, task_key: 'cmo.lead_qualification', lead_id: leadId });
    await set(lq, running());
    await complete(A, lq, 'cmo', 'cmo.lead_qualification', good, checkLeadQualification(good, { x: 1 }));

    // Due versioni: esce solo l'ultima, con le voci senza importi e il testo senza segnaposto, contatti e importi.
    await sql`insert into proposals (organization_id, opportunity_id, version, amount) values (${A.org}, ${op}, 1, '5000')`;
    await sql.begin(async (tx) => {
      const [row] = await tx`insert into proposals (organization_id, opportunity_id, version, amount, vat_amount, gross_amount, subject, body)
        values (${A.org}, ${op}, 2, '7660.00', '0.00', '7660.00', 'Offerta per Zefiro', ${'Gentile cliente,\nscriva a laura@zefiro.it o al 333 1112223.\nPrezzo concordato 7.660 €.\n\n{{voci}}\n\nIl team commerciale'})
        returning id`;
      await tx`insert into proposal_items (organization_id, proposal_id, position, code, description, quantity, unit, unit_amount, line_amount, kind, line_net_amount, vat_rate, vat_nature)
        values (${A.org}, ${row?.id as string}, 1, 'WEB-ECOM', 'Negozio online', '1', 'forfait', '7500.00', '7500.00', 'work', '7500.00', 0, 'N2.2'),
               (${A.org}, ${row?.id as string}, 2, null, 'Formazione', '2', 'ora', '80.00', '160.00', 'work', '160.00', 0, 'N2.2')`;
    });

    const facts = await readOfferEstimateFacts(db, { organizationId: A.org, opportunityId: op, now });
    const text = JSON.stringify(facts);
    for (const secret of ['@zefiro.it', '1112223', '01234567890', 'Laura', 'Richiesta del contatto', 'non esce', '7500', '7660', '12000', '{{voci}}', 'amount']) {
      expect(text).not.toContain(secret);
    }
    expect(facts.opportunity).toEqual({ title: 'Gestionale', stage: 'open', expectedCloseDate: '2026-12-31' });
    expect(facts.qualification).toEqual({
      need: 'Gestionale per tre magazzini.',
      context: 'Arrivato dalla posta.',
      missingInfo: ['Quanti utenti?'],
      completedAt: expect.any(String),
    });
    expect(facts.offer).toEqual({
      version: 2,
      status: 'draft',
      subject: 'Offerta per Zefiro',
      body: 'Gentile cliente,\nscriva a [indirizzo omesso] o al [numero omesso].\nPrezzo concordato [importo omesso].\n\nIl team commerciale',
      bodyTruncated: false,
      redacted: true,
      items: [
        { code: 'WEB-ECOM', description: 'Negozio online', quantity: '1.00', unit: 'forfait', kind: 'work' },
        { code: null, description: 'Formazione', quantity: '2.00', unit: 'ora', kind: 'work' },
      ],
    });
    expect(facts.versionsTotal).toBe(2);
    expect(facts.today).toBe('2026-11-19');
  });

  it('senza lead né versioni: qualificazione e offerta nulle', async () => {
    const op = await opportunity(A, { stage: 'proposal' });
    const facts = await readOfferEstimateFacts(db, { organizationId: A.org, opportunityId: op, now: new Date() });
    expect(facts).toMatchObject({ opportunity: { stage: 'proposal' }, qualification: null, offer: null, versionsTotal: 0 });
  });

  it('trattativa chiusa o di un’altra azienda: nessun dato', async () => {
    const lost = await opportunity(A, { stage: 'lost', lost_reason: 'Prezzo' });
    await expect(readOfferEstimateFacts(db, { organizationId: A.org, opportunityId: lost, now: new Date() })).rejects.toBeInstanceOf(
      OfferEstimateSubjectClosed,
    );
    const opB = await opportunity(B);
    await expect(readOfferEstimateFacts(db, { organizationId: A.org, opportunityId: opB, now: new Date() })).rejects.toBeInstanceOf(
      OfferEstimateSubjectMissing,
    );
  });
  it('titolo della trattativa ripulito: indirizzi, telefoni e importi non escono (puntata 81)', async () => {
    const op = await opportunity(A, { title: 'Gestionale per laura@zefiro.it, tel. 333 1112223, 7.500 €' });
    const facts = await readOfferEstimateFacts(db, { organizationId: A.org, opportunityId: op, now: new Date() });
    expect(facts.opportunity.title).toBe('Gestionale per [indirizzo omesso], tel. [numero omesso], [importo omesso]');
  });
});
