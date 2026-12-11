import { randomUUID } from 'node:crypto';
import { AGENT_REPORT_LEASE_SECONDS, AGENT_REPORT_QUEUED_EXPIRY_SECONDS, type SystemReportOutput } from '@iconweave/contracts';
import { payloadHash } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  AgentReportError,
  claimAgentReport,
  createDatabase,
  type Database,
  expireStaleReports,
  failQueuedAgentReport,
  finishAgentReport,
  loadAgentReport,
  recordDeniedModelCall,
  requestAgentReport,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Rapporti degli agenti (migrazione 0023) su PostgreSQL reale: nascono `queued`, transizioni solo in avanti, un solo
// rapporto in coda o in corso per azienda e compito, dati in ingresso da `running` in poi e poi fissi, rapporto solo se
// completato, un rapporto finito non cambia più, nessuna cancellazione, ogni riferimento nella stessa azienda. Poi la
// richiesta (riga e lavoro nella stessa transazione), la presa in carico e la scadenza.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agents: {} as Record<string, string> };
const B = { org: '', user: '', agents: {} as Record<string, string> };
const TASK = 'cto.system_report';
const INPUT = { schemaVersion: 1, conteggio: 3 };
const OUTPUT: SystemReportOutput = { summary: 'Tutto in ordine.', status: 'ok', findings: [], suggestions: [] };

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

/** Messaggio dell'errore del database (anche avvolto da Drizzle) con il nome del vincolo. */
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

type Owner = typeof A;

/**
 * Riga `queued` inserita a mano (le prove dei vincoli non passano dalla funzione di richiesta). L'istante della
 * richiesta è esplicito e un minuto nel passato: i tempi successivi (`started_at`, `finished_at`) li scrive questo
 * processo con `new Date()`, quindi non si confrontano mai con il `now()` del database, che ha i microsecondi e un
 * orologio suo (nello stesso millisecondo `started_at` risultava prima di `requested_at`).
 */
async function queued(owner: Owner = A, fields: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql`insert into agent_reports ${sql({
    organization_id: owner.org,
    agent_id: owner.agents.cto as string,
    task_key: TASK,
    requested_by: owner.user,
    requested_at: new Date(Date.now() - 60_000),
    ...fields,
  })} returning id`;
  return row?.id as string;
}

/**
 * Chiude le righe ancora in coda o in corso delle due aziende, così una prova di vincoli che fallisce a metà non lascia
 * una riga attiva che faccia fallire a cascata le successive (indice unico parziale). Non tocca le asserzioni.
 */
async function closeActive(): Promise<void> {
  await sql`update agent_reports set status = 'failed', outcome_code = 'QUEUE_EXPIRED', finished_at = now() + interval '1 second'
    where organization_id in (${A.org}, ${B.org}) and status = 'queued'`;
  await sql`update agent_reports set status = 'failed', outcome_code = 'TIMEOUT', lease_until = null,
      finished_at = greatest(now(), started_at) + interval '1 second'
    where organization_id in (${A.org}, ${B.org}) and status = 'running'`;
}

const set = (id: string, fields: Record<string, unknown>) => sql`update agent_reports set ${sql(fields as never)} where id = ${id}`;

const running = () => ({
  status: 'running',
  started_at: new Date(),
  lease_until: new Date(Date.now() + 60_000),
  input: sql.json(INPUT),
  input_hash: payloadHash(INPUT),
});

/** Chiamata al modello registrata (negata: basta come riga del registro), per agente e compito indicati. */
async function modelCall(owner: Owner, agentKey = 'cto', taskKey = TASK): Promise<string> {
  return recordDeniedModelCall(db, {
    organizationId: owner.org,
    agentKey,
    taskKey,
    denyCode: 'MODEL_NOT_ASSIGNED',
    agentId: owner.agents[agentKey] as string,
    now: new Date(),
  });
}

