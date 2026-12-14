import {
  AGENT_OVERVIEW_DEPARTMENT_VALUES,
  AGENT_OVERVIEW_SIGNAL_VALUES,
  agentOverviewResponseSchema,
  AGENT_OVERVIEW_BUDGET_NEAR_PERCENT_VALUE,
  AGENT_OVERVIEW_MESSAGE_WAITING_HOURS_VALUE,
} from '@iconweave/contracts';
import {
  AGENT_OVERVIEW_BUDGET_NEAR_PERCENT,
  AGENT_OVERVIEW_DEPARTMENTS,
  AGENT_OVERVIEW_MESSAGE_WAITING_HOURS,
  AGENT_OVERVIEW_SIGNALS,
  type Delegation,
  formatEurAmount,
} from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addAgentTaskNote,
  agentTaskMessageSummary,
  countProposedAgentTasks,
  createAgentTask,
  createDatabase,
  type Database,
  insertAgentBudgetVersion,
  latestHeartbeatVersion,
  loadAgentOverview,
  readAgentBudgetUsage,
  setAgentTaskHeartbeat,
  transitionAgentTask,
  writeHeartbeatSkip,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';
import { completedPlanningReport } from './planning-report.js';

// Organigramma degli agenti (puntata 89) su PostgreSQL reale: una lettura sola, di sola lettura, con i numeri uguali a
// quelli delle funzioni delle pagine che li mostrano già (messaggi, proposte, spesa), sotto-compiti e legami tra CEO e
// reparti, salti del battito, deleghe (con le regole di `GET /delegations`), segnali, altra azienda sempre esclusa, nessun
// testo (titoli, note) nella risposta. Istanti espliciti.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
interface Org {
  org: string;
  user: string;
}
let counter = 0;
/** Lunedì 7/12/2026 alle 10:00 di Roma. */
const T0 = new Date('2026-12-07T09:00:00.000Z');
const HOUR = 3_600_000;
const before = (hours: number) => new Date(T0.getTime() - hours * HOUR);
const SECRET_TITLE = 'Titolo riservato del compito';
const SECRET_NOTE = 'Messaggio riservato del proprietario';

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 4, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 8 });
  db = connection.db;
  closeDb = connection.close;
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

async function newOrg(name: string): Promise<Org> {
  counter += 1;
  const seeded = await seedOwner(db, { organizationName: `Squadra ${name} ${counter}`, email: `squadra-${counter}@example.test`, fullName: 'Marta Prova' });
  return { org: seeded.organizationId, user: seeded.userId };
}

const task = (o: Org, agentKey: 'ceo' | 'cfo' | 'cmo' | 'cto' | 'rnd', at: Date, parentTaskId: string | null = null) =>
  createAgentTask(db, {
    organizationId: o.org,
    userId: o.user,
    now: at,
    agentKey,
    title: SECRET_TITLE,
    description: 'Descrizione riservata',
    deadline: null,
    maxCostEur: null,
    initiativeId: null,
    opportunityId: null,
    leadId: null,
    clientId: null,
    heartbeatEnabled: true,
    parentTaskId,
  });

const move = async (o: Org, id: string, to: 'in_progress' | 'blocked' | 'done' | 'cancelled', at: Date) => {
  const [row] = await sql`select version from agent_tasks where id = ${id}`;
  await transitionAgentTask(db, {
    organizationId: o.org,
    taskId: id,
    userId: o.user,
    now: at,
    to,
    expectedVersion: row?.version as number,
    reason: to === 'blocked' || to === 'cancelled' ? 'Motivo' : null,
  });
};

