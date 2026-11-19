import { randomUUID } from 'node:crypto';
import { checkLeadQualification, type LeadQualificationReportOutput } from '@iconweave/contracts';
import { payloadHash } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  AgentReportError,
  claimAgentReport,
  createDatabase,
  type Database,
  finishAgentReport,
  LeadQualificationSubjectMissing,
  readLeadQualificationFacts,
  recordDeniedModelCall,
  requestAgentReport,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Qualificazione dei lead del CMO (migrazione 0027) su PostgreSQL reale: il soggetto del rapporto (lead della stessa
// azienda, obbligatorio per `cmo.lead_qualification` e vietato altrove, mai pianificato, fisso), un rapporto in corso per
// azienda, compito e lead (due lead insieme sì, lo stesso no; gli altri compiti come prima), l'esito dei controlli solo
// da completato e obbligatorio per la qualificazione. Poi la richiesta e i dati minimi letti dal codice.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agents: {} as Record<string, string> };
const B = { org: '', user: '', agents: {} as Record<string, string> };
type Owner = typeof A;
const TASK = 'cmo.lead_qualification';
const INPUT = { schemaVersion: 1 };
const OUTPUT: LeadQualificationReportOutput = {
  fit: 'da_capire',
  need: 'Non chiaro.',
  context: 'Pochi dati.',
  missingInfo: [],
  nextStep: 'attendere',
  risks: [],
  draft: null,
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

async function lead(owner: Owner, fields: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql`insert into leads ${sql({
    organization_id: owner.org,
    source: 'manual',
    received_at: new Date('2026-11-18T08:30:00Z'),
    legal_basis: 'Richiesta del contatto',
    ...fields,
  } as never)} returning id`;
  return row?.id as string;
}

async function client(owner: Owner, fields: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql`insert into clients ${sql({ organization_id: owner.org, kind: 'company', name: 'Cliente', ...fields } as never)} returning id`;
  return row?.id as string;
}

/** Riga `queued` inserita a mano (le prove dei vincoli non passano dalla richiesta). */
async function queued(owner: Owner, fields: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql`insert into agent_reports ${sql({
    organization_id: owner.org,
    agent_id: owner.agents.cmo as string,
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

async function catalogEntry(owner: Owner): Promise<string> {
  const [row] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, active, version, created_by)
    values (${owner.org}, ${`voce-${randomUUID().slice(0, 8)}`}, 'Modello di prova', 'anthropic_bedrock', 'eu.anthropic.claude-opus-5-5',
      '{"awsRegion": "eu-west-1"}'::jsonb, 'standard', true, '5', '25', 'USD', '2026-11-17',
      '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, true, 1, ${owner.user})
    returning id`;
  return row?.id as string;
}

async function completed(owner: Owner, id: string, checks: unknown) {
  const call = await recordDeniedModelCall(db, {
    organizationId: owner.org,
    agentKey: 'cmo',
    taskKey: TASK,
    denyCode: 'MODEL_NOT_ASSIGNED',
    agentId: owner.agents.cmo as string,
    now: new Date(),
  });
  return set(id, {
    status: 'completed',
    finished_at: new Date(Date.now() + 1000),
    lease_until: null,
    output: sql.json(OUTPUT),
    output_checks: checks === null ? null : sql.json(checks as never),
    model_call_ids: [call],
    model_entry_id: await catalogEntry(owner),
    region: 'eu',
    forced: false,
    estimated_cost: '0.0100',
    currency: 'USD',
  });
}

describe('schema e vincoli del soggetto', () => {
  afterEach(closeActive);

  it('chiave esterna composta verso i lead e indici separati per i compiti con e senza soggetto', async () => {
    const [fk] = await sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'agent_reports_lead_id_fkey'`;
    expect(fk?.def).toBe('FOREIGN KEY (organization_id, lead_id) REFERENCES leads(organization_id, id)');
    const [subject] = await sql`select indexdef from pg_indexes where indexname = 'agent_reports_active_subject_uq'`;
    expect(subject?.indexdef).toMatch(/\(organization_id, task_key, lead_id\) WHERE .*lead_id IS NOT NULL/);
  });

  it('il lead è obbligatorio per la qualificazione e vietato per gli altri compiti', async () => {
    expect(await rejection(queued(A))).toMatch(/agent_reports_subject_ck/);
    const leadA = await lead(A);
    expect(await rejection(queued(A, { agent_id: A.agents.cto, task_key: 'cto.system_report', lead_id: leadA }))).toMatch(/agent_reports_subject_ck/);
    await queued(A, { lead_id: leadA });
  });

  it('il lead è della stessa azienda', async () => {
    const leadB = await lead(B);
    expect(await rejection(queued(A, { lead_id: leadB }))).toMatch(/agent_reports_lead_id_fkey/);
  });

  it('una qualificazione non si pianifica (né come rapporto né come pianificazione)', async () => {
    const leadA = await lead(A);
    const scheduled = { lead_id: leadA, origin: 'scheduled', scheduled_for: '2026-11-19' };
    // Il guardiano (trigger «before») la ferma già: nessuna pianificazione accesa per questo compito.
    expect(await rejection(queued(A, scheduled))).toMatch(/pianificazione accesa/);
    // Anche senza il guardiano il vincolo regge da solo (trigger spento solo dentro una transazione annullata).
    const withoutGuard = await rejection(
      sql.begin(async (tx) => {
        await tx`alter table agent_reports disable trigger agent_reports_guard`;
        await tx`insert into agent_reports ${tx({
          organization_id: A.org,
          agent_id: A.agents.cmo as string,
          task_key: TASK,
          requested_by: A.user,
          ...scheduled,
        } as never)}`;
      }),
    );
    expect(withoutGuard).toMatch(/agent_reports_subject_origin_ck/);
    expect(
      await rejection(sql`insert into agent_report_schedules (organization_id, task_key, version, enabled, run_minute, weekdays, created_by)
        values (${A.org}, ${TASK}, 1, true, 450, '{1}', ${A.user})`),
    ).toMatch(/agent_report_schedules_task_key_ck/);
  });

  it('una in corso per lo stesso lead; lead diversi insieme; gli altri compiti come prima', async () => {
    const [one, two] = [await lead(A), await lead(A)];
    await queued(A, { lead_id: one });
    expect(await rejection(queued(A, { lead_id: one }))).toMatch(/agent_reports_active_subject_uq/);
    await queued(A, { lead_id: two });
    const cto = { agent_id: A.agents.cto, task_key: 'cto.system_report' };
    await queued(A, cto);
    expect(await rejection(queued(A, cto))).toMatch(/agent_reports_active_uq/);
  });

  it('il lead non cambia', async () => {
    const [one, two] = [await lead(A), await lead(A)];
    const id = await queued(A, { lead_id: one });
    expect(await rejection(set(id, { ...running(), lead_id: two }))).toMatch(/l'identità del rapporto non cambia/);
  });

  it('esito dei controlli solo da completato, obbligatorio per la qualificazione completata, poi fisso', async () => {
    const leadA = await lead(A);
    const checks = checkLeadQualification(OUTPUT, INPUT);
    expect(await rejection(queued(A, { lead_id: leadA, output_checks: sql.json(checks as never) }))).toMatch(/agent_reports_output_checks_ck/);
    const id = await queued(A, { lead_id: leadA });
    await set(id, running());
    expect(await rejection(completed(A, id, null))).toMatch(/agent_reports_output_checks_ck/);
    await completed(A, id, checks);
    expect(await rejection(set(id, { output_checks: sql.json({ passed: true } as never) }))).toMatch(/già finito/);
  });
});

describe('richiesta', () => {
  afterEach(closeActive);

  it('lead obbligatorio, vietato altrove, della stessa azienda; mai dalla pianificazione', async () => {
    const now = new Date();
    const leadA = await lead(A);
    const leadB = await lead(B);
    const code = async (promise: Promise<unknown>) => {
      try {
        await promise;
      } catch (error) {
        return error instanceof AgentReportError ? error.code : String(error);
      }
      return 'nessun errore';
    };
    expect(await code(requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: TASK, now }))).toBe('AGENT_REPORT_SUBJECT_REQUIRED');
    expect(
      await code(requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: 'ceo.briefing', leadId: leadA, now })),
    ).toBe('AGENT_REPORT_SUBJECT_NOT_ALLOWED');
    expect(await code(requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: TASK, leadId: leadB, now }))).toBe(
      'AGENT_REPORT_SUBJECT_NOT_FOUND',
    );
    expect(
      await code(requestAgentReport(db, send, { organizationId: A.org, taskKey: TASK, origin: 'scheduled', scheduledFor: '2026-11-19', scheduleId: randomUUID(), now })),
    ).toBe('AGENT_REPORT_TASK_NOT_ALLOWED');
  });

  it('riga e lavoro insieme; lo stesso lead una volta sola, un altro lead sì', async () => {
    const now = new Date();
    const [one, two] = [await lead(A), await lead(A)];
    const jobs: string[] = [];
    const sender = async (_tx: unknown, job: { reportId: string }) => {
      jobs.push(job.reportId);
    };
    const first = await requestAgentReport(db, sender, { organizationId: A.org, userId: A.user, taskKey: TASK, leadId: one, now });
    expect(first).toMatchObject({ status: 'queued', leadId: one, taskKey: TASK, origin: 'manual' });
    const again = await requestAgentReport(db, sender, { organizationId: A.org, userId: A.user, taskKey: TASK, leadId: one, now }).catch(
      (error: unknown) => error,
    );
    expect(again).toBeInstanceOf(AgentReportError);
    expect(again).toMatchObject({ code: 'AGENT_REPORT_PENDING', reportId: first.id });
    const other = await requestAgentReport(db, sender, { organizationId: A.org, userId: A.user, taskKey: TASK, leadId: two, now });
    expect(jobs).toEqual([first.id, other.id]);
  });

  it('presa in carico ed esito con i controlli salvati', async () => {
    const now = new Date();
    const leadA = await lead(A);
    const row = await requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: TASK, leadId: leadA, now });
    await claimAgentReport(db, { organizationId: A.org, reportId: row.id, input: INPUT, now: new Date(now.getTime() + 1000) });
    const checks = checkLeadQualification(OUTPUT, INPUT);
    const call = await recordDeniedModelCall(db, {
      organizationId: A.org,
      agentKey: 'cmo',
      taskKey: TASK,
      denyCode: 'MODEL_NOT_ASSIGNED',
      agentId: A.agents.cmo as string,
      now,
    });
    const finished = await finishAgentReport(db, {
      organizationId: A.org,
      reportId: row.id,
      now: new Date(now.getTime() + 2000),
      outcome: {
        status: 'completed',
        output: OUTPUT,
        modelCallIds: [call],
        modelEntryId: await catalogEntry(A),
        region: 'eu',
        forced: false,
        estimatedCost: '0.0100',
        currency: 'USD',
        outputChecks: checks as never,
      },
    });
    expect(finished).toMatchObject({ status: 'completed', leadId: leadA, outputChecks: checks });
  });
});

describe('dati del lead inviati al modello', () => {
  it('solo i dati minimi: il dominio e non l’indirizzo, mai il telefono; doppioni contati; posta e trattative', async () => {
    const now = new Date('2026-11-19T09:00:00Z');
    const clientA = await client(A, { name: 'Zefiro Logistica S.r.l.', email: 'info@zefiro-logistica.it' });
    await sql`insert into client_contacts (organization_id, client_id, full_name, email)
      values (${A.org}, ${clientA}, 'Referente', ' Laura@Zefiro-Logistica.it ')`;
    const subject = await lead(A, {
      source: 'email',
      source_ref: 'laura@zefiro-logistica.it',
      contact_name: 'Laura Fenzi',
      company_name: 'ZEFIRO LOGISTICA SRL',
      email: 'laura@zefiro-logistica.it',
      phone: '+39 081 1234567',
      message: 'x'.repeat(3100),
    });
    await lead(A, { company_name: 'Zefiro Logistica', email: 'ufficio@zefiro-logistica.it' });
    // Un'altra azienda con lo stesso indirizzo e lo stesso nome non conta.
    await client(B, { name: 'Zefiro Logistica srl', email: 'laura@zefiro-logistica.it' });
    await lead(B, { company_name: 'Zefiro Logistica', email: 'laura@zefiro-logistica.it' });
    const [run] = await sql`insert into mail_runs (organization_id, purpose, trigger, requested_by)
      values (${A.org}, 'leads', 'manual', ${A.user}) returning id`;
    const [candidate] = await sql`insert into mail_lead_candidates (organization_id, run_id, message_id, thread_id, sender_address,
        subject, excerpt, received_at)
      values (${A.org}, ${run?.id}, 'm1', 't1', 'laura@zefiro-logistica.it', 'Richiesta gestionale', 'Buongiorno, gestiamo tre magazzini',
        '2026-11-18T08:30:00Z') returning id`;
    await sql`update mail_lead_candidates set status = 'accepted', decided_by = ${A.user}, decided_at = now(), lead_id = ${subject}
      where id = ${candidate?.id}`;
    await sql`insert into opportunities (organization_id, client_id, lead_id, title, stage, lost_reason)
      values (${A.org}, ${clientA}, ${subject}, 'Gestionale', 'open', null), (${A.org}, ${clientA}, ${subject}, 'Vecchia', 'lost', 'Prezzo')`;

    const facts = await readLeadQualificationFacts(db, { organizationId: A.org, leadId: subject, now });
    const text = JSON.stringify(facts);
    expect(text).not.toContain('laura@');
    expect(text).not.toContain('1234567');
    expect(text).not.toContain('Richiesta del contatto');
    expect(facts.lead).toMatchObject({
      contactName: 'Laura Fenzi',
      companyName: 'ZEFIRO LOGISTICA SRL',
      source: 'email',
      sourceRef: null,
      sourceRefWithheld: true,
      status: 'new',
      notesTruncated: true,
      email: { domain: 'zefiro-logistica.it', generic: false },
      hasPhone: true,
      linkedToClient: false,
    });
    expect(Array.from(facts.lead.notes ?? '').length).toBe(3000);
    expect(facts.checks).toEqual({
      duplicates: {
        sameAddress: { clients: 0, clientContacts: 1, leads: 0 },
        sameDomain: { clients: 1, clientContacts: 1, leads: 1 },
        sameCompanyName: { clients: 1, leads: 1 },
      },
      opportunities: { openFromLead: 1, openOfLinkedClient: null },
    });
    expect(facts.mail).toEqual({ subject: 'Richiesta gestionale', excerpt: 'Buongiorno, gestiamo tre magazzini', receivedAt: '2026-11-18T08:30:00.000Z' });
    expect(facts.today).toBe('2026-11-19');
  });

  it('casella generica ⇒ nessun confronto per dominio; senza email né azienda ⇒ null; cliente collegato ⇒ sue trattative', async () => {
    const clientA = await client(A, { name: 'Bianchi' });
    await sql`insert into opportunities (organization_id, client_id, title, stage) values (${A.org}, ${clientA}, 'Sito', 'proposal')`;
    const generic = await lead(A, { email: 'mario.bianchi@gmail.com', contact_name: 'Mario Bianchi', client_id: clientA, status: 'converted' });
    const facts = await readLeadQualificationFacts(db, { organizationId: A.org, leadId: generic, now: new Date() });
    expect(facts.lead.email).toEqual({ domain: 'gmail.com', generic: true });
    expect(facts.checks.duplicates.sameDomain).toBeNull();
    expect(facts.checks.duplicates.sameCompanyName).toBeNull();
    expect(facts.checks.opportunities).toEqual({ openFromLead: 0, openOfLinkedClient: 1 });
    expect(facts.lead).toMatchObject({ linkedToClient: true, status: 'converted', hasPhone: false });

    const bare = await lead(A, { contact_name: 'Solo nome', source_ref: 'Fiera di Napoli' });
    const minimal = await readLeadQualificationFacts(db, { organizationId: A.org, leadId: bare, now: new Date() });
    expect(minimal.lead).toMatchObject({ email: null, sourceRef: 'Fiera di Napoli', sourceRefWithheld: false, notes: null });
    expect(minimal.checks.duplicates).toEqual({ sameAddress: null, sameDomain: null, sameCompanyName: null });
    expect(minimal.mail).toBeNull();
  });

  it('il lead di un’altra azienda non si legge', async () => {
    const leadB = await lead(B, { contact_name: 'Altro' });
    await expect(readLeadQualificationFacts(db, { organizationId: A.org, leadId: leadB, now: new Date() })).rejects.toBeInstanceOf(
      LeadQualificationSubjectMissing,
    );
  });

  it('transazione di sola lettura', async () => {
    const leadA = await lead(A, { contact_name: 'Lettura' });
    const facts = await readLeadQualificationFacts(db, { organizationId: A.org, leadId: leadA, now: new Date() });
    expect(facts.schemaVersion).toBe(1);
  });
});