async function catalogEntry(owner: Owner): Promise<string> {
  const [row] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, active, version, created_by)
    values (${owner.org}, ${`voce-${randomUUID().slice(0, 8)}`}, 'Modello di prova', 'anthropic_api', 'claude-opus-5-5', '{}'::jsonb,
      'standard', true, '5', '25', 'USD', '2026-11-17', '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, true, 1,
      ${owner.user})
    returning id`;
  return row?.id as string;
}

/** Porta a `completed` un rapporto in corso con i campi minimi validi. */
async function complete(owner: Owner, id: string): Promise<void> {
  await set(id, {
    status: 'completed',
    finished_at: new Date(Date.now() + 1000),
    lease_until: null,
    output: sql.json(OUTPUT),
    model_call_ids: [await modelCall(owner)],
    model_entry_id: await catalogEntry(owner),
    region: 'us',
    forced: false,
    estimated_cost: '0.0123',
    currency: 'USD',
  });
}

describe('schema', () => {
  it('una tabella nuova con l’indice unico parziale', async () => {
    const [table] = await sql`select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_name = 'agent_reports'`;
    expect(table?.n).toBe(1);
    const [index] = await sql`select indexdef from pg_indexes where indexname = 'agent_reports_active_uq'`;
    const keys = await sql`select conname, pg_get_constraintdef(oid) as def from pg_constraint
      where conrelid = 'agent_reports'::regclass and contype = 'f' order by conname`;
    expect(keys.map((k) => [k.conname, k.def])).toEqual([
      ['agent_reports_agent_id_fkey', 'FOREIGN KEY (organization_id, agent_id) REFERENCES agents(organization_id, id)'],
      ['agent_reports_agent_task_id_fkey', 'FOREIGN KEY (organization_id, agent_task_id) REFERENCES agent_tasks(organization_id, id)'],
      // 0069: passo di una catena commerciale (stessa azienda)
      ['agent_reports_commercial_chain_fkey', 'FOREIGN KEY (organization_id, commercial_chain_id) REFERENCES commercial_chains(organization_id, id)'],
      ['agent_reports_initiative_id_fkey', 'FOREIGN KEY (organization_id, initiative_id) REFERENCES initiatives(organization_id, id)'],
      ['agent_reports_lead_id_fkey', 'FOREIGN KEY (organization_id, lead_id) REFERENCES leads(organization_id, id)'],
      ['agent_reports_mail_candidate_id_fkey', 'FOREIGN KEY (organization_id, mail_candidate_id) REFERENCES mail_lead_candidates(organization_id, id)'],
      ['agent_reports_model_entry_id_fkey', 'FOREIGN KEY (organization_id, model_entry_id) REFERENCES model_catalog_entries(organization_id, id)'],
      ['agent_reports_opportunity_id_fkey', 'FOREIGN KEY (organization_id, opportunity_id) REFERENCES opportunities(organization_id, id)'],
      ['agent_reports_organization_id_fkey', 'FOREIGN KEY (organization_id) REFERENCES organizations(id)'],
      ['agent_reports_requested_by_fkey', 'FOREIGN KEY (organization_id, requested_by) REFERENCES users(organization_id, id)'],
      // 0063: ripresa di un rapporto interrotto (stessa azienda) e istanza del worker che l'ha preso (del sistema)
      ['agent_reports_resumes_report_fkey', 'FOREIGN KEY (organization_id, resumes_report_id) REFERENCES agent_reports(organization_id, id)'],
      ['agent_reports_worker_instance_id_fkey', 'FOREIGN KEY (worker_instance_id) REFERENCES worker_instances(id)'],
    ]);
    // dalla 0027 l'indice vale per i compiti senza soggetto; quelli con un lead (0027), un candidato della posta (0028) o
    // una trattativa (0029) o un'iniziativa (0046) hanno il loro
    expect(index?.indexdef).toMatch(
      /UNIQUE INDEX .* \(organization_id, task_key\) WHERE \(\(status = ANY \(ARRAY\['queued'::text, 'running'::text\]\)\) AND \(lead_id IS NULL\) AND \(mail_candidate_id IS NULL\) AND \(opportunity_id IS NULL\) AND \(initiative_id IS NULL\) AND \(agent_task_id IS NULL\)\)/,
    );
  });
});

describe('nascita', () => {
  afterEach(closeActive);

  it('nasce queued, senza dati né esito', async () => {
    const id = await queued();
    const [row] = await sql`select * from agent_reports where id = ${id}`;
    expect(row).toMatchObject({ status: 'queued', input: null, output: null, started_at: null, finished_at: null, model_call_ids: [] });
    await set(id, { status: 'failed', outcome_code: 'QUEUE_EXPIRED', finished_at: new Date(Date.now() + 1000) });
  });

  it('non nasce in un altro stato', async () => {
    expect(await rejection(queued(A, { ...running() }))).toMatch(/nasce queued/);
  });

  it('il compito deve essere dell’agente', async () => {
    expect(await rejection(queued(A, { agent_id: A.agents.cfo }))).toMatch(/non è dell'agente cfo/);
    expect(await rejection(queued(A, { task_key: 'cto.Rapporto' }))).toMatch(/agent_reports_task_key_ck/);
  });

  it('agente, utente e voce del catalogo della stessa azienda', async () => {
    // L'agente di un'altra azienda non si trova nella stessa: lo ferma già il trigger (la chiave composta resta sotto).
    expect(await rejection(queued(A, { agent_id: B.agents.cto }))).toMatch(/non è dell'agente \?/);
    expect(await rejection(queued(A, { requested_by: B.user }))).toMatch(/agent_reports_requested_by_fkey/);
    const id = await queued();
    await set(id, running());
    const entryB = await catalogEntry(B);
    expect(
      await rejection(set(id, { status: 'failed', outcome_code: 'TIMEOUT', finished_at: new Date(Date.now() + 1000), lease_until: null, model_entry_id: entryB })),
    ).toMatch(/agent_reports_model_entry_id_fkey/);
    await set(id, { status: 'failed', outcome_code: 'TIMEOUT', finished_at: new Date(Date.now() + 1000), lease_until: null });
  });

  it('un solo rapporto in coda o in corso per azienda e compito; un’altra azienda è libera', async () => {
    const first = await queued();
    expect(await rejection(queued())).toMatch(/agent_reports_active_uq/);
    await set(first, running());
    expect(await rejection(queued())).toMatch(/agent_reports_active_uq/);
    const other = await queued(B);
    await complete(A, first);
    const next = await queued();
    for (const id of [next, other]) await set(id, { status: 'denied', outcome_code: 'EMERGENCY_STOP', finished_at: new Date(Date.now() + 1000) });
  });
});

describe('transizioni', () => {
  afterEach(closeActive);

  it('queued → completed non ammessa; queued → running solo con dati, impronta e lease', async () => {
    const id = await queued();
    expect(await rejection(set(id, { status: 'completed' }))).toMatch(/transizione queued → completed non ammessa/);
    expect(await rejection(set(id, { status: 'running', started_at: new Date(), lease_until: new Date(Date.now() + 1000) }))).toMatch(
      /agent_reports_input_ck/,
    );
    expect(
      await rejection(set(id, { status: 'running', started_at: new Date(), input: sql.json(INPUT), input_hash: payloadHash(INPUT) })),
    ).toMatch(/agent_reports_lease_ck/);
    expect(await rejection(set(id, { ...running(), input_hash: 'impronta' }))).toMatch(/agent_reports_input_ck/);
    expect(await rejection(set(id, { ...running(), input: sql.json([1, 2]) }))).toMatch(/agent_reports_input_ck/);
    await set(id, running());
    expect(await rejection(set(id, { status: 'queued', started_at: null, input: null, input_hash: null, lease_until: null }))).toMatch(
      /transizione running → queued non ammessa/,
    );
    await complete(A, id);
  });

  it('i dati in ingresso non cambiano dopo la presa in carico', async () => {
    const id = await queued();
    await set(id, running());
    const other = { ...INPUT, conteggio: 4 };
    expect(
      await rejection(set(id, { status: 'failed', outcome_code: 'TIMEOUT', finished_at: new Date(Date.now() + 1000), lease_until: null, input: sql.json(other), input_hash: payloadHash(other) })),
    ).toMatch(/i dati in ingresso non cambiano/);
    expect(await rejection(set(id, { lease_until: new Date(Date.now() + 120_000) }))).toMatch(/transizione running → running non ammessa/);
    await set(id, { status: 'failed', outcome_code: 'TIMEOUT', finished_at: new Date(Date.now() + 1000), lease_until: null });
  });

  it('rapporto solo se completato; completato con modello, costo e almeno una chiamata', async () => {
    const id = await queued();
    await set(id, running());
    const finish = { finished_at: new Date(Date.now() + 1000), lease_until: null };
    expect(await rejection(set(id, { ...finish, status: 'failed', outcome_code: 'TIMEOUT', output: sql.json(OUTPUT) }))).toMatch(
      /agent_reports_output_ck/,
    );
    const model = {
      model_call_ids: [await modelCall(A)],
      model_entry_id: await catalogEntry(A),
      region: 'us',
      forced: false,
      estimated_cost: '0.0100',
      currency: 'USD',
    };
    expect(await rejection(set(id, { ...finish, ...model, status: 'completed' }))).toMatch(/agent_reports_output_ck/);
    expect(await rejection(set(id, { ...finish, ...model, status: 'completed', output: sql.json(['testo']) }))).toMatch(
      /agent_reports_output_ck/,
    );
    expect(await rejection(set(id, { ...finish, status: 'completed', output: sql.json(OUTPUT) }))).toMatch(/agent_reports_model_ck/);
    expect(await rejection(set(id, { ...finish, status: 'failed' }))).toMatch(/agent_reports_outcome_ck/);
    expect(await rejection(set(id, { ...finish, status: 'failed', outcome_code: 'errore libero' }))).toMatch(/agent_reports_outcome_ck/);
    expect(await rejection(set(id, { status: 'failed', outcome_code: 'TIMEOUT', lease_until: null }))).toMatch(/agent_reports_finished_ck/);
    await complete(A, id);
    const [row] = await sql`select status, output, region, currency from agent_reports where id = ${id}`;
    expect(row).toMatchObject({ status: 'completed', output: OUTPUT, region: 'us', currency: 'USD' });
  });

  it('un rapporto finito non cambia e non si cancella; nessun rapporto si cancella', async () => {
    const done = await queued();
    await set(done, running());
    await complete(A, done);
    expect(await rejection(set(done, { status: 'failed', outcome_code: 'TIMEOUT', output: null }))).toMatch(/già finito \(completed\)/);
    expect(await rejection(set(done, { output: sql.json({ ...OUTPUT, summary: 'Altro' }) }))).toMatch(/già finito/);
    expect(await rejection(sql`delete from agent_reports where id = ${done}`)).toMatch(/non si cancella/);
    const denied = await queued();
    await set(denied, { status: 'denied', outcome_code: 'EMERGENCY_STOP', finished_at: new Date(Date.now() + 1000) });
    expect(await rejection(set(denied, running()))).toMatch(/già finito \(denied\)/);
    const pending = await queued();
    expect(await rejection(sql`delete from agent_reports where id = ${pending}`)).toMatch(/non si cancella/);
    await set(pending, { status: 'failed', outcome_code: 'QUEUE_EXPIRED', finished_at: new Date(Date.now() + 1000) });
  });

  it('chiamate al modello solo della stessa azienda, dello stesso agente e dello stesso compito', async () => {
    const id = await queued();
    await set(id, running());
    const fail = (calls: string[]) =>
      set(id, { status: 'failed', outcome_code: 'TIMEOUT', finished_at: new Date(Date.now() + 1000), lease_until: null, model_call_ids: calls });
    expect(await rejection(fail([await modelCall(B)]))).toMatch(/altra azienda, agente o compito/);
    expect(await rejection(fail([await modelCall(A, 'cto', 'cto.coding')]))).toMatch(/altra azienda, agente o compito/);
    expect(await rejection(fail([await modelCall(A, 'cfo', 'cfo.commentary')]))).toMatch(/altra azienda, agente o compito/);
    expect(await rejection(fail([randomUUID()]))).toMatch(/altra azienda, agente o compito/);
    await fail([await modelCall(A), await modelCall(A)]);
  });

  it('in coda o in corso nessun modello né chiamata', async () => {
    const id = await queued();
    expect(await rejection(set(id, { ...running(), model_call_ids: [await modelCall(A)] }))).toMatch(/agent_reports_model_ck/);
    expect(await rejection(set(id, { ...running(), region: 'us' }))).toMatch(/agent_reports_model_ck/);
    await set(id, { status: 'failed', outcome_code: 'QUEUE_EXPIRED', finished_at: new Date(Date.now() + 1000) });
  });
});

describe('richiesta, presa in carico, esito e scadenza', () => {
  const now = () => new Date(Date.now() + 5_000);
  const jobs: Array<{ organizationId: string; reportId: string }> = [];
  const send = async (_tx: unknown, job: { organizationId: string; reportId: string }) => {
    jobs.push(job);
  };

  async function code(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
    } catch (error) {
      if (error instanceof AgentReportError) return error.code;
      throw error;
    }
    throw new Error('Nessun errore');
  }

  it('compito non ammesso ⇒ AGENT_REPORT_TASK_NOT_ALLOWED, nulla scritto', async () => {
    const before = await sql`select count(*)::int as n from agent_reports`;
    for (const taskKey of ['cto.coding', 'ceo.commentary', '__proto__', 'sconosciuto']) {
      expect(await code(requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey, now: now() }))).toBe(
        'AGENT_REPORT_TASK_NOT_ALLOWED',
      );
    }
    expect(await sql`select count(*)::int as n from agent_reports`).toEqual(before);
  });

  it('riga queued e lavoro nella stessa transazione: se l’accodamento fallisce, nessuna riga', async () => {
    const failing = async () => {
      throw new Error('coda non disponibile');
    };
    await expect(requestAgentReport(db, failing, { organizationId: A.org, userId: A.user, taskKey: TASK, now: now() })).rejects.toThrow(
      'coda non disponibile',
    );
    const [open] = await sql`select count(*)::int as n from agent_reports where organization_id = ${A.org} and status in ('queued', 'running')`;
    expect(open?.n).toBe(0);
  });

  it('accoda; una seconda richiesta ⇒ AGENT_REPORT_PENDING con il rapporto in corso; l’altra azienda è libera', async () => {
    jobs.length = 0;
    const row = await requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: TASK, now: now() });
    expect(row).toMatchObject({ status: 'queued', taskKey: TASK, agentId: A.agents.cto, requestedBy: A.user });
    expect(jobs).toEqual([{ organizationId: A.org, reportId: row.id }]);
    try {
      await requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: TASK, now: now() });
      throw new Error('attesa AGENT_REPORT_PENDING');
    } catch (error) {
      expect(error).toBeInstanceOf(AgentReportError);
      expect(error).toMatchObject({ code: 'AGENT_REPORT_PENDING', reportId: row.id });
    }
    const other = await requestAgentReport(db, send, { organizationId: B.org, userId: B.user, taskKey: TASK, now: now() });
    expect(other.organizationId).toBe(B.org);
    expect(jobs).toHaveLength(2);
    // Un'altra azienda non lo vede.
    expect(await loadAgentReport(db, B.org, row.id)).toBeNull();
    expect((await loadAgentReport(db, A.org, row.id))?.id).toBe(row.id);
    await failQueuedAgentReport(db, { organizationId: B.org, reportId: other.id, now: now(), outcomeCode: 'INPUT_INVALID' });
  });

  it('briefing del mattino: accodato per il CEO, indipendente dal rapporto tecnico in corso', async () => {
    jobs.length = 0;
    const cto = await requestAgentReport(db, send, { organizationId: B.org, userId: B.user, taskKey: TASK, now: now() });
    const briefing = await requestAgentReport(db, send, { organizationId: B.org, userId: B.user, taskKey: 'ceo.briefing', now: now() });
    expect(briefing).toMatchObject({ status: 'queued', taskKey: 'ceo.briefing', agentId: B.agents.ceo, requestedBy: B.user });
    expect(jobs).toEqual([
      { organizationId: B.org, reportId: cto.id },
      { organizationId: B.org, reportId: briefing.id },
    ]);
    expect(await code(requestAgentReport(db, send, { organizationId: B.org, userId: B.user, taskKey: 'ceo.briefing', now: now() }))).toBe(
      'AGENT_REPORT_PENDING',
    );
    for (const reportId of [cto.id, briefing.id]) {
      await failQueuedAgentReport(db, { organizationId: B.org, reportId, now: now(), outcomeCode: 'INPUT_INVALID' });
    }
  });

  it('richieste concorrenti ⇒ una sola riga', async () => {
    const results = await Promise.allSettled(
      [1, 2, 3].map(() => requestAgentReport(db, send, { organizationId: B.org, userId: B.user, taskKey: TASK, now: now() })),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results) if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'AGENT_REPORT_PENDING' });
    const [open] = await sql`select id from agent_reports where organization_id = ${B.org} and status = 'queued'`;
    await failQueuedAgentReport(db, { organizationId: B.org, reportId: open?.id as string, now: now(), outcomeCode: 'INPUT_INVALID' });
  });

  it('presa in carico una sola volta, solo nella sua azienda, con dati e impronta; esito una volta sola', async () => {
    const [open] = await sql`select id from agent_reports where organization_id = ${A.org} and status = 'queued'`;
    const id = open?.id as string;
    expect(await claimAgentReport(db, { organizationId: B.org, reportId: id, input: INPUT, now: now() })).toBeNull();
    const claimed = await claimAgentReport(db, { organizationId: A.org, reportId: id, input: INPUT, now: now() });
    expect(claimed).toMatchObject({ status: 'running', input: INPUT, inputHash: payloadHash(INPUT) });
    expect(new Date(claimed?.leaseUntil as string).getTime() - new Date(claimed?.startedAt as string).getTime()).toBe(
      AGENT_REPORT_LEASE_SECONDS * 1000,
    );
    expect(await claimAgentReport(db, { organizationId: A.org, reportId: id, input: INPUT, now: now() })).toBeNull();
    const callId = await modelCall(A);
    expect(
      await finishAgentReport(db, { organizationId: B.org, reportId: id, now: now(), outcome: { status: 'failed', outcomeCode: 'TIMEOUT', modelCallIds: [] } }),
    ).toBeNull();
    const failed = await finishAgentReport(db, {
      organizationId: A.org,
      reportId: id,
      now: now(),
      outcome: { status: 'denied', outcomeCode: 'MODEL_NOT_ASSIGNED', modelCallIds: [callId] },
    });
    expect(failed).toMatchObject({ status: 'denied', outcomeCode: 'MODEL_NOT_ASSIGNED', modelCallIds: [callId], leaseUntil: null });
    expect(
      await finishAgentReport(db, { organizationId: A.org, reportId: id, now: now(), outcome: { status: 'failed', outcomeCode: 'TIMEOUT', modelCallIds: [] } }),
    ).toBeNull();
  });

  it('lease scaduto ⇒ failed LEASE_EXPIRED alla richiesta successiva, che accoda un rapporto nuovo', async () => {
    const first = await requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: TASK, now: now() });
    await claimAgentReport(db, { organizationId: A.org, reportId: first.id, input: INPUT, now: now(), leaseSeconds: 1 });
    expect(await code(requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: TASK, now: now() }))).toBe(
      'AGENT_REPORT_PENDING',
    );
    const later = new Date(Date.now() + 60_000);
    const second = await requestAgentReport(db, send, { organizationId: A.org, userId: A.user, taskKey: TASK, now: later });
    expect(await loadAgentReport(db, A.org, first.id)).toMatchObject({ status: 'failed', outcomeCode: 'LEASE_EXPIRED', leaseUntil: null });
    // L'esito tardivo del lavoro scaduto si scarta.
    expect(
      await finishAgentReport(db, {
        organizationId: A.org,
        reportId: first.id,
        now: later,
        outcome: { status: 'failed', outcomeCode: 'TIMEOUT', modelCallIds: [] },
      }),
    ).toBeNull();
    expect(second.status).toBe('queued');
  });

  it('in coda da troppo ⇒ failed QUEUE_EXPIRED dal controllo periodico (tutte le aziende), il resto non cambia', async () => {
    const [open] = await sql`select id from agent_reports where organization_id = ${A.org} and status = 'queued'`;
    const fresh = await requestAgentReport(db, send, { organizationId: B.org, userId: B.user, taskKey: TASK, now: new Date(Date.now() + 3_600_000) });
    const closed = await expireStaleReports(db, { now: new Date(Date.now() + (AGENT_REPORT_QUEUED_EXPIRY_SECONDS + 600) * 1000) });
    expect(closed.map((r) => [r.id, r.status, r.outcomeCode])).toEqual([[open?.id, 'failed', 'QUEUE_EXPIRED']]);
    expect((await loadAgentReport(db, B.org, fresh.id))?.status).toBe('queued');
    await failQueuedAgentReport(db, { organizationId: B.org, reportId: fresh.id, now: new Date(Date.now() + 3_700_000), outcomeCode: 'INPUT_INVALID' });
  });
});
