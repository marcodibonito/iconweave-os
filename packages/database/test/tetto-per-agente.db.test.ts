import { formatEurAmount, type MaxCostResult, parseEurAmount } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabase,
  type Database,
  finishModelCall,
  insertAgentBudgetVersion,
  insertModelBudgetVersion,
  latestAgentBudget,
  latestAgentBudgets,
  listAgentBudgetVersions,
  type ModelCallTarget,
  readAgentBudgetCheck,
  readAgentBudgetUsage,
  recordStartedModelCall,
  reserveModelCall,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Tetto di spesa mensile per agente (migrazione 0071), su PostgreSQL reale: versioni in fila e in sola aggiunta per
// azienda e agente, isolamento tra aziende, il trigger che rifiuta una prenotazione oltre il tetto dell'agente (anche
// scritta a mano, senza passare dalla porta), prenotazioni concorrenti sotto lo stesso lock, tetto zero che ferma,
// nessun tetto proprio che lascia solo quello generale, gli altri agenti che continuano, l'audit e gli avvisi.
// Istanti sempre espliciti.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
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

const AT = new Date('2026-12-10T10:00:00.000Z');
type Owner = { org: string; user: string };
type AgentKey = 'ceo' | 'cfo' | 'cmo' | 'cto' | 'rnd';

async function owner(name: string): Promise<Owner> {
  const seeded = await seedOwner(db, { organizationName: `Azienda ${name}`, email: `${name.toLowerCase()}@example.test`, fullName: name });
  return { org: seeded.organizationId, user: seeded.userId };
}

async function generalBudget(o: Owner, monthly = '100.00', daily = '50.00', perCall = '10.00') {
  return insertModelBudgetVersion(db, {
    organizationId: o.org,
    userId: o.user,
    version: 1,
    monthlyLimitEur: monthly,
    dailyLimitEur: daily,
    perCallLimitEur: perCall,
    usdEurRate: '0.92',
    alertThresholds: [50, 80],
    reason: 'Tetto generale',
    now: AT,
  });
}

async function nextAgentVersion(o: Owner, agentKey: AgentKey): Promise<number> {
  const [row] = await sql`select coalesce(max(version), 0)::int as v from agent_budget_versions where organization_id = ${o.org} and agent_key = ${agentKey}`;
  return (row?.v as number) + 1;
}

async function agentBudget(o: Owner, agentKey: AgentKey, monthlyLimitEur: string | null, version?: number) {
  return insertAgentBudgetVersion(db, {
    organizationId: o.org,
    agentKey,
    userId: o.user,
    version: version ?? (await nextAgentVersion(o, agentKey)),
    monthlyLimitEur,
    reason: 'Tetto dell’agente',
    now: AT,
  });
}

/** Voce, assegnazione e bersaglio di una chiamata dell'agente indicato. */
async function targetFor(o: Owner, agentKey: AgentKey): Promise<ModelCallTarget> {
  const [agent] = await sql`select id from agents where organization_id = ${o.org} and key = ${agentKey}`;
  const [entry] = await sql`
    insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
      input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, version, created_by)
    values (${o.org}, ${`voce-${agentKey}`}, 'Modello', 'anthropic_api', 'claude-opus-5-5', '{}'::jsonb, 'standard', true, '5', '25', 'USD',
      '2026-11-17', '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, 1, ${o.user})
    returning id`;
  const [assignment] = await sql`
    insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
    values (${o.org}, ${agent?.id as string}, 1, ${entry?.id as string}, 'medium', ${o.user}) returning id`;
  return {
    agentId: agent?.id as string,
    dataClass: 'public',
    assignmentId: assignment?.id as string,
    entryId: entry?.id as string,
    route: 'anthropic_api',
    modelId: 'claude-opus-5-5',
    region: 'us',
    overrideId: null,
    attempt: 1,
  };
}

const cost = (eur: string) => (): MaxCostResult => ({ ok: true, reservationEur: parseEurAmount(eur), inputTokens: 1, outputTokens: 1 });

const taskOf: Record<AgentKey, string> = {
  ceo: 'ceo.briefing',
  cfo: 'cfo.commentary',
  cmo: 'cmo.drafting',
  cto: 'cto.system_report',
  rnd: 'rnd.research',
};

