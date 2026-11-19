import { checkMailTriage, type MailTriageReportOutput } from '@iconweave/contracts';
import { payloadHash } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  AgentReportError,
  and,
  eq,
  claimAgentReport,
  createDatabase,
  type Database,
  finishAgentReport,
  latestMailTriages,
  MailTriageSubjectMissing,
  MailTriageSubjectNotPending,
  mailTriageFilterCondition,
  planMailTriageBatch,
  readMailTriageFacts,
  recordDeniedModelCall,
  requestAgentReport,
  requestMailTriageBatch,
  schema,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Smistamento della posta del CMO (migrazione 0028) su PostgreSQL reale: il soggetto del rapporto (candidato della posta
// della stessa azienda, obbligatorio per `cmo.mail_triage` e vietato altrove, mai pianificato, fisso), un rapporto in
// corso per azienda, compito e candidato, l'esito dei controlli obbligatorio per lo smistamento completato. Poi la
// richiesta (candidato in attesa), i dati minimi letti dal codice, l'ultimo smistamento, il filtro e il lotto.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agents: {} as Record<string, string>, run: '' };
const B = { org: '', user: '', agents: {} as Record<string, string>, run: '' };
type Owner = typeof A;
const TASK = 'cmo.mail_triage';
const INPUT = { schemaVersion: 1 };
const OUTPUT: MailTriageReportOutput = { label: 'altro', confidence: 'bassa', reason: 'Pochi dati.', suggestedAction: 'guarda_a_mano', discardReason: null };
const send = async () => undefined;
let sequence = 0;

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
    const [run] = await sql`insert into mail_runs (organization_id, purpose, trigger, requested_by)
      values (${target.org}, 'leads', 'manual', ${target.user}) returning id`;
    target.run = run?.id as string;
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

const code = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    return error instanceof AgentReportError ? error.code : String(error);
  }
  return 'nessun errore';
};

async function candidate(owner: Owner, fields: Record<string, unknown> = {}): Promise<string> {
  sequence += 1;
  const [row] = await sql`insert into mail_lead_candidates ${sql({
    organization_id: owner.org,
    run_id: owner.run,
    message_id: `m${sequence}`,
    thread_id: `t${sequence}`,
    sender_address: `mittente${sequence}@esempio.test`,
    subject: 'Oggetto',
    excerpt: 'Estratto',
    received_at: new Date(Date.UTC(2026, 10, 1) + sequence * 60_000),
    ...fields,
  } as never)} returning id`;
  return row?.id as string;
}

const decide = (id: string, owner: Owner, status: 'discarded' | 'accepted' = 'discarded') =>
  status === 'discarded'
    ? sql`update mail_lead_candidates set status = 'discarded', decided_by = ${owner.user}, decided_at = now() where id = ${id}`
    : sql`update mail_lead_candidates set status = 'accepted', decided_by = ${owner.user}, decided_at = now(),
        lead_id = (select id from leads where organization_id = ${owner.org} order by id limit 1) where id = ${id}`;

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