/** Una piccola squadra: CEO con due sotto-compiti, un reparto bloccato, messaggi, proposte, tetti e un salto del battito. */
async function seedTeam(o: Org) {
  // Proposta del CEO (rapporto di pianificazione completato, che dà anche al CEO un'assegnazione del modello).
  const reportId = await completedPlanningReport(sql, db, o, before(48));
  await sql.begin(async (tx) => {
    const [created] = await tx`insert into agent_tasks ${tx({ organization_id: o.org, origin: 'ceo', agent_key: 'cmo', title: SECRET_TITLE, description: 'D', status: 'proposed', proposed_by_report_id: reportId, created_at: before(47), updated_at: before(47) } as never)} returning id`;
    await tx`insert into agent_task_transitions ${tx({ organization_id: o.org, agent_task_id: created?.id, version: 1, to_status: 'proposed', actor_agent_key: 'ceo', created_at: before(47) } as never)}`;
  });
  const parent = await task(o, 'ceo', before(40));
  const childCfo = await task(o, 'cfo', before(39), parent.id);
  await task(o, 'cto', before(39), parent.id);
  const childDone = await task(o, 'cto', before(39), parent.id);
  await move(o, childDone.id, 'done', before(30));
  const blocked = await task(o, 'cmo', before(38));
  await move(o, blocked.id, 'blocked', before(37));
  await task(o, 'cmo', before(36));
  // Messaggi: uno vecchio di 30 ore e uno di un'ora sul compito del CFO; uno su un compito chiuso (non conta).
  await addAgentTaskNote(db, { organizationId: o.org, taskId: childCfo.id, userId: o.user, body: SECRET_NOTE, now: before(30), expectsAnswer: true });
  await addAgentTaskNote(db, { organizationId: o.org, taskId: childCfo.id, userId: o.user, body: SECRET_NOTE, now: before(1), expectsAnswer: true });
  await addAgentTaskNote(db, { organizationId: o.org, taskId: childCfo.id, userId: o.user, body: SECRET_NOTE, now: before(2), expectsAnswer: false });
  const closed = await task(o, 'rnd', before(35));
  await addAgentTaskNote(db, { organizationId: o.org, taskId: closed.id, userId: o.user, body: SECRET_NOTE, now: before(34), expectsAnswer: true });
  await move(o, closed.id, 'cancelled', before(33));
  // Tetti: il CMO fermo (tetto zero), il CFO con un tetto alto.
  await insertAgentBudgetVersion(db, { organizationId: o.org, agentKey: 'cmo', userId: o.user, version: 1, monthlyLimitEur: '0', reason: 'Fermo', now: before(20) });
  await insertAgentBudgetVersion(db, { organizationId: o.org, agentKey: 'cfo', userId: o.user, version: 1, monthlyLimitEur: '50.00', reason: 'Tetto', now: before(20) });
  // Battito acceso e un salto sul compito bloccato del CMO (tetto dell'agente raggiunto).
  const heartbeat = await setAgentTaskHeartbeat(db, { organizationId: o.org, userId: o.user, now: before(10), expectedVersion: 0, enabled: true, interval: '1h', reason: 'Prova' });
  await db.transaction((tx) =>
    writeHeartbeatSkip(tx, { organizationId: o.org, taskId: blocked.id, code: 'AGENT_BUDGET_REACHED', heartbeatVersionId: heartbeat.id, now: before(5) }),
  );
  return { parent, childCfo, blocked };
}