describe('versioni del tetto dell’agente', () => {
  it('in fila per azienda e agente dalla prima; sola aggiunta; isolate tra aziende', async () => {
    const a = await owner('VA');
    const b = await owner('VB');
    expect(await rejection(agentBudget(a, 'cfo', '10.00', 2))).toMatch(/la versione nuova è 1, non 2/);
    const first = await agentBudget(a, 'cfo', '10.00');
    expect(first).toMatchObject({ version: 1, agentKey: 'cfo', monthlyLimitEur: '10.00' });
    // un altro agente e un'altra azienda hanno la loro fila
    expect((await agentBudget(a, 'cmo', '5.00')).version).toBe(1);
    expect((await agentBudget(b, 'cfo', '99.00')).version).toBe(1);
    const second = await agentBudget(a, 'cfo', null);
    expect(second).toMatchObject({ version: 2, monthlyLimitEur: null });
    expect((await latestAgentBudget(db, a.org, 'cfo'))?.id).toBe(second.id);
    expect((await latestAgentBudget(db, b.org, 'cfo'))?.monthlyLimitEur).toBe('99.00');
    const all = await latestAgentBudgets(db, a.org);
    expect([...all.keys()].sort()).toEqual(['cfo', 'cmo']);
    expect(all.get('cfo')?.version).toBe(2);
    await expect(sql`update agent_budget_versions set reason = 'altro' where id = ${first.id}`).rejects.toThrow(/non si modifica/);
    await expect(sql`delete from agent_budget_versions where id = ${first.id}`).rejects.toThrow(/non si modifica né si cancella/);
    await expect(sql`truncate agent_budget_versions`).rejects.toThrow();
    const page = await listAgentBudgetVersions(db, { organizationId: a.org, agentKey: 'cfo', limit: 1, offset: 0 });
    expect(page.total).toBe(2);
    expect(page.rows.map((r) => r.version)).toEqual([2]);
    // autore di un'altra azienda ⇒ chiave esterna composta
    expect(
      await rejection(
        insertAgentBudgetVersion(db, { organizationId: a.org, agentKey: 'ceo', userId: b.user, version: 1, monthlyLimitEur: '1.00', reason: 'x', now: AT }),
      ),
    ).toMatch(/foreign key|agent_budget_versions/);
  });

  it('valori: agente dell’elenco chiuso, importo tra 0 e un milione con due decimali, motivo obbligatorio fino a 500', async () => {
    const o = await owner('VC');
    const insert = (fields: Record<string, unknown>) =>
      sql`insert into agent_budget_versions ${sql({ organization_id: o.org, agent_key: 'ceo', version: 1, monthly_limit_eur: '1.00', reason: 'ok', created_by: o.user, ...fields } as never)}`;
    expect(await rejection(insert({ agent_key: 'benchmark' }))).toMatch(/agent_budget_versions_agent_key_ck/);
    expect(await rejection(insert({ monthly_limit_eur: '-1' }))).toMatch(/agent_budget_versions_limit_ck/);
    expect(await rejection(insert({ monthly_limit_eur: '1000000.01' }))).toMatch(/agent_budget_versions_limit_ck/);
    expect(await rejection(insert({ reason: '  ' }))).toMatch(/agent_budget_versions_reason_ck/);
    expect(await rejection(insert({ reason: 'x'.repeat(501) }))).toMatch(/agent_budget_versions_reason_ck/);
    await insert({ monthly_limit_eur: '0' });
  });
});