/** Candidati di prova chiusi (scartati) tra un gruppo di prove e l'altro: il lotto conta solo quelli in attesa. */
async function closePending(): Promise<void> {
  await sql`update mail_lead_candidates set status = 'discarded', decided_by = ${A.user}, decided_at = now()
    where organization_id = ${A.org} and status = 'pending'`;
  await sql`update mail_lead_candidates set status = 'discarded', decided_by = ${B.user}, decided_at = now()
    where organization_id = ${B.org} and status = 'pending'`;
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
    values (${owner.org}, ${`voce-${sequence++}`}, 'Modello di prova', 'anthropic_bedrock', 'eu.anthropic.claude-opus-5-5',
      '{"awsRegion": "eu-west-1"}'::jsonb, 'standard', true, '5', '25', 'USD', '2026-11-17',
      '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, true, 1, ${owner.user})
    returning id`;
  return row?.id as string;
}

async function completed(owner: Owner, id: string, checks: unknown, output: MailTriageReportOutput = OUTPUT) {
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
    output: sql.json(output as never),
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

  it('chiave esterna composta verso i candidati, indici del rapporto in corso e dell’ultimo smistamento', async () => {
    const [fk] = await sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'agent_reports_mail_candidate_id_fkey'`;
    expect(fk?.def).toBe('FOREIGN KEY (organization_id, mail_candidate_id) REFERENCES mail_lead_candidates(organization_id, id)');
    const [active] = await sql`select indexdef from pg_indexes where indexname = 'agent_reports_active_mail_candidate_uq'`;
    expect(active?.indexdef).toMatch(/UNIQUE INDEX .*\(organization_id, task_key, mail_candidate_id\) WHERE .*mail_candidate_id IS NOT NULL/);
    const [none] = await sql`select indexdef from pg_indexes where indexname = 'agent_reports_active_uq'`;
    expect(none?.indexdef).toMatch(/lead_id IS NULL\) AND \(mail_candidate_id IS NULL/);
    const [latest] = await sql`select indexdef from pg_indexes where indexname = 'agent_reports_mail_candidate_idx'`;
    expect(latest?.indexdef).toMatch(/\(organization_id, mail_candidate_id, requested_at DESC, id DESC\) WHERE \(mail_candidate_id IS NOT NULL\)/);
  });

  it('il candidato è obbligatorio per lo smistamento e vietato per gli altri compiti (qualificazione compresa)', async () => {
    expect(await rejection(queued(A))).toMatch(/agent_reports_subject_ck/);
    const mine = await candidate(A);
    expect(await rejection(queued(A, { agent_id: A.agents.cto, task_key: 'cto.system_report', mail_candidate_id: mine }))).toMatch(
      /agent_reports_subject_ck/,
    );
    const [lead] = await sql`insert into leads (organization_id, source, received_at, legal_basis)
      values (${A.org}, 'manual', now(), 'Prova') returning id`;
    expect(await rejection(queued(A, { task_key: 'cmo.lead_qualification', lead_id: lead?.id, mail_candidate_id: mine }))).toMatch(
      /agent_reports_subject_ck/,
    );
    expect(await rejection(queued(A, { lead_id: lead?.id, mail_candidate_id: mine }))).toMatch(/agent_reports_subject_ck/);
    await queued(A, { mail_candidate_id: mine });
  });

  it('il candidato è della stessa azienda', async () => {
    const theirs = await candidate(B);
    expect(await rejection(queued(A, { mail_candidate_id: theirs }))).toMatch(/agent_reports_mail_candidate_id_fkey/);
  });

  it('uno smistamento non si pianifica (né come rapporto né come pianificazione)', async () => {
    const mine = await candidate(A);
    const scheduled = { mail_candidate_id: mine, origin: 'scheduled', scheduled_for: '2026-11-19' };
    expect(await rejection(queued(A, scheduled))).toMatch(/pianificazione accesa/);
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

  it('uno in corso per lo stesso candidato; candidati diversi insieme; gli altri compiti come prima', async () => {
    const [one, two] = [await candidate(A), await candidate(A)];
    await queued(A, { mail_candidate_id: one });
    expect(await rejection(queued(A, { mail_candidate_id: one }))).toMatch(/agent_reports_active_mail_candidate_uq/);
    await queued(A, { mail_candidate_id: two });
    const cto = { agent_id: A.agents.cto, task_key: 'cto.system_report' };
    await queued(A, cto);
    expect(await rejection(queued(A, cto))).toMatch(/agent_reports_active_uq/);
    // Finito il primo, lo stesso candidato si può smistare di nuovo.
    await closeActive();
    await queued(A, { mail_candidate_id: one });
  });

  it('il candidato non cambia', async () => {
    const [one, two] = [await candidate(A), await candidate(A)];
    const id = await queued(A, { mail_candidate_id: one });
    expect(await rejection(set(id, { ...running(), mail_candidate_id: two }))).toMatch(/l'identità del rapporto non cambia/);
    expect(await rejection(set(id, { ...running(), mail_candidate_id: null }))).toMatch(/l'identità del rapporto non cambia|agent_reports_subject_ck/);
  });

  it('esito dei controlli solo da completato, obbligatorio per lo smistamento completato, poi fisso', async () => {
    const mine = await candidate(A);
    const checks = checkMailTriage(OUTPUT, INPUT);
    expect(await rejection(queued(A, { mail_candidate_id: mine, output_checks: sql.json(checks as never) }))).toMatch(/agent_reports_output_checks_ck/);
    const id = await queued(A, { mail_candidate_id: mine });
    await set(id, running());
    expect(await rejection(completed(A, id, null))).toMatch(/agent_reports_output_checks_ck/);
    await completed(A, id, checks);
    expect(await rejection(set(id, { output_checks: sql.json({ passed: true } as never) }))).toMatch(/già finito/);
  });

  it('un candidato con smistamenti non si cancella', async () => {
    const mine = await candidate(A);
    await queued(A, { mail_candidate_id: mine });
    expect(await rejection(sql`delete from mail_lead_candidates where id = ${mine}`)).toMatch(/.+/);
  });
});

describe('richiesta', () => {
  afterEach(async () => {
    await closeActive();
    await closePending();
  });

  it('candidato obbligatorio, vietato altrove, della stessa azienda, ancora in attesa; mai dalla pianificazione', async () => {
    const now = new Date();
    const mine = await candidate(A);
    const theirs = await candidate(B);
    await sql`insert into leads (organization_id, source, received_at, legal_basis) values (${A.org}, 'manual', now(), 'Prova')`;
    const decided = await candidate(A);
    await decide(decided, A, 'accepted');
    const request = (fields: Record<string, unknown>) =>
      requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: TASK, now, ...fields } as never);
    expect(await code(request({}))).toBe('AGENT_REPORT_SUBJECT_REQUIRED');
    expect(await code(request({ taskKey: 'ceo.briefing', mailCandidateId: mine }))).toBe('AGENT_REPORT_SUBJECT_NOT_ALLOWED');
    expect(await code(request({ taskKey: 'cmo.lead_qualification', mailCandidateId: mine }))).toBe('AGENT_REPORT_SUBJECT_REQUIRED');
    expect(await code(request({ mailCandidateId: theirs }))).toBe('AGENT_REPORT_SUBJECT_NOT_FOUND');
    expect(await code(request({ mailCandidateId: decided }))).toBe('AGENT_REPORT_SUBJECT_NOT_PENDING');
    expect(
      await code(
        requestAgentReport(db, send, { organizationId: A.org, taskKey: TASK, origin: 'scheduled', scheduledFor: '2026-11-19', scheduleId: A.user, now } as never),
      ),
    ).toBe('AGENT_REPORT_TASK_NOT_ALLOWED');
  });

  it('riga e lavoro insieme; lo stesso candidato una volta sola, un altro sì; lo stato del candidato non cambia', async () => {
    const now = new Date();
    const [one, two] = [await candidate(A), await candidate(A)];
    const jobs: string[] = [];
    const sender = async (_tx: unknown, job: { reportId: string }) => {
      jobs.push(job.reportId);
    };
    const first = await requestAgentReport(db, sender, { organizationId: A.org, userId: A.user, taskKey: TASK, mailCandidateId: one, now });
    expect(first).toMatchObject({ status: 'queued', mailCandidateId: one, leadId: null, taskKey: TASK, origin: 'manual' });
    const again = await requestAgentReport(db, sender, { organizationId: A.org, userId: A.user, taskKey: TASK, mailCandidateId: one, now }).catch(
      (error: unknown) => error,
    );
    expect(again).toMatchObject({ code: 'AGENT_REPORT_PENDING', reportId: first.id });
    const other = await requestAgentReport(db, sender, { organizationId: A.org, userId: A.user, taskKey: TASK, mailCandidateId: two, now });
    expect(jobs).toEqual([first.id, other.id]);
    const [row] = await sql`select status from mail_lead_candidates where id = ${one}`;
    expect(row?.status).toBe('pending');
  });

  it('presa in carico ed esito con i controlli salvati', async () => {
    const now = new Date();
    const mine = await candidate(A);
    const row = await requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: TASK, mailCandidateId: mine, now });
    await claimAgentReport(db, { organizationId: A.org, reportId: row.id, input: INPUT, now: new Date(now.getTime() + 1000) });
    const checks = checkMailTriage(OUTPUT, INPUT);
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
    expect(finished).toMatchObject({ status: 'completed', mailCandidateId: mine, outputChecks: checks });
  });
});