describe('organigramma degli agenti', () => {
  it('copie dei contratti uguali a core', () => {
    expect(AGENT_OVERVIEW_SIGNAL_VALUES).toEqual(AGENT_OVERVIEW_SIGNALS);
    expect(AGENT_OVERVIEW_DEPARTMENT_VALUES).toEqual(AGENT_OVERVIEW_DEPARTMENTS);
    expect(AGENT_OVERVIEW_MESSAGE_WAITING_HOURS_VALUE).toBe(AGENT_OVERVIEW_MESSAGE_WAITING_HOURS);
    expect(AGENT_OVERVIEW_BUDGET_NEAR_PERCENT_VALUE).toBe(AGENT_OVERVIEW_BUDGET_NEAR_PERCENT);
  });

  it('azienda senza nulla: cinque agenti, tutti a zero, senza modello', async () => {
    const o = await newOrg('vuota');
    const overview = agentOverviewResponseSchema.parse(await loadAgentOverview(db, { organizationId: o.org, now: T0 }));
    expect(overview.agents.map((a) => a.agentKey)).toEqual(['ceo', 'cfo', 'cmo', 'cto', 'rnd']);
    expect(overview.agents.every((a) => a.registered && a.active && a.model === null && a.tasks.notFinal === 0)).toBe(true);
    expect(overview.agents.every((a) => a.signals.join() === 'NO_MODEL')).toBe(true);
    expect(overview.links.map((l) => [l.to, l.openSubtasks, l.coveredByDelegation])).toEqual([
      ['cfo', 0, false],
      ['cmo', 0, false],
      ['cto', 0, false],
      ['rnd', 0, false],
    ]);
    expect(overview.heartbeatEnabled).toBe(false);
    expect(overview.emergencyStop).toBe(false);
    expect(overview.month).toBe('2026-12');
  });

  it('una squadra: numeri, legami, segnali; uguali alle funzioni delle pagine; altra azienda esclusa; nessun testo', async () => {
    const a = await newOrg('A');
    const b = await newOrg('B');
    await seedTeam(a);
    await seedTeam(b);
    // Un compito in più solo nell'altra azienda: non deve comparire.
    await task(b, 'rnd', before(3));

    const overview = agentOverviewResponseSchema.parse(await loadAgentOverview(db, { organizationId: a.org, now: T0 }));
    const agent = (key: string) => overview.agents.find((row) => row.agentKey === key) as (typeof overview.agents)[number];

    // Compiti per stato (dal database, per controllo).
    for (const row of overview.agents) {
      const counted = await sql`select status, count(*)::int as n from agent_tasks where organization_id = ${a.org} and agent_key = ${row.agentKey} group by status`;
      for (const { status, n } of counted) expect(row.tasks.byStatus[status as keyof typeof row.tasks.byStatus]).toBe(n);
    }
    expect(agent('rnd').tasks.byStatus.cancelled).toBe(1);
    expect(agent('rnd').tasks.notFinal).toBe(0);
    expect(agent('cmo').tasks.byStatus).toMatchObject({ proposed: 1, open: 1, blocked: 1 });
    expect(agent('cmo').tasks.notFinal).toBe(3);

    // Sotto-compiti e legami: due figli aperti del CEO (CFO e CTO), uno del CTO concluso non conta.
    expect(agent('ceo').subtasks.parentsWithOpenChildren).toBe(1);
    expect(agent('ceo').subtasks.openChildrenByAgent).toEqual({ ceo: 0, cfo: 1, cmo: 0, cto: 1, rnd: 0 });
    expect(agent('cfo').subtasks.openAsChild).toBe(1);
    expect(agent('cto').subtasks.openAsChild).toBe(1);
    expect(overview.links.map((l) => [l.to, l.openSubtasks])).toEqual([
      ['cfo', 1],
      ['cmo', 0],
      ['cto', 1],
      ['rnd', 0],
    ]);

    // Messaggi: stessa regola del riepilogo dei compiti (puntata 87).
    const summary = await agentTaskMessageSummary(db, a.org, T0);
    expect(overview.agents.reduce((sum, row) => sum + row.messages.waiting, 0)).toBe(summary.waiting);
    expect(overview.agents.reduce((sum, row) => sum + row.messages.waitingOverThreshold, 0)).toBe(summary.overdue);
    expect(agent('cfo').messages).toEqual({ waiting: 2, waitingOverThreshold: 1, oldestWaitingAt: before(30).toISOString() });
    expect(agent('rnd').messages.waiting).toBe(0);

    // Proposte: lo stesso conteggio di `GET /tasks/summary`, solo sulla scheda del CEO.
    expect(agent('ceo').proposalsToDecide).toBe(await countProposedAgentTasks(db, a.org));
    expect(agent('ceo').proposalsToDecide).toBe(1);
    expect(agent('cmo').proposalsToDecide).toBe(0);

    // Spesa: la stessa lettura di `GET /models/budget/agents`.
    const usage = await readAgentBudgetUsage(db, { organizationId: a.org, now: T0 });
    for (const row of overview.agents) {
      const month = usage.byAgent.get(row.agentKey) ?? { spent: 0n, reserved: 0n, committed: 0n };
      expect(row.budget.spentEur).toBe(formatEurAmount(month.spent));
      expect(row.budget.committedEur).toBe(formatEurAmount(month.committed));
    }
    expect(agent('cmo').budget).toMatchObject({ limitEur: '0.00', blocked: true });
    expect(agent('cfo').budget).toMatchObject({ limitEur: '50.00', blocked: false, percent: 0 });
    expect(overview.generalMonthlyLimitEur).toBe('1000.00');

    // Modello del CEO dall'assegnazione corrente; ultimo rapporto del CEO = la pianificazione.
    expect(agent('ceo').model?.primary.route).toBe('lmstudio');
    expect(agent('ceo').model?.fallback).toBeNull();
    expect(agent('ceo').lastReport).toMatchObject({ taskKey: 'ceo.task_planning', status: 'completed' });
    expect(agent('ceo').lastTaskUpdate).toBeNull();
    expect(agent('cfo').lastReport).toBeNull();

    // Battito e salti.
    expect(overview.heartbeatEnabled).toBe((await latestHeartbeatVersion(db, a.org))?.enabled);
    expect(agent('cmo').heartbeatSkips).toEqual({ total: 1, byCode: [{ code: 'AGENT_BUDGET_REACHED', count: 1 }], oldestSince: before(5).toISOString() });

    // Segnali.
    expect(agent('ceo').signals).toEqual(['PROPOSALS_TO_DECIDE']);
    expect(agent('cfo').signals).toEqual(['NO_MODEL', 'MESSAGES_WAITING_24H']);
    expect(agent('cmo').signals).toEqual(['NO_MODEL', 'BUDGET_STOPPED', 'TASKS_BLOCKED', 'HEARTBEAT_SKIPPING']);

    // Nessun testo: titoli, descrizioni, note e nomi non escono mai.
    const text = JSON.stringify(overview);
    for (const secret of [SECRET_TITLE, SECRET_NOTE, 'Descrizione riservata', 'Marta Prova', 'example.test']) expect(text).not.toContain(secret);

    // Altra azienda: i suoi numeri sono suoi (un compito del R&D in più).
    const other = await loadAgentOverview(db, { organizationId: b.org, now: T0 });
    expect(other.agents.find((row) => row.agentKey === 'rnd')?.tasks.byStatus.open).toBe(1);
    expect(agent('rnd').tasks.byStatus.open).toBe(0);
  });

  it('deleghe: in regola, sospesa, scaduta; il legame è coperto solo da una delega in regola', async () => {
    const o = await newOrg('deleghe');
    const base: Delegation = {
      id: 'd-ok', agentKey: 'ceo', activity: 'task.open', targetAgents: ['cfo'], maxPerDay: 1, maxCostCentsPerTask: 100, plafondCents: 500,
      heartbeatAllowed: false, grantedAt: before(24).toISOString(), expiresAt: new Date(T0.getTime() + 10 * 24 * HOUR).toISOString(), stopAfterCancelled: 2, suspension: null,
    } as Delegation;
    const list: Delegation[] = [
      base,
      { ...base, id: 'd-sospesa', targetAgents: ['cmo'], suspension: { at: before(2).toISOString(), reason: 'Sospesa' } } as unknown as Delegation,
      { ...base, id: 'd-scaduta', targetAgents: ['cto'], expiresAt: before(1).toISOString() },
    ];
    const [last] = await sql`select coalesce(max(version), 0)::int as v from policy_versions where organization_id = ${o.org}`;
    await sql`insert into policy_versions ${sql({
      organization_id: o.org,
      version: (last?.v as number) + 1,
      document: sql.json({ capabilities: [] } as never),
      change_kind: 'loosening',
      actor_kind: 'owner',
      actor_user_id: o.user,
      reason: 'Prova delle deleghe',
      evidence: 'Prova',
    } as never)}`;
    // Le deleghe arrivano dalla funzione passata (l'API passa la validazione del Governor): qui tre deleghe di prova.
    const withPolicy = await loadAgentOverview(db, { organizationId: o.org, now: T0, delegationsOfDocument: () => list });
    const row = (key: string) => withPolicy.agents.find((a) => a.agentKey === key) as (typeof withPolicy.agents)[number];
    expect(row('ceo').delegations.map((d) => [d.id, d.role, d.invalid])).toEqual([
      ['d-ok', 'delegate', 'GATE_MISSING'],
      ['d-sospesa', 'delegate', 'DELEGATION_SUSPENDED'],
      ['d-scaduta', 'delegate', 'DELEGATION_EXPIRED'],
    ]);
    // Senza verbali dei gate nessuna delega è in regola: il legame non è coperto.
    expect(row('cfo').delegations.map((d) => [d.id, d.role, d.invalid])).toEqual([['d-ok', 'target', 'GATE_MISSING']]);
    expect(withPolicy.links.every((link) => !link.coveredByDelegation)).toBe(true);
    // Con la funzione predefinita (`delegationsOf` di core) il documento senza deleghe non ne ha.
    const plain = await loadAgentOverview(db, { organizationId: o.org, now: T0 });
    expect(plain.agents.every((a) => a.delegations.length === 0)).toBe(true);
    expect(row('cmo').signals).toContain('DELEGATION_SUSPENDED');
    expect(row('cto').signals).toContain('DELEGATION_EXPIRED');
    expect(row('rnd').delegations).toEqual([]);
  });

  it('la lettura non scrive: righe invariate e transazione di sola lettura', async () => {
    const o = await newOrg('sola lettura');
    await seedTeam(o);
    const tables = ['agent_tasks', 'agent_task_transitions', 'agent_task_notes', 'agent_reports', 'model_calls', 'audit_events', 'domain_events', 'agent_task_heartbeat_skips'];
    const snapshot = async () => Promise.all(tables.map(async (table) => (await sql`select count(*)::int as n from ${sql(table)}`)[0]?.n as number));
    const beforeCounts = await snapshot();
    for (let i = 0; i < 3; i++) await loadAgentOverview(db, { organizationId: o.org, now: T0 });
    expect(await snapshot()).toEqual(beforeCounts);
  });
});