describe('prenotazioni e tetto dell’agente', () => {
  it('oltre il tetto dell’agente ⇒ negata BUDGET_AGENT_MONTH_EXCEEDED senza riga started; gli altri agenti continuano', async () => {
    const o = await owner('PA');
    const general = await generalBudget(o);
    const cfo = await targetFor(o, 'cfo');
    const cmo = await targetFor(o, 'cmo');
    await agentBudget(o, 'cfo', '5.00');
    const reserve = (agentKey: AgentKey, target: ModelCallTarget, eur: string, now = AT) =>
      reserveModelCall(db, { organizationId: o.org, agentKey, taskKey: taskOf[agentKey], target, now, cost: cost(eur) });
    expect((await reserve('cfo', cfo, '3.00')).status).toBe('reserved');
    expect((await reserve('cfo', cfo, '2.00')).status).toBe('reserved');
    const denied = await reserve('cfo', cfo, '0.01');
    expect(denied).toMatchObject({ status: 'denied', code: 'BUDGET_AGENT_MONTH_EXCEEDED' });
    const [row] = await sql`select status, deny_code, budget_version_id, reserved_eur from model_calls where id = ${denied.callId}`;
    expect(row).toEqual({ status: 'denied', deny_code: 'BUDGET_AGENT_MONTH_EXCEEDED', budget_version_id: general.id, reserved_eur: null });
    // il CMO non ha un tetto proprio: vale solo quello generale
    expect((await reserve('cmo', cmo, '9.00')).status).toBe('reserved');
    const usage = await readAgentBudgetUsage(db, { organizationId: o.org, now: AT });
    expect(formatEurAmount(usage.byAgent.get('cfo')?.committed ?? -1n)).toBe('5.0000');
    expect(formatEurAmount(usage.byAgent.get('cmo')?.committed ?? -1n)).toBe('9.0000');
    expect(usage.byAgent.get('ceo')?.committed).toBe(0n);
    // mese nuovo a Roma: il tetto riparte
    const january = new Date('2026-12-31T23:30:00.000Z');
    expect((await reserve('cfo', cfo, '5.00', january)).status).toBe('reserved');
  });

  it('il trigger ricontrolla anche una riga scritta senza la porta; chiusa conta il costo, non la prenotazione', async () => {
    const o = await owner('PB');
    const general = await generalBudget(o);
    const target = await targetFor(o, 'rnd');
    await agentBudget(o, 'rnd', '3.00');
    const start = (reservedEur: string) =>
      recordStartedModelCall(db, { organizationId: o.org, agentKey: 'rnd', taskKey: 'rnd.research', target, now: AT, reservation: { budgetVersionId: general.id, reservedEur } });
    const first = await start('2.00');
    expect(await rejection(start('1.01'))).toMatch(/oltre il tetto del mese dell'agente/);
    await finishModelCall(db, {
      organizationId: o.org,
      callId: first,
      startedAt: AT,
      finishedAt: new Date(AT.getTime() + 1000),
      outcome: { status: 'failed', errorCode: 'AUTH', usage: null },
      costEur: '0.50',
    });
    await start('2.50');
    expect(await rejection(start('0.01'))).toMatch(/oltre il tetto del mese dell'agente/);
  });

  it('tetto zero ferma l’agente anche a prezzo zero; togliere il tetto lascia solo quello generale', async () => {
    const o = await owner('PC');
    await generalBudget(o);
    const target = await targetFor(o, 'cto');
    const free = () => ({ ok: true as const, reservationEur: 0n, inputTokens: 1, outputTokens: 1 });
    await agentBudget(o, 'cto', '0');
    const stopped = await reserveModelCall(db, { organizationId: o.org, agentKey: 'cto', taskKey: 'cto.system_report', target, now: AT, cost: free });
    expect(stopped).toMatchObject({ status: 'denied', code: 'BUDGET_AGENT_MONTH_EXCEEDED' });
    await agentBudget(o, 'cto', null);
    const check = await readAgentBudgetCheck(db, { organizationId: o.org, agentKey: 'cto', now: AT });
    expect(check).toMatchObject({ limitEur: null });
    expect((await reserveModelCall(db, { organizationId: o.org, agentKey: 'cto', taskKey: 'cto.system_report', target, now: AT, cost: cost('9.00') })).status).toBe(
      'reserved',
    );
    // il tetto dell'agente non allarga quello generale (per chiamata 10 €)
    await agentBudget(o, 'cto', '500.00');
    expect(
      await reserveModelCall(db, { organizationId: o.org, agentKey: 'cto', taskKey: 'cto.system_report', target, now: AT, cost: cost('10.01') }),
    ).toMatchObject({ status: 'denied', code: 'BUDGET_CALL_EXCEEDED' });
  });

  it('prenotazioni concorrenti: insieme oltre il residuo dell’agente ⇒ una sola passa', async () => {
    const o = await owner('PD');
    await generalBudget(o);
    const target = await targetFor(o, 'ceo');
    await agentBudget(o, 'ceo', '3.00');
    const reserve = () => reserveModelCall(db, { organizationId: o.org, agentKey: 'ceo', taskKey: 'ceo.briefing', target, now: AT, cost: cost('2.00') });
    const both = await Promise.all([reserve(), reserve()]);
    expect(both.map((r) => r.status).sort()).toEqual(['denied', 'reserved']);
    expect(both.find((r) => r.status === 'denied')).toMatchObject({ code: 'BUDGET_AGENT_MONTH_EXCEEDED' });
  });

  it('le chiamate dei confronti non sono di nessun agente: nessun tetto proprio', async () => {
    const o = await owner('PE');
    await agentBudget(o, 'cfo', '0');
    expect(await readAgentBudgetCheck(db, { organizationId: o.org, agentKey: 'benchmark', now: AT })).toBeNull();
    expect(await readAgentBudgetCheck(db, { organizationId: o.org, agentKey: 'ceo', now: AT })).toBeNull();
    expect(await readAgentBudgetCheck(db, { organizationId: o.org, agentKey: 'cfo', now: AT })).toMatchObject({ limitEur: 0n, committedEur: 0n });
  });
});

describe('audit e avvisi del tetto dell’agente', () => {
  it('audit del proprietario con il motivo', async () => {
    const o = await owner('AA');
    const event = (fields: Record<string, unknown>) =>
      sql`insert into audit_events ${sql({ organization_id: o.org, kind: 'agent_budget_changed', details: sql.json({}), ...fields } as never)}`;
    expect(await rejection(event({ actor_kind: 'owner', actor_user_id: o.user }))).toMatch(/audit_events_agent_budget_ck/);
    expect(await rejection(event({ actor_kind: 'agent', agent_key: 'cfo', reason: 'Alzato' }))).toMatch(/audit_events_agent_budget_ck/);
    await event({ actor_kind: 'owner', actor_user_id: o.user, reason: 'Primo tetto del CFO' });
  });

  it('avviso: chiave con mese, agente, soglia e versione; numeri e agente uguali alla versione; agente immutabile', async () => {
    const o = await owner('AB');
    const other = await owner('AC');
    const v = await agentBudget(o, 'cfo', '20.00');
    const foreign = await agentBudget(other, 'cfo', '20.00');
    const base = {
      organization_id: o.org,
      kind: 'agent_budget_threshold',
      subject_id: v.id,
      status: 'pending',
      matured_at: AT,
      due_at: AT,
      budget_month: '2026-12',
      budget_threshold: 80,
      budget_committed_eur: '16.5000',
      budget_limit_eur: '20.00',
      budget_agent_key: 'cfo',
      key: `agent-budget:2026-12:cfo:80:${v.id}`,
    };
    const insert = (fields: Record<string, unknown>) => sql`insert into notifications ${sql({ ...base, ...fields } as never)} returning id`;
    // il guardiano (prima dei CHECK) non trova l'agente della versione
    expect(await rejection(insert({ budget_agent_key: null }))).toMatch(/notifications_agent_budget_guard|notifications_budget_ck/);
    expect(await rejection(insert({ budget_threshold: 50, key: `agent-budget:2026-12:cfo:50:${v.id}` }))).toMatch(/notifications_budget_ck/);
    expect(await rejection(insert({ key: `agent-budget:2026-12:cfo:80` }))).toMatch(/notifications_key_ck/);
    expect(await rejection(insert({ budget_agent_key: 'cmo', key: `agent-budget:2026-12:cmo:80:${v.id}` }))).toMatch(/notifications_agent_budget_guard/);
    expect(await rejection(insert({ budget_limit_eur: '30.00' }))).toMatch(/notifications_agent_budget_guard/);
    expect(await rejection(insert({ subject_id: foreign.id, key: `agent-budget:2026-12:cfo:80:${foreign.id}` }))).toMatch(
      /notifications_agent_budget_guard/,
    );
    const [row] = await insert({});
    await expect(sql`update notifications set budget_agent_key = 'cmo' where id = ${row?.id as string}`).rejects.toThrow();
    // l'avviso del tetto generale resta senza agente
    expect(
      await rejection(
        sql`insert into notifications ${sql({ ...base, kind: 'model_budget_threshold', key: `model-budget:2026-12:80:${v.id}` } as never)}`,
      ),
    ).toMatch(/notifications_budget_ck|notifications_/);
  });

  it('i salti del battito e dei turni ammettono AGENT_BUDGET_REACHED', async () => {
    const [heartbeat] = await sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'agent_task_heartbeat_skips_code_ck'`;
    const [turns] = await sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'agent_report_schedule_turns_skip_ck'`;
    expect(heartbeat?.def).toMatch(/AGENT_BUDGET_REACHED/);
    expect(turns?.def).toMatch(/AGENT_BUDGET_REACHED/);
  });
});