describe('dati del candidato inviati al modello', () => {
  afterEach(closePending);

  it('solo il dominio, mai l’indirizzo; confronti contati per tipo nella stessa azienda', async () => {
    const now = new Date('2026-11-19T10:00:00Z');
    const [client] = await sql`insert into clients (organization_id, kind, name, email)
      values (${A.org}, 'company', 'Zefiro', 'info@zefiro.example') returning id`;
    await sql`insert into client_contacts (organization_id, client_id, full_name, email) values (${A.org}, ${client?.id}, 'R', ' Anna@Zefiro.example ')`;
    await sql`insert into suppliers (organization_id, kind, name, email) values (${A.org}, 'supplier', 'Fornitore Zefiro', 'amministrazione@zefiro.example')`;
    await sql`insert into leads (organization_id, source, received_at, legal_basis, email)
      values (${A.org}, 'manual', now(), 'Prova', 'LAURA@zefiro.example'), (${A.org}, 'manual', now(), 'Prova', 'altro@zefiro.example')`;
    // Un'altra azienda con lo stesso dominio e lo stesso indirizzo non conta.
    await sql`insert into clients (organization_id, kind, name, email) values (${B.org}, 'company', 'Zefiro B', 'laura@zefiro.example')`;
    await sql`insert into leads (organization_id, source, received_at, legal_basis, email) values (${B.org}, 'manual', now(), 'Prova', 'laura@zefiro.example')`;
    const mine = await candidate(A, {
      sender_address: 'laura@zefiro.example',
      sender_name: 'Laura Fenzi',
      subject: 'Preventivo',
      excerpt: 'x'.repeat(200),
      received_at: new Date('2026-11-19T08:00:00Z'),
    });
    await candidate(A, { sender_address: 'Laura@Zefiro.example' });

    const facts = await readMailTriageFacts(db, { organizationId: A.org, candidateId: mine, now });
    const text = JSON.stringify(facts);
    expect(text).not.toContain('laura@');
    expect(text).not.toContain('@');
    expect(facts).toMatchObject({
      today: '2026-11-19',
      message: { subject: 'Preventivo', subjectTruncated: false, excerptTruncated: false, receivedAt: '2026-11-19T08:00:00.000Z' },
      sender: { domain: 'zefiro.example', genericMailbox: false, displayName: 'Laura Fenzi', displayNameWithheld: false },
      checks: {
        sameDomain: { clients: 1, clientContacts: 1, suppliers: 1, leads: 2 },
        sameDomainSkipped: null,
        sameAddressLeads: 1,
        samePendingCandidates: 1,
      },
    });
  });

  it('casella generica ⇒ nessun confronto per dominio; nome con un indirizzo o un telefono ⇒ trattenuto', async () => {
    const generic = await candidate(A, { sender_address: 'mario@gmail.com', sender_name: 'mario@gmail.com', subject: null, excerpt: null });
    const facts = await readMailTriageFacts(db, { organizationId: A.org, candidateId: generic, now: new Date() });
    expect(facts.sender).toEqual({ domain: 'gmail.com', genericMailbox: true, displayName: null, displayNameWithheld: true });
    expect(facts.checks.sameDomain).toBeNull();
    expect(facts.checks.sameDomainSkipped).toBe('GENERIC_MAILBOX');
    expect(facts.message).toMatchObject({ subject: null, excerpt: null });
    const phone = await candidate(A, { sender_name: 'Chiamami al +39 081 1234567' });
    const withheld = await readMailTriageFacts(db, { organizationId: A.org, candidateId: phone, now: new Date() });
    expect(withheld.sender).toMatchObject({ displayName: null, displayNameWithheld: true });
    expect(JSON.stringify(withheld)).not.toContain('1234567');
  });

  it('candidato di un’altra azienda ⇒ mancante; già deciso ⇒ non più in attesa', async () => {
    const theirs = await candidate(B);
    await expect(readMailTriageFacts(db, { organizationId: A.org, candidateId: theirs, now: new Date() })).rejects.toBeInstanceOf(MailTriageSubjectMissing);
    const decided = await candidate(A);
    await decide(decided, A);
    await expect(readMailTriageFacts(db, { organizationId: A.org, candidateId: decided, now: new Date() })).rejects.toBeInstanceOf(
      MailTriageSubjectNotPending,
    );
  });
});

