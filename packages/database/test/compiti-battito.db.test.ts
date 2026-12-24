import { AGENT_REPORT_MESSAGE_COUNT, AGENT_REPORT_TASKS, type AgentTaskUpdateOutput, checkAgentTaskUpdate } from '@iconweave/contracts';
import { formatEurAmount, HEARTBEAT_INTERVAL_MINUTES, HEARTBEAT_INTERVALS, type HeartbeatInterval, maxCallCostEur, payloadHash } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addAgentTaskNote,
  agentUpdateSpending,
  AgentReportError,
  AgentTaskSubjectAgentMismatch,
  AgentTaskSubjectClosed,
  budgetLimitsFromRow,
  createAgentTask,
  createDatabase,
  type Database,
  finishModelCall,
  insertAgentBudgetVersion,
  insertModelBudgetVersion,
  latestHeartbeatVersion,
  latestModelBudget,
  loadAgentTask,
  loadHeartbeatSkips,
  type ModelCallTarget,
  readAgentTaskSpending,
  readAgentTaskUpdateFacts,
  recordStartedModelCall,
  requestAgentReport,
  runAgentTaskHeartbeatTick,
  setAgentTaskHeartbeat,
  transitionAgentTask,
  updateAgentTask,
  writeHeartbeatSkip,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';
import { completedPlanningReport } from './planning-report.js';

// Compiti degli agenti, note e battito (migrazione 0060) su PostgreSQL reale: origine e stato alla nascita, transizioni
// ammesse e vietate imposte dal trigger con la riga nella storia (vincolo differito), motivo obbligatorio, contenuto
// fermo fuori dagli stati aperti, note in sola aggiunta, versioni del battito in fila, salti riscritti solo al cambio di
// motivo, rapporti di aggiornamento legati al compito (origine `heartbeat`, uno solo in corso per compito), isolamento
// tra aziende. Poi il giro del battito: ogni intervallo, ogni motivo di salto, due giri in corsa.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;

interface Org {
  org: string;
  user: string;
  agents: Record<string, string>;
  budget: string | null;
  entry: string | null;
}
const A: Org = { org: '', user: '', agents: {}, budget: null, entry: null };
const B: Org = { org: '', user: '', agents: {}, budget: null, entry: null };
/** Mercoledì 18/11/2026 alle 10:00 di Roma. */
const T0 = new Date('2026-11-18T09:00:00.000Z');
const MIN = 60_000;
const HOUR = 60 * MIN;
const at = (ms: number) => new Date(T0.getTime() + ms);
const noSend = async () => undefined;
let orgCounter = 0;

async function newOrg(name: string): Promise<Org> {
  orgCounter += 1;
  const seeded = await seedOwner(db, {
    organizationName: `Compiti ${name} ${orgCounter}`,
    email: `compiti-${orgCounter}@example.test`,
    fullName: `Utente ${name}`,
  });
  const target: Org = { org: seeded.organizationId, user: seeded.userId, agents: {}, budget: null, entry: null };
  for (const row of await sql`select key, id from agents where organization_id = ${target.org}`) target.agents[row.key as string] = row.id as string;
  return target;
}

async function setBudget(target: Org, fields: Partial<{ monthly: string; daily: string; perCall: string }> = {}): Promise<void> {
  const [latest] = await sql`select coalesce(max(version), 0)::int as v from model_budget_versions where organization_id = ${target.org}`;
  const row = await insertModelBudgetVersion(db, {
    organizationId: target.org,
    userId: target.user,
    version: (latest?.v as number) + 1,
    monthlyLimitEur: fields.monthly ?? '100.00',
    dailyLimitEur: fields.daily ?? '50.00',
    perCallLimitEur: fields.perCall ?? '10.00',
    usdEurRate: '0.92',
    alertThresholds: [],
    reason: 'Tetto di prova',
    now: new Date(T0.getTime() - 30 * 24 * HOUR),
  });
  target.budget = row.id;
}