describe('ultimo smistamento, filtro e lotto', () => {
  afterEach(async () => {
    await closeActive();
    await closePending();
  });

  const filtered = async (filter: Parameters<typeof mailTriageFilterCondition>[0]): Promise<string[]> => {
    const rows = await db
      .select({ id: schema.mailLeadCandidates.id })
      .from(schema.mailLeadCandidates)
      .where(and(eq(schema.mailLeadCandidates.organizationId, A.org), eq(schema.mailLeadCandidates.status, 'pending'), mailTriageFilterCondition(filter)));
    return rows.map((row) => row.id).sort();
  };

  it('l’ultimo smistamento conta: etichetta del completato, in corso, mai o non riuscito', async () => {
    const [spam, inProgress, never, failed, redone] = [await candidate(A), await candidate(A), await candidate(A), await candidate(A), await candidate(A)];
    const spamOutput: MailTriageReportOutput = { label: 'spam', confidence: 'alta', reason: 'Pubblicità.', suggestedAction: 'scarta', discardReason: 'Pubblicità' };
    const doneId = await queued(A, { mail_candidate_id: spam });
    await set(doneId, running());
    await completed(A, doneId, checkMailTriage(spamOutput, INPUT), spamOutput);
    await queued(A, { mail_candidate_id: inProgress });
    const failedId = await queued(A, { mail_candidate_id: failed });
    await set(failedId, { status: 'failed', outcome_code: 'QUEUE_EXPIRED', finished_at: new Date() });
    // Completato e poi chiesto di nuovo: l'ultimo è quello in coda.
    const old = await queued(A, { mail_candidate_id: redone, requested_at: new Date(Date.now() - 120_000) });
    await set(old, running());
    await completed(A, old, checkMailTriage(OUTPUT, INPUT));
    await queued(A, { mail_candidate_id: redone });

    const latest = await latestMailTriages(db, A.org, [spam, inProgress, never, failed, redone]);
    expect(latest.get(spam)).toMatchObject({ status: 'completed', output: spamOutput });
    expect(latest.get(inProgress)?.status).toBe('queued');
    expect(latest.has(never)).toBe(false);
    expect(latest.get(redone)?.status).toBe('queued');
    expect(await latestMailTriages(db, B.org, [spam])).toEqual(new Map());

    expect(await filtered('spam')).toEqual([spam]);
    expect(await filtered('altro')).toEqual([]);
    expect(await filtered('pending')).toEqual([inProgress, redone].sort());
    expect(await filtered('none')).toEqual([never, failed].sort());

    const plan = await planMailTriageBatch(db, { organizationId: A.org });
    expect(plan).toMatchObject({ eligibleTotal: 2, skipped: { ALREADY_TRIAGED: 1, IN_PROGRESS: 2, OVER_LIMIT: 0, NOT_PENDING: 0 }, limit: 20 });
    expect([...plan.eligibleIds].sort()).toEqual([never, failed].sort());
  });

  it('lotto: dal più recente, al più il tetto, una transazione con i lavori; un secondo lotto non ripete', async () => {
    const ids: string[] = [];
    for (let index = 0; index < 4; index += 1) ids.push(await candidate(A));
    const otherOrg = await candidate(B);
    const jobs: string[] = [];
    const sender = async (_tx: unknown, job: { reportId: string }) => {
      jobs.push(job.reportId);
    };
    const now = new Date();
    const first = await requestMailTriageBatch(db, sender, { organizationId: A.org, userId: A.user, now, limit: 3 });
    expect(first.rows.map((row) => row.mailCandidateId)).toEqual([ids[3], ids[2], ids[1]]);
    expect(first.skipped).toEqual({ ALREADY_TRIAGED: 0, IN_PROGRESS: 0, OVER_LIMIT: 1, NOT_PENDING: 0 });
    expect(jobs).toEqual(first.rows.map((row) => row.id));
    expect(first.rows.every((row) => row.status === 'queued' && row.origin === 'manual' && row.requestedBy === A.user)).toBe(true);

    const second = await requestMailTriageBatch(db, sender, { organizationId: A.org, userId: A.user, now, limit: 3 });
    expect(second.rows.map((row) => row.mailCandidateId)).toEqual([ids[0]]);
    expect(second.skipped).toMatchObject({ IN_PROGRESS: 3, OVER_LIMIT: 0 });
    const [count] = await sql`select count(*)::int as n from agent_reports where mail_candidate_id = ${otherOrg}`;
    expect(count?.n).toBe(0);
    const empty = await requestMailTriageBatch(db, sender, { organizationId: A.org, userId: A.user, now });
    expect(empty.rows).toEqual([]);
  });

  it('un errore inatteso nel lotto annulla tutto', async () => {
    await candidate(A);
    await candidate(A);
    let calls = 0;
    const failing = async () => {
      calls += 1;
      if (calls === 2) throw new Error('coda non raggiungibile');
    };
    await expect(requestMailTriageBatch(db, failing, { organizationId: A.org, userId: A.user, now: new Date() })).rejects.toThrow('coda non raggiungibile');
    const [count] = await sql`select count(*)::int as n from agent_reports where organization_id = ${A.org} and status = 'queued'`;
    expect(count?.n).toBe(0);
  });
});