async function assignModel(target: Org, agentKey: string): Promise<void> {
  const [entry] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, version, created_by)
    values (${target.org}, ${`voce-${agentKey}`}, 'Modello', 'anthropic_bedrock', 'eu.anthropic.claude-opus-5-5', '{"awsRegion": "eu-west-1"}'::jsonb,
      'standard', true, '5', '25', 'USD', '2026-11-17', '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, 1, ${target.user})
    returning id`;
  await sql`insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
    values (${target.org}, ${target.agents[agentKey] as string}, 1, ${entry?.id as string}, 'medium', ${target.user})`;
  target.entry = entry?.id as string;
}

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

function taskInput(target: Org, fields: Partial<Parameters<typeof createAgentTask>[1]> = {}): Parameters<typeof createAgentTask>[1] {
  return {
    organizationId: target.org,
    userId: target.user,
    now: T0,
    agentKey: 'cto',
    title: 'Controllare le prove lente',
    description: 'Guardare perché le prove su PostgreSQL impiegano più di prima.',
    deadline: null,
    maxCostEur: null,
    heartbeatEnabled: false,
    initiativeId: null,
    opportunityId: null,
    leadId: null,
    clientId: null,
    ...fields,
  };
}

const OUTPUT: AgentTaskUpdateOutput = {
  summary: 'Il compito è avviato.',
  progress: 'Risulta descritto il problema.',
  nextStep: 'Raccogliere le durate delle prove.',
  questions: [],
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'Non ci sono ostacoli nei dati.',
  closure: null,
  proposedEmail: null,
  replies: [],
  proposedSubtasks: [],
};

/** Chiamata al modello dell'agente sul compito di aggiornamento, partita e (se c'è il costo) chiusa. */
async function modelCall(target: Org, agentKey: string, startedAt: Date, reserved: string, cost: string | null): Promise<string> {
  const [assignment] = await sql`select id, primary_entry_id from model_assignments where organization_id = ${target.org}
    and agent_id = ${target.agents[agentKey] as string} order by version desc limit 1`;
  const callId = await recordStartedModelCall(db, {
    organizationId: target.org,
    agentKey,
    taskKey: `${agentKey}.task_update`,
    target: {
      agentId: target.agents[agentKey] as string,
      dataClass: 'confidential',
      assignmentId: assignment?.id as string,
      entryId: assignment?.primary_entry_id as string,
      route: 'anthropic_bedrock',
      modelId: 'eu.anthropic.claude-opus-5-5',
      region: 'eu',
      overrideId: null,
      attempt: 1,
    },
    now: startedAt,
    reservation: { budgetVersionId: target.budget as string, reservedEur: reserved },
  });
  if (cost !== null) {
    await finishModelCall(db, {
      organizationId: target.org,
      callId,
      startedAt,
      finishedAt: new Date(startedAt.getTime() + 500),
      outcome: { status: 'completed', usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0, estimatedCost: '0.0100', currency: 'USD' } },
      costEur: cost,
    });
  }
  return callId;
}

/** Prende in carico e chiude un aggiornamento con i dati letti adesso (completato con i controlli, o non riuscito). */
async function finishUpdate(target: Org, reportId: string, finishedAt: Date, status: 'completed' | 'failed' = 'completed'): Promise<void> {
  const [report] = await sql`select agent_task_id, task_key from agent_reports where id = ${reportId}`;
  const agentKey = (report?.task_key as string).split('.')[0] as 'cto';
  const facts = await readAgentTaskUpdateFacts(db, { organizationId: target.org, now: finishedAt, agentTaskId: report?.agent_task_id as string, agentKey });
  const startedAt = new Date(finishedAt.getTime() - 1000);
  await sql`update agent_reports set ${sql({
    status: 'running',
    started_at: startedAt,
    lease_until: new Date(finishedAt.getTime() + HOUR),
    input: sql.json(facts as never),
    input_hash: payloadHash(facts as never),
  } as never)} where id = ${reportId}`;
  if (status === 'failed') {
    await sql`update agent_reports set ${sql({ status: 'failed', outcome_code: 'TIMEOUT', finished_at: finishedAt, lease_until: null } as never)} where id = ${reportId}`;
    return;
  }
  await sql`update agent_reports set ${sql({
    status: 'completed',
    finished_at: finishedAt,
    lease_until: null,
    output: sql.json(OUTPUT as never),
    output_checks: sql.json(checkAgentTaskUpdate(OUTPUT, facts) as never),
    model_call_ids: [await modelCall(target, agentKey, startedAt, '0.0100', '0.0100')],
    model_entry_id: target.entry,
    region: 'eu',
    forced: false,
    estimated_cost: '0.0100',
    currency: 'USD',
  } as never)} where id = ${reportId}`;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 2, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 8 });
  db = connection.db;
  closeDb = connection.close;
  Object.assign(A, await newOrg('A'));
  Object.assign(B, await newOrg('B'));
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

describe('schema', () => {
  it('tabelle (sette dalla 0068), chiavi composte e indici', async () => {
    const tables = await sql`select table_name from information_schema.tables where table_schema = 'public'
      and table_name like 'agent_task%' order by table_name`;
    expect(tables.map((t) => t.table_name)).toEqual([
      'agent_task_action_proposals',
      'agent_task_heartbeat_skips',
      'agent_task_heartbeat_versions',
      'agent_task_note_answers',
      'agent_task_notes',
      'agent_task_proposals',
      'agent_task_takeovers',
      'agent_task_transitions',
      'agent_tasks',
    ]);
    const keys = await sql`select conname, pg_get_constraintdef(oid) as def from pg_constraint
      where conrelid = 'agent_tasks'::regclass and contype = 'f' order by conname`;
    expect(keys.map((k) => [k.conname, k.def])).toEqual([
      ['agent_tasks_agent_fkey', 'FOREIGN KEY (organization_id, agent_key) REFERENCES agents(organization_id, key)'],
      ['agent_tasks_client_id_fkey', 'FOREIGN KEY (organization_id, client_id) REFERENCES clients(organization_id, id)'],
      ['agent_tasks_created_by_fkey', 'FOREIGN KEY (organization_id, created_by) REFERENCES users(organization_id, id)'],
      ['agent_tasks_initiative_id_fkey', 'FOREIGN KEY (organization_id, initiative_id) REFERENCES initiatives(organization_id, id)'],
      ['agent_tasks_lead_id_fkey', 'FOREIGN KEY (organization_id, lead_id) REFERENCES leads(organization_id, id)'],
      ['agent_tasks_opportunity_id_fkey', 'FOREIGN KEY (organization_id, opportunity_id) REFERENCES opportunities(organization_id, id)'],
      ['agent_tasks_organization_id_fkey', 'FOREIGN KEY (organization_id) REFERENCES organizations(id)'],
      ['agent_tasks_parent_fkey', 'FOREIGN KEY (organization_id, parent_task_id) REFERENCES agent_tasks(organization_id, id)'],
      ['agent_tasks_proposed_by_report_fkey', 'FOREIGN KEY (organization_id, proposed_by_report_id) REFERENCES agent_reports(organization_id, id)'],
    ]);
    const [reportKey] = await sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'agent_reports_agent_task_id_fkey'`;
    expect(reportKey?.def).toBe('FOREIGN KEY (organization_id, agent_task_id) REFERENCES agent_tasks(organization_id, id)');
    const [active] = await sql`select indexdef from pg_indexes where indexname = 'agent_reports_active_agent_task_uq'`;
    expect(active?.indexdef).toMatch(/UNIQUE INDEX .* \(organization_id, agent_task_id\) WHERE/);
    const [skips] = await sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'agent_task_heartbeat_skips_task_uq'`;
    expect(skips?.def).toBe('UNIQUE (organization_id, agent_task_id)');
  });
});

describe('compiti', () => {
  it('nasce aperto alla versione 1 con la riga di storia; un altro agente o un collegamento di un’altra azienda no', async () => {
    const task = await createAgentTask(db, taskInput(A));
    expect(task).toMatchObject({ origin: 'owner', status: 'open', version: 1, heartbeatEnabled: false, createdBy: A.user });
    const history = await sql`select version, from_status, to_status, actor_user_id from agent_task_transitions where agent_task_id = ${task.id}`;
    expect(history).toEqual([{ version: 1, from_status: null, to_status: 'open', actor_user_id: A.user }]);
    const [client] = await sql`insert into clients (organization_id, kind, name) values (${B.org}, 'company', 'Cliente B') returning id`;
    await expect(createAgentTask(db, taskInput(A, { clientId: client?.id as string }))).rejects.toMatchObject({ code: 'AGENT_TASK_LINK_NOT_FOUND', field: 'clientId' });
    await sql`update agents set active = false where organization_id = ${A.org} and key = 'rnd'`;
    await expect(createAgentTask(db, taskInput(A, { agentKey: 'rnd' }))).rejects.toMatchObject({ code: 'AGENT_TASK_AGENT_INACTIVE' });
    await sql`update agents set active = true where organization_id = ${A.org} and key = 'rnd'`;
    // Altra azienda: non si trova.
    expect(await loadAgentTask(db, B.org, task.id)).toBeNull();
    expect(await transitionAgentTask(db, { organizationId: B.org, taskId: task.id, userId: B.user, now: T0, to: 'done', expectedVersion: 1, reason: null })).toBeNull();
    expect(await addAgentTaskNote(db, { organizationId: B.org, taskId: task.id, userId: B.user, body: 'x', now: T0 })).toBeNull();
  });

  it('vincoli della riga: origine e stato, autore, collegamento unico, testi, costo', async () => {
    const base = { organization_id: A.org, agent_key: 'cfo', title: 'T', description: 'D', created_at: T0, updated_at: T0 };
    expect(await rejection(sql`insert into agent_tasks ${sql({ ...base, origin: 'owner', status: 'proposed', created_by: A.user } as never)}`)).toMatch(/non nasce proposed/);
    expect(await rejection(sql`insert into agent_tasks ${sql({ ...base, origin: 'ceo', status: 'open' } as never)}`)).toMatch(/non nasce open/);
    expect(await rejection(sql`insert into agent_tasks ${sql({ ...base, origin: 'owner', status: 'open' } as never)}`)).toMatch(/agent_tasks_created_by_ck/);
    expect(await rejection(sql`insert into agent_tasks ${sql({ ...base, origin: 'owner', status: 'open', created_by: A.user, version: 2 } as never)}`)).toMatch(/versione 1/);
    expect(await rejection(sql`insert into agent_tasks ${sql({ ...base, origin: 'owner', status: 'open', created_by: A.user, agent_key: 'notifier' } as never)}`)).toMatch(/agent_tasks_agent_key_ck/);
    expect(await rejection(sql`insert into agent_tasks ${sql({ ...base, origin: 'owner', status: 'open', created_by: A.user, title: ' ' } as never)}`)).toMatch(/agent_tasks_title_ck/);
    expect(await rejection(sql`insert into agent_tasks ${sql({ ...base, origin: 'owner', status: 'open', created_by: A.user, max_cost_eur: '0' } as never)}`)).toMatch(/agent_tasks_max_cost_ck/);
    const [lead] = await sql`insert into leads (organization_id, source, received_at, legal_basis, contact_name, company_name) values (${A.org}, 'manual', ${T0}, 'Richiesta', 'Mario', 'Rossi Srl') returning id`;
    const [client] = await sql`insert into clients (organization_id, kind, name) values (${A.org}, 'company', 'Cliente A') returning id`;
    expect(
      await rejection(sql`insert into agent_tasks ${sql({ ...base, origin: 'owner', status: 'open', created_by: A.user, lead_id: lead?.id, client_id: client?.id } as never)}`),
    ).toMatch(/agent_tasks_link_ck/);
    // Senza la riga di storia il commit è rifiutato (vincolo differito).
    expect(await rejection(sql`insert into agent_tasks ${sql({ ...base, origin: 'owner', status: 'open', created_by: A.user } as never)}`)).toMatch(/non ha la sua riga nella storia/);
  });

  it('transizioni ammesse e vietate, motivo obbligatorio, compare-and-set sulla versione', async () => {
    const task = await createAgentTask(db, taskInput(A));
    const move = (to: Parameters<typeof transitionAgentTask>[1]['to'], expectedVersion: number, reason: string | null = null, now = at(MIN)) =>
      transitionAgentTask(db, { organizationId: A.org, taskId: task.id, userId: A.user, now, to, expectedVersion, reason });
    await expect(move('rejected', 1, 'no')).rejects.toMatchObject({ code: 'AGENT_TASK_TRANSITION_NOT_ALLOWED' });
    await expect(move('blocked', 1)).rejects.toMatchObject({ code: 'AGENT_TASK_REASON_REQUIRED', field: 'reason' });
    await expect(move('in_progress', 7)).rejects.toMatchObject({ code: 'AGENT_TASK_VERSION_CONFLICT', currentVersion: 1 });
    expect((await move('in_progress', 1))?.status).toBe('in_progress');
    expect((await move('blocked', 2, 'Manca l’accesso'))?.status).toBe('blocked');
    expect((await move('open', 3))?.status).toBe('open');
    expect((await move('done', 4))?.status).toBe('done');
    await expect(move('open', 5)).rejects.toMatchObject({ code: 'AGENT_TASK_TRANSITION_NOT_ALLOWED' });
    const history = await sql`select version, from_status, to_status, reason from agent_task_transitions where agent_task_id = ${task.id} order by version`;
    expect(history.map((h) => [h.version, h.from_status, h.to_status, h.reason])).toEqual([
      [1, null, 'open', null],
      [2, 'open', 'in_progress', null],
      [3, 'in_progress', 'blocked', 'Manca l’accesso'],
      [4, 'blocked', 'open', null],
      [5, 'open', 'done', null],
    ]);
    // Concluso: non cambia più, non si cancella, nessuna nota.
    expect(await rejection(sql`update agent_tasks set title = 'Altro', version = 6 where id = ${task.id}`)).toMatch(/concluso e non cambia più/);
    expect(await rejection(sql`delete from agent_tasks where id = ${task.id}`)).toMatch(/non si cancella/);
    await expect(addAgentTaskNote(db, { organizationId: A.org, taskId: task.id, userId: A.user, body: 'tardi', now: at(2 * MIN) })).rejects.toMatchObject({ code: 'AGENT_TASK_CLOSED' });
    await expect(updateAgentTask(db, { organizationId: A.org, taskId: task.id, now: at(2 * MIN), expectedVersion: 5, patch: { title: 'x' } })).rejects.toMatchObject({ code: 'AGENT_TASK_NOT_EDITABLE' });
  });

  it('ogni coppia di stati vietata dal trigger è rifiutata anche scritta a mano', async () => {
    const task = await createAgentTask(db, taskInput(A));
    // Dall'aperto: proposto e respinto non sono ammessi.
    for (const to of ['proposed', 'rejected']) {
      expect(await rejection(sql`update agent_tasks set status = ${to}, version = 2, updated_at = ${at(MIN)} where id = ${task.id}`)).toMatch(/non ammessa/);
    }
    // Cambio di stato che cambia anche il contenuto.
    expect(
      await rejection(sql`update agent_tasks set status = 'in_progress', title = 'Nuovo', version = 2, updated_at = ${at(MIN)} where id = ${task.id}`),
    ).toMatch(/non cambia il contenuto/);
    // Versione saltata.
    expect(await rejection(sql`update agent_tasks set title = 'Nuovo', version = 3 where id = ${task.id}`)).toMatch(/alza la versione di uno/);
  });

  it('proposta del CEO: si accetta o si respinge, solo dal proprietario', async () => {
    const reportId = await completedPlanningReport(sql, db, A, T0);
    const insertProposal = async (title: string) => {
      const [row] = await sql.begin(async (tx) => {
        const [created] = await tx`insert into agent_tasks ${tx({ organization_id: A.org, origin: 'ceo', agent_key: 'cmo', title, description: 'Proposta', status: 'proposed', proposed_by_report_id: reportId, created_at: T0, updated_at: T0 } as never)} returning id`;
        await tx`insert into agent_task_transitions ${tx({ organization_id: A.org, agent_task_id: created?.id, version: 1, to_status: 'proposed', actor_agent_key: 'ceo', created_at: T0 } as never)}`;
        return [created];
      });
      return row?.id as string;
    };
    const accepted = await insertProposal('Proposta uno');
    const refused = await insertProposal('Proposta due');
    await expect(
      requestAgentReport(db, noSend, { organizationId: A.org, taskKey: 'cmo.task_update', now: at(MIN), userId: A.user, agentTaskId: accepted }),
    ).rejects.toMatchObject({ code: 'AGENT_REPORT_SUBJECT_NOT_OPEN' });
    const opened = await transitionAgentTask(db, { organizationId: A.org, taskId: accepted, userId: A.user, now: at(MIN), to: 'open', expectedVersion: 1, reason: null });
    expect(opened?.status).toBe('open');
    await expect(
      transitionAgentTask(db, { organizationId: A.org, taskId: refused, userId: A.user, now: at(MIN), to: 'rejected', expectedVersion: 1, reason: null }),
    ).rejects.toMatchObject({ code: 'AGENT_TASK_REASON_REQUIRED' });
    expect((await transitionAgentTask(db, { organizationId: A.org, taskId: refused, userId: A.user, now: at(MIN), to: 'rejected', expectedVersion: 1, reason: 'Non serve' }))?.status).toBe('rejected');
    // Una transizione scritta a nome di un agente è rifiutata.
    const third = await insertProposal('Proposta tre');
    expect(
      await rejection(
        sql.begin(async (tx) => {
          await tx`update agent_tasks set status = 'open', version = 2, updated_at = ${at(MIN)} where id = ${third}`;
          await tx`insert into agent_task_transitions ${tx({ organization_id: A.org, agent_task_id: third, version: 2, from_status: 'proposed', to_status: 'open', actor_agent_key: 'ceo', created_at: at(MIN) } as never)}`;
        }),
      ),
    ).toMatch(/agent_task_transitions_owner_ck/);
  });

  it('modifica con compare-and-set, collegamento sostituito; storia e note in sola aggiunta', async () => {
    const task = await createAgentTask(db, taskInput(A));
    const [client] = await sql`insert into clients (organization_id, kind, name) values (${A.org}, 'company', 'Cliente T') returning id`;
    const [opportunity] = await sql`insert into opportunities (organization_id, client_id, title, stage) values (${A.org}, ${client?.id as string}, 'Trattativa A', 'open') returning id`;
    await expect(updateAgentTask(db, { organizationId: A.org, taskId: task.id, now: at(MIN), expectedVersion: 2, patch: { title: 'x' } })).rejects.toMatchObject({ code: 'AGENT_TASK_VERSION_CONFLICT' });
    const updated = await updateAgentTask(db, {
      organizationId: A.org,
      taskId: task.id,
      now: at(MIN),
      expectedVersion: 1,
      patch: { title: 'Titolo nuovo', opportunityId: opportunity?.id as string, heartbeatEnabled: true, maxCostEur: '3.50' },
    });
    expect(updated).toMatchObject({ version: 2, title: 'Titolo nuovo', opportunityId: opportunity?.id, heartbeatEnabled: true, maxCostEur: '3.50' });
    expect(await updateAgentTask(db, { organizationId: B.org, taskId: task.id, now: at(MIN), expectedVersion: 2, patch: { title: 'y' } })).toBeNull();
    const note = await addAgentTaskNote(db, { organizationId: A.org, taskId: task.id, userId: A.user, body: 'Prima nota', now: at(2 * MIN) });
    expect(await rejection(sql`update agent_task_notes set body = 'Altro' where id = ${note?.id as string}`)).toMatch(/non si modifica/);
    expect(await rejection(sql`delete from agent_task_notes where id = ${note?.id as string}`)).toMatch(/non si modifica/);
    expect(await rejection(sql`delete from agent_task_transitions where agent_task_id = ${task.id}`)).toMatch(/non si modifica né si cancella/);
    expect(await rejection(sql`insert into agent_task_notes ${sql({ organization_id: A.org, agent_task_id: task.id, body: ' ', created_by: A.user } as never)}`)).toMatch(/agent_task_notes_body_ck/);
  });
});

describe('battito: versioni e salti', () => {
  it('versioni in fila, sola aggiunta, intervallo obbligatorio se acceso, compare-and-set', async () => {
    const org = await newOrg('V');
    await expect(setAgentTaskHeartbeat(db, { organizationId: org.org, userId: org.user, now: T0, expectedVersion: 0, enabled: true, interval: null, reason: 'x' })).rejects.toMatchObject({
      code: 'AGENT_TASK_HEARTBEAT_INVALID',
      field: 'interval',
    });
    const v1 = await setAgentTaskHeartbeat(db, { organizationId: org.org, userId: org.user, now: T0, expectedVersion: 0, enabled: false, interval: null, reason: 'Spento' });
    expect(v1).toMatchObject({ version: 1, enabled: false, intervalCode: null });
    await expect(setAgentTaskHeartbeat(db, { organizationId: org.org, userId: org.user, now: T0, expectedVersion: 0, enabled: true, interval: '1h', reason: 'x' })).rejects.toMatchObject({
      code: 'AGENT_TASK_HEARTBEAT_VERSION_CONFLICT',
      currentVersion: 1,
    });
    const v2 = await setAgentTaskHeartbeat(db, { organizationId: org.org, userId: org.user, now: T0, expectedVersion: 1, enabled: true, interval: '2h', reason: 'Acceso' });
    expect((await latestHeartbeatVersion(db, org.org))?.id).toBe(v2.id);
    expect(await rejection(sql`update agent_task_heartbeat_versions set enabled = false where id = ${v2.id}`)).toMatch(/non si modifica/);
    expect(await rejection(sql`delete from agent_task_heartbeat_versions where id = ${v2.id}`)).toMatch(/non si modifica/);
    const base = { organization_id: org.org, created_by: org.user, reason: 'r' };
    expect(await rejection(sql`insert into agent_task_heartbeat_versions ${sql({ ...base, version: 5, enabled: false } as never)}`)).toMatch(/la versione nuova è 3/);
    expect(await rejection(sql`insert into agent_task_heartbeat_versions ${sql({ ...base, version: 3, enabled: true } as never)}`)).toMatch(/enabled_ck/);
    expect(await rejection(sql`insert into agent_task_heartbeat_versions ${sql({ ...base, version: 3, enabled: true, interval_code: '3h' } as never)}`)).toMatch(/interval_ck/);
    expect(await rejection(sql`insert into agent_task_heartbeat_versions ${sql({ ...base, version: 3, enabled: false, reason: ' ' } as never)}`)).toMatch(/reason_ck/);
  });

  it('salto riscritto solo quando il motivo cambia; non si cancella; codici noti', async () => {
    const org = await newOrg('S');
    const v = await setAgentTaskHeartbeat(db, { organizationId: org.org, userId: org.user, now: T0, expectedVersion: 0, enabled: true, interval: '1h', reason: 'Acceso' });
    const task = await createAgentTask(db, taskInput(org));
    const write = (code: Parameters<typeof writeHeartbeatSkip>[1]['code'], now: Date) =>
      writeHeartbeatSkip(db, { organizationId: org.org, taskId: task.id, code, heartbeatVersionId: v.id, now });
    expect(await write('BUDGET_NOT_SET', at(MIN))).toBe(true);
    expect(await write('BUDGET_NOT_SET', at(2 * MIN))).toBe(false);
    expect(await write('EMERGENCY_STOP', at(3 * MIN))).toBe(true);
    const [skip] = await loadHeartbeatSkips(db, org.org);
    expect(skip).toMatchObject({ skipCode: 'EMERGENCY_STOP', agentTaskId: task.id });
    expect(new Date(skip?.since as string).toISOString()).toBe(at(3 * MIN).toISOString());
    expect(await rejection(sql`delete from agent_task_heartbeat_skips where agent_task_id = ${task.id}`)).toMatch(/non si cancella/);
    expect(await rejection(sql`update agent_task_heartbeat_skips set skip_code = 'ALTRO' where agent_task_id = ${task.id}`)).toMatch(/code_ck/);
    expect(await rejection(sql`update agent_task_heartbeat_skips set since = ${T0} where agent_task_id = ${task.id}`)).toMatch(/non tornano indietro/);
    expect(await loadHeartbeatSkips(db, B.org)).toEqual([]);
  });
});

describe('aggiornamenti sul compito', () => {
  it('a mano: soggetto obbligatorio, agente del compito, uno solo in corso per compito; dati in forma chiusa', async () => {
    const org = await newOrg('R');
    const [lead] = await sql`insert into leads (organization_id, source, received_at, legal_basis, contact_name, company_name, email) values (${org.org}, 'manual', ${T0}, 'Richiesta', 'Mario Bianchi', 'Bianchi Srl', 'mario@bianchi.example') returning id`;
    const task = await createAgentTask(
      db,
      taskInput(org, { agentKey: 'cmo', title: 'Ricontattare Utente R', description: 'Scrivere a mario@bianchi.example entro venerdì, budget 1.200 €.', leadId: lead?.id as string, maxCostEur: '2.00', deadline: '2026-11-20' }),
    );
    await addAgentTaskNote(db, { organizationId: org.org, taskId: task.id, userId: org.user, body: 'Telefono 333 1234567', now: at(MIN) });
    await expect(requestAgentReport(db, noSend, { organizationId: org.org, taskKey: 'cmo.task_update', now: at(MIN), userId: org.user })).rejects.toMatchObject({
      code: 'AGENT_REPORT_SUBJECT_REQUIRED',
    });
    await expect(
      requestAgentReport(db, noSend, { organizationId: org.org, taskKey: 'cto.task_update', now: at(MIN), userId: org.user, agentTaskId: task.id }),
    ).rejects.toMatchObject({ code: 'AGENT_REPORT_SUBJECT_AGENT_MISMATCH' });
    await expect(
      requestAgentReport(db, noSend, { organizationId: B.org, taskKey: 'cmo.task_update', now: at(MIN), userId: B.user, agentTaskId: task.id }),
    ).rejects.toMatchObject({ code: 'AGENT_REPORT_SUBJECT_NOT_FOUND' });
    await expect(
      requestAgentReport(db, noSend, { organizationId: org.org, taskKey: 'cto.system_report', now: at(MIN), userId: org.user, agentTaskId: task.id }),
    ).rejects.toBeInstanceOf(AgentReportError);
    const report = await requestAgentReport(db, noSend, { organizationId: org.org, taskKey: 'cmo.task_update', now: at(MIN), userId: org.user, agentTaskId: task.id });
    expect(report).toMatchObject({ origin: 'manual', agentTaskId: task.id, status: 'queued' });
    await expect(
      requestAgentReport(db, noSend, { organizationId: org.org, taskKey: 'cmo.task_update', now: at(2 * MIN), userId: org.user, agentTaskId: task.id }),
    ).rejects.toMatchObject({ code: 'AGENT_REPORT_PENDING', reportId: report.id });
    // L'indice unico tiene uno solo in corso anche scrivendo a mano.
    expect(
      await rejection(sql`insert into agent_reports ${sql({ organization_id: org.org, agent_id: org.agents.cmo, task_key: 'cmo.task_update', requested_by: org.user, agent_task_id: task.id } as never)}`),
    ).toMatch(/agent_reports_active_agent_task_uq/);
    // Un aggiornamento del battito senza il battito acceso è rifiutato dal database.
    await finishUpdate(org, report.id, at(3 * MIN), 'failed');
    expect(
      await rejection(sql`insert into agent_reports ${sql({ organization_id: org.org, agent_id: org.agents.cmo, task_key: 'cmo.task_update', requested_by: org.user, agent_task_id: task.id, origin: 'heartbeat' } as never)}`),
    ).toMatch(/senza il battito acceso/);
    expect(
      await rejection(sql`insert into agent_reports ${sql({ organization_id: org.org, agent_id: org.agents.cto, task_key: 'cto.task_update', requested_by: org.user, agent_task_id: task.id } as never)}`),
    ).toMatch(/il compito è dell'agente cmo/);

    const facts = await readAgentTaskUpdateFacts(db, { organizationId: org.org, now: at(4 * MIN), agentTaskId: task.id, agentKey: 'cmo' });
    expect(facts.task).toMatchObject({ version: 1, status: 'open', deadline: '2026-11-20', daysToDeadline: 2 });
    expect(facts.task.title).not.toMatch(/Utente/);
    expect(facts.task.description).not.toMatch(/mario@bianchi|1\.200/);
    expect(facts.messages.items[0]?.text).not.toMatch(/333/);
    expect(facts.messages).toMatchObject({ total: 1, waiting: 0 });
    expect(facts.spending).toEqual({ maxCostEur: '2.0000', chargedEur: '0.0000', reservedEur: '0.0000', reached: false });
    expect(facts.link).toEqual({ kind: 'lead', title: 'Bianchi Srl' });
    expect(JSON.stringify(facts)).not.toMatch(/Mario/);
    await expect(readAgentTaskUpdateFacts(db, { organizationId: org.org, now: at(4 * MIN), agentTaskId: task.id, agentKey: 'cto' })).rejects.toBeInstanceOf(
      AgentTaskSubjectAgentMismatch,
    );
    await transitionAgentTask(db, { organizationId: org.org, taskId: task.id, userId: org.user, now: at(5 * MIN), to: 'cancelled', expectedVersion: 1, reason: 'Fatto altrove' });
    await expect(readAgentTaskUpdateFacts(db, { organizationId: org.org, now: at(6 * MIN), agentTaskId: task.id, agentKey: 'cmo' })).rejects.toBeInstanceOf(AgentTaskSubjectClosed);
    await expect(
      requestAgentReport(db, noSend, { organizationId: org.org, taskKey: 'cmo.task_update', now: at(6 * MIN), userId: org.user, agentTaskId: task.id }),
    ).rejects.toMatchObject({ code: 'AGENT_REPORT_SUBJECT_CLOSED' });
  });

  it('di un cliente persona fisica il nome non esce; spesa del compito dalle chiamate collegate', async () => {
    const org = await newOrg('P');
    await setBudget(org);
    await assignModel(org, 'cto');
    const [person] = await sql`insert into clients (organization_id, kind, name) values (${org.org}, 'person', 'Giulia Verdi') returning id`;
    const task = await createAgentTask(db, taskInput(org, { clientId: person?.id as string, maxCostEur: '0.05' }));
    const report = await requestAgentReport(db, noSend, { organizationId: org.org, taskKey: 'cto.task_update', now: at(MIN), userId: org.user, agentTaskId: task.id });
    const [assignment] = await sql`select id from model_assignments where organization_id = ${org.org}`;
    const target: ModelCallTarget = {
      agentId: org.agents.cto as string,
      dataClass: 'confidential',
      assignmentId: assignment?.id as string,
      entryId: org.entry as string,
      route: 'anthropic_bedrock',
      modelId: 'eu.anthropic.claude-opus-5-5',
      region: 'eu',
      overrideId: null,
      attempt: 1,
    };
    const startedAt = at(2 * MIN);
    const callId = await recordStartedModelCall(db, {
      organizationId: org.org,
      agentKey: 'cto',
      taskKey: 'cto.task_update',
      target,
      now: startedAt,
      reservation: { budgetVersionId: org.budget as string, reservedEur: '0.0500' },
    });
    await finishModelCall(db, {
      organizationId: org.org,
      callId,
      startedAt,
      finishedAt: at(3 * MIN),
      outcome: { status: 'completed', usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0, estimatedCost: '0.0100', currency: 'USD' } },
      costEur: '0.0600',
    });
    await sql`update agent_reports set status = 'running', started_at = ${at(MIN + 1000)}, lease_until = ${at(HOUR)}, input = ${sql.json({ x: 1 })}, input_hash = ${payloadHash({ x: 1 })} where id = ${report.id}`;
    await sql`update agent_reports set status = 'failed', outcome_code = 'OUTPUT_INVALID', finished_at = ${at(4 * MIN)}, lease_until = null, model_call_ids = ${[callId]} where id = ${report.id}`;
    const spending = await readAgentTaskSpending(db, org.org, [task.id]);
    expect(spending.get(task.id)).toEqual({ chargedEur: '0.0600', reservedEur: '0.0000' });
    const facts = await readAgentTaskUpdateFacts(db, { organizationId: org.org, now: at(5 * MIN), agentTaskId: task.id, agentKey: 'cto' });
    expect(facts.link).toEqual({ kind: 'client', title: null });
    expect(facts.spending).toMatchObject({ chargedEur: '0.0600', reached: true });
    expect((await readAgentTaskSpending(db, B.org, [task.id])).size).toBe(0);
  });
});

describe('giro del battito', () => {
  async function heartbeatOrg(name: string, interval: HeartbeatInterval) {
    const org = await newOrg(name);
    await setBudget(org);
    await assignModel(org, 'cto');
    const version = await setAgentTaskHeartbeat(db, { organizationId: org.org, userId: org.user, now: T0, expectedVersion: 0, enabled: true, interval, reason: 'Acceso' });
    return { org, version };
  }
  const tick = (now: Date) => runAgentTaskHeartbeatTick(db, noSend, { now, onError: (_, error) => { throw error; } });
  const resultsOf = (rows: Awaited<ReturnType<typeof tick>>, org: Org) => rows.results.filter((row) => row.organizationId === org.org);

  it.each(HEARTBEAT_INTERVALS)('intervallo %s: chiede all’inizio, non prima dell’intervallo, poi di nuovo', async (interval) => {
    const { org, version } = await heartbeatOrg(`I-${interval}`, interval);
    const task = await createAgentTask(db, taskInput(org, { heartbeatEnabled: true }));
    const ms = HEARTBEAT_INTERVAL_MINUTES[interval] * MIN;
    const first = resultsOf(await tick(at(MIN)), org);
    expect(first).toEqual([{ organizationId: org.org, taskId: task.id, result: { status: 'created', reportId: expect.any(String) } }]);
    const reportId = (first[0]?.result as { reportId: string }).reportId;
    const [row] = await sql`select origin, requested_by, task_key from agent_reports where id = ${reportId}`;
    expect(row).toEqual({ origin: 'heartbeat', requested_by: org.user, task_key: 'cto.task_update' });
    await finishUpdate(org, reportId, at(MIN + 30_000), 'failed');
    expect(resultsOf(await tick(at(MIN + ms - 1000)), org)).toEqual([]);
    const second = resultsOf(await tick(at(MIN + ms)), org);
    expect(second[0]?.result.status).toBe('created');
    expect(version.intervalCode).toBe(interval);
  });

  it('tetto mensile dell’agente che non regge l’aggiornamento ⇒ salto AGENT_BUDGET_TOO_LOW, a zero AGENT_BUDGET_REACHED; senza tetto proprio riparte', async () => {
    const { org } = await heartbeatOrg('TettoAgente', '15m');
    await createAgentTask(db, taskInput(org, { heartbeatEnabled: true }));
    const cap = (version: number, monthlyLimitEur: string | null) =>
      insertAgentBudgetVersion(db, { organizationId: org.org, agentKey: 'cto', userId: org.user, version, monthlyLimitEur, reason: 'Prova', now: T0 });
    await cap(1, '0.01');
    expect(resultsOf(await tick(at(MIN)), org)[0]?.result).toEqual({ status: 'skipped', code: 'AGENT_BUDGET_TOO_LOW', changed: true });
    await cap(2, '0');
    expect(resultsOf(await tick(at(2 * MIN)), org)[0]?.result).toEqual({ status: 'skipped', code: 'AGENT_BUDGET_REACHED', changed: true });
    await cap(3, null);
    expect(resultsOf(await tick(at(3 * MIN)), org)[0]?.result.status).toBe('created');
  });

  it('due giri in corsa creano un solo aggiornamento', async () => {
    const { org } = await heartbeatOrg('Corsa', '1h');
    const task = await createAgentTask(db, taskInput(org, { heartbeatEnabled: true }));
    const [one, two] = await Promise.all([tick(at(MIN)), tick(at(MIN))]);
    const statuses = [...resultsOf(one, org), ...resultsOf(two, org)].map((row) => row.result.status).sort();
    expect(statuses).toEqual(['already', 'created']);
    const [{ n }] = (await sql`select count(*)::int as n from agent_reports where agent_task_id = ${task.id}`) as unknown as [{ n: number }];
    expect(n).toBe(1);
  });

  it('battito del compito spento, compito bloccato o battito dell’azienda spento: nulla', async () => {
    const { org } = await heartbeatOrg('Spento', '1h');
    await createAgentTask(db, taskInput(org, { heartbeatEnabled: false }));
    const blocked = await createAgentTask(db, taskInput(org, { heartbeatEnabled: true }));
    await transitionAgentTask(db, { organizationId: org.org, taskId: blocked.id, userId: org.user, now: at(1000), to: 'blocked', expectedVersion: 1, reason: 'Fermo' });
    expect(resultsOf(await tick(at(MIN)), org)).toEqual([]);
    const off = await newOrg('Off');
    await setAgentTaskHeartbeat(db, { organizationId: off.org, userId: off.user, now: T0, expectedVersion: 0, enabled: false, interval: null, reason: 'Spento' });
    await createAgentTask(db, taskInput(off, { heartbeatEnabled: true }));
    expect(resultsOf(await tick(at(MIN)), off)).toEqual([]);
  });

  it('ogni motivo di salto, scritto una volta e riscritto solo quando cambia', async () => {
    const org = await newOrg('Salti');
    const v = await setAgentTaskHeartbeat(db, { organizationId: org.org, userId: org.user, now: T0, expectedVersion: 0, enabled: true, interval: '15m', reason: 'Acceso' });
    const task = await createAgentTask(db, taskInput(org, { heartbeatEnabled: true, maxCostEur: '0.05' }));
    const step = async (minutes: number) => resultsOf(await tick(at(minutes * MIN)), org)[0]?.result;

    // Arresto di emergenza.
    await sql`insert into organization_controls ${sql({ organization_id: org.org, emergency_stop_active: true, last_change_reason: 'Prova', changed_by: org.user })}`;
    expect(await step(1)).toEqual({ status: 'skipped', code: 'EMERGENCY_STOP', changed: true });
    expect(await step(2)).toEqual({ status: 'skipped', code: 'EMERGENCY_STOP', changed: false });
    await sql`update organization_controls set emergency_stop_active = false where organization_id = ${org.org}`;
    // Tetto di spesa assente.
    expect(await step(3)).toEqual({ status: 'skipped', code: 'BUDGET_NOT_SET', changed: true });
    // Tetto per chiamata che non regge il costo massimo di un aggiornamento.
    await setBudget(org, { monthly: '0.02', daily: '0.02', perCall: '0.02' });
    await assignModel(org, 'cto');
    expect(await step(4)).toEqual({ status: 'skipped', code: 'CALL_BUDGET_EXCEEDED', changed: true });
    await setBudget(org);
    // Agente non attivo, poi senza modello.
    await updateAgentTask(db, { organizationId: org.org, taskId: task.id, now: at(4 * MIN), expectedVersion: 1, patch: { agentKey: 'cmo' } });
    expect(await step(5)).toEqual({ status: 'skipped', code: 'MODEL_NOT_ASSIGNED', changed: true });
    await sql`update agents set active = false where organization_id = ${org.org} and key = 'cmo'`;
    expect(await step(6)).toEqual({ status: 'skipped', code: 'AGENT_MISSING', changed: true });
    await sql`update agents set active = true where organization_id = ${org.org} and key = 'cmo'`;
    await updateAgentTask(db, { organizationId: org.org, taskId: task.id, now: at(6 * MIN), expectedVersion: 2, patch: { agentKey: 'cto' } });
    // Aggiornamento già in coda (chiesto a mano).
    const manual = await requestAgentReport(db, noSend, { organizationId: org.org, taskKey: 'cto.task_update', now: at(7 * MIN), userId: org.user, agentTaskId: task.id });
    expect(await step(30)).toEqual({ status: 'skipped', code: 'UPDATE_PENDING', changed: true });
    // Nulla di nuovo: l'ultimo completato ha letto lo stesso compito e le stesse note, da meno di 24 ore.
    await finishUpdate(org, manual.id, at(31 * MIN));
    expect(await step(50)).toEqual({ status: 'skipped', code: 'NOTHING_NEW', changed: true });
    // Una nota nuova: si chiede.
    await addAgentTaskNote(db, { organizationId: org.org, taskId: task.id, userId: org.user, body: 'Novità', now: at(51 * MIN) });
    const created = await step(52);
    expect(created?.status).toBe('created');
    expect(await loadHeartbeatSkips(db, org.org)).toEqual([]);
    // Tetto del compito raggiunto (spesa dalle chiamate collegate al compito).
    const reportId = (created as { reportId: string }).reportId;
    const [assignment] = await sql`select id from model_assignments where organization_id = ${org.org} order by version desc limit 1`;
    const callId = await recordStartedModelCall(db, {
      organizationId: org.org,
      agentKey: 'cto',
      taskKey: 'cto.task_update',
      target: {
        agentId: org.agents.cto as string,
        dataClass: 'confidential',
        assignmentId: assignment?.id as string,
        entryId: org.entry as string,
        route: 'anthropic_bedrock',
        modelId: 'eu.anthropic.claude-opus-5-5',
        region: 'eu',
        overrideId: null,
        attempt: 1,
      },
      now: at(53 * MIN),
      reservation: { budgetVersionId: org.budget as string, reservedEur: '0.0500' },
    });
    await sql`update agent_reports set status = 'running', started_at = ${at(53 * MIN)}, lease_until = ${at(3 * HOUR)}, input = ${sql.json({ x: 1 })}, input_hash = ${payloadHash({ x: 1 })} where id = ${reportId}`;
    await sql`update agent_reports set status = 'failed', outcome_code = 'TIMEOUT', finished_at = ${at(54 * MIN)}, lease_until = null, model_call_ids = ${[callId]} where id = ${reportId}`;
    expect(await step(70)).toEqual({ status: 'skipped', code: 'TASK_BUDGET_REACHED', changed: true });
    const [skip] = await loadHeartbeatSkips(db, org.org);
    expect(skip).toMatchObject({ skipCode: 'TASK_BUDGET_REACHED', heartbeatVersionId: v.id });
  });

  it('nulla di nuovo vale solo per 24 ore', async () => {
    const { org } = await heartbeatOrg('Giorno', '1h');
    const task = await createAgentTask(db, taskInput(org, { heartbeatEnabled: true }));
    const first = resultsOf(await tick(at(MIN)), org)[0]?.result as { reportId: string };
    await finishUpdate(org, first.reportId, at(2 * MIN));
    expect(resultsOf(await tick(at(2 * HOUR)), org)[0]?.result).toMatchObject({ status: 'skipped', code: 'NOTHING_NEW' });
    expect(resultsOf(await tick(at(2 * MIN + 24 * HOUR)), org)[0]?.result.status).toBe('created');
    expect(task.heartbeatEnabled).toBe(true);
  });
});

describe('riserva nel battito (puntata 111)', () => {
  const tick = (now: Date) => runAgentTaskHeartbeatTick(db, noSend, { now, onError: (_, error) => { throw error; } });
  const resultOf = async (org: Org, minutes: number) => (await tick(at(minutes * MIN))).results.find((row) => row.organizationId === org.org)?.result;
  const spec = AGENT_REPORT_TASKS['cto.task_update'];
  /** Costo massimo esatto di un aggiornamento del CTO su una voce Bedrock in dollari, al cambio 0,92 dei tetti di prova. */
  const costOf = (input: string, output: string): bigint => {
    const cost = maxCallCostEur(
      { route: 'anthropic_bedrock', inputPricePerMTok: input, outputPricePerMTok: output, priceCurrency: 'USD' },
      { inputBytes: spec.maxInputBytes, messageCount: AGENT_REPORT_MESSAGE_COUNT, maxOutputTokens: spec.maxOutputTokens },
      920_000n,
    );
    if (!cost.ok) throw new Error('costo non calcolato');
    return cost.reservationEur;
  };
  /** Euro con due decimali (i tetti), dal costo in decimillesimi più `cents` centesimi. */
  const eur = (amount: bigint, cents = 0) => formatEurAmount(amount + BigInt(cents) * 100n).slice(0, -2);
  const CARA = costOf('5', '25');
  const ECONOMICA = costOf('1', '5');

  /** Azienda col battito acceso, il CTO con la voce cara come principale e, se chiesto, l'economica come riserva. */
  async function setup(name: string, withFallback: boolean, perCall: string) {
    const org = await newOrg(name);
    await setBudget(org, { perCall });
    await assignModel(org, 'cto');
    if (withFallback) {
      const [fallback] = await sql`
        insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
          input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, version, created_by)
        values (${org.org}, 'voce-economica', 'Modello economico', 'anthropic_bedrock', 'eu.anthropic.claude-haiku-5-5', '{"awsRegion": "eu-west-1"}'::jsonb,
          'standard', true, '1', '5', 'USD', '2026-11-17', '{"structured_output": true, "max_context_tokens": 200000}'::jsonb, 1, ${org.user})
        returning id`;
      await sql`insert into model_assignments (organization_id, agent_id, version, primary_entry_id, fallback_entry_id, effort, created_by)
        values (${org.org}, ${org.agents.cto as string}, 2, ${org.entry as string}, ${fallback?.id as string}, 'medium', ${org.user})`;
    }
    await setAgentTaskHeartbeat(db, { organizationId: org.org, userId: org.user, now: T0, expectedVersion: 0, enabled: true, interval: '1h', reason: 'Acceso' });
    const task = await createAgentTask(db, taskInput(org, { heartbeatEnabled: true }));
    return { org, task };
  }

  it('premessa: la voce cara costa più dell’economica', () => {
    expect(CARA).toBeGreaterThan(ECONOMICA + 100n);
  });

  it('principale oltre il tetto per chiamata e riserva dentro ⇒ nessun salto, nasce l’aggiornamento', async () => {
    const { org, task } = await setup('RiservaDentro', true, eur(ECONOMICA));
    expect(await resultOf(org, 1)).toMatchObject({ status: 'created' });
    const [{ n }] = (await sql`select count(*)::int as n from agent_reports where agent_task_id = ${task.id} and origin = 'heartbeat'`) as unknown as [{ n: number }];
    expect(n).toBe(1);
    expect(await loadHeartbeatSkips(db, org.org)).toEqual([]);
    // La stima del mese usa la voce che il battito userebbe adesso: la riserva.
    const limits = budgetLimitsFromRow((await latestModelBudget(db, org.org))!);
    const spending = await agentUpdateSpending(db, { organizationId: org.org, agentKey: 'cto', limits, now: at(MIN) });
    expect(spending).toEqual({ state: 'checked', spending: { status: 'fits', entryId: expect.any(String), attempt: 2, reservationEur: ECONOMICA } });
  });

  it('entrambe oltre il tetto per chiamata ⇒ salto col motivo della principale', async () => {
    const { org } = await setup('RiservaFuori', true, eur(ECONOMICA, -1));
    expect(await resultOf(org, 1)).toEqual({ status: 'skipped', code: 'CALL_BUDGET_EXCEEDED', changed: true });
  });

  it('senza riserva tutto come prima: la sola principale decide', async () => {
    const { org } = await setup('SenzaRiserva', false, eur(CARA, -1));
    expect(await resultOf(org, 1)).toEqual({ status: 'skipped', code: 'CALL_BUDGET_EXCEEDED', changed: true });
    await setBudget(org, { perCall: eur(CARA) });
    expect(await resultOf(org, 2)).toMatchObject({ status: 'created' });
  });

  it('tetto dell’agente a zero ⇒ AGENT_BUDGET_REACHED anche con una riserva che starebbe nei tetti', async () => {
    const { org } = await setup('AgenteZero', true, eur(CARA));
    await insertAgentBudgetVersion(db, { organizationId: org.org, agentKey: 'cto', userId: org.user, version: 1, monthlyLimitEur: '0', reason: 'Fermo', now: T0 });
    expect(await resultOf(org, 1)).toEqual({ status: 'skipped', code: 'AGENT_BUDGET_REACHED', changed: true });
    // Tetto dell'agente che regge la sola riserva: nessun salto.
    await insertAgentBudgetVersion(db, { organizationId: org.org, agentKey: 'cto', userId: org.user, version: 2, monthlyLimitEur: eur(ECONOMICA), reason: 'Stretto', now: T0 });
    expect(await resultOf(org, 2)).toMatchObject({ status: 'created' });
  });

  it('nessuna voce ammessa: i motivi di sempre, anche con il tetto dell’agente a zero', async () => {
    const { org, task } = await setup('NonAmmessa', true, eur(CARA));
    await insertAgentBudgetVersion(db, { organizationId: org.org, agentKey: 'cmo', userId: org.user, version: 1, monthlyLimitEur: '0', reason: 'Fermo', now: T0 });
    await updateAgentTask(db, { organizationId: org.org, taskId: task.id, now: T0, expectedVersion: 1, patch: { agentKey: 'cmo' } });
    expect(await resultOf(org, 1)).toEqual({ status: 'skipped', code: 'MODEL_NOT_ASSIGNED', changed: true });
    await sql`update agents set active = false where organization_id = ${org.org} and key = 'cmo'`;
    expect(await resultOf(org, 2)).toEqual({ status: 'skipped', code: 'AGENT_MISSING', changed: true });
  });
});
