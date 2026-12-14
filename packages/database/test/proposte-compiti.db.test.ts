import { checkTaskPlanning, PROPOSED_DAILY_TASK_PROPOSAL_CAP, type TaskPlanningOutput, type TaskPlanningProposal } from '@iconweave/contracts';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyTaskProposals,
  countProposedAgentTasks,
  createAgentTask,
  createDatabase,
  type Database,
  listTaskProposals,
  proposalsOfTasks,
  readTaskPlanningFacts,
  readTaskProposalCap,
  transitionAgentTask,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';
import { completedPlanningReport } from './planning-report.js';

// Proposte di compito del CEO (migrazione 0060, Prompt 2 della puntata 62) su PostgreSQL reale: dati inviati (riferimenti,
// titoli ripuliti, nessun contatto), creazione dei compiti proposti nella transazione del rapporto e scarti per ogni
// motivo, tetto giornaliero del codice e del database (anche con due rapporti in corsa), vincoli della riga e della
// proposta, accettazione con il battito, isolamento tra aziende.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
interface Org {
  org: string;
  user: string;
}
let counter = 0;
/** Venerdì 27/11/2026 alle 10:00 di Roma. */
const T0 = new Date('2026-11-27T09:00:00.000Z');
const DAY = 86_400_000;
const at = (days: number, minutes = 0) => new Date(T0.getTime() + days * DAY + minutes * 60_000);

async function newOrg(name: string): Promise<Org> {
  counter += 1;
  const seeded = await seedOwner(db, { organizationName: `Proposte ${name} ${counter}`, email: `proposte-${counter}@example.test`, fullName: 'Marta Prova' });
  return { org: seeded.organizationId, user: seeded.userId };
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

const proposal = (fields: Partial<TaskPlanningProposal> = {}): TaskPlanningProposal => ({
  agentKey: 'cmo',
  title: 'Qualificare il lead',
  description: 'Raccogliere ciò che manca.',
  reason: 'Il lead è nuovo.',
  linkRef: null,
  ...fields,
});
const output = (proposals: TaskPlanningProposal[], summary = 'Proposte di oggi.'): TaskPlanningOutput => ({ summary, status: 'ok', proposals, notes: [] });

/** Rapporto completato con la risposta e le proposte scritte dal codice, nella stessa transazione, come fa il worker. */
async function propose(target: Org, now: Date, value: TaskPlanningOutput) {
  const facts = await readTaskPlanningFacts(db, { organizationId: target.org, now });
  const reportId = await completedPlanningReport(sql, db, target, now, value, facts);
  const rows = await db.transaction((tx) =>
    applyTaskProposals(tx, { organizationId: target.org, reportId, now, facts, output: value, checks: checkTaskPlanning(value, facts) }),
  );
  return { reportId, rows, facts };
}

const planTask = (target: Org, reportId: string, title: string, createdAt: Date) =>
  sql.begin(async (tx) => {
    const [created] = await tx`insert into agent_tasks ${tx({ organization_id: target.org, origin: 'ceo', agent_key: 'cfo', title, description: 'D', status: 'proposed', proposed_by_report_id: reportId, created_at: createdAt, updated_at: createdAt } as never)} returning id`;
    await tx`insert into agent_task_transitions ${tx({ organization_id: target.org, agent_task_id: created?.id, version: 1, to_status: 'proposed', actor_agent_key: 'ceo', created_at: createdAt } as never)}`;
    return created?.id as string;
  });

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

describe('dati inviati', () => {
  it('compiti e collegabili con i riferimenti, titoli ripuliti, lead senza azienda esclusi, tetto proposto', async () => {
    const A = await newOrg('dati');
    const B = await newOrg('altra');
    await createAgentTask(db, {
      organizationId: A.org, userId: A.user, now: T0, agentKey: 'cfo', title: 'Parlare con Marta Prova di mario@esempio.it', description: 'D',
      deadline: '2026-11-30', maxCostEur: null, heartbeatEnabled: false, initiativeId: null, opportunityId: null, leadId: null, clientId: null,
    });
    await sql`insert into leads (organization_id, source, received_at, legal_basis, contact_name, company_name) values (${A.org}, 'manual', ${T0}, 'Richiesta', 'Mario Rossi', 'Rossi Srl')`;
    await sql`insert into leads (organization_id, source, received_at, legal_basis, contact_name, email) values (${A.org}, 'manual', ${T0}, 'Richiesta', 'Solo Persona', 'persona@esempio.it')`;
    await sql`insert into leads (organization_id, source, received_at, legal_basis, contact_name, company_name) values (${B.org}, 'manual', ${T0}, 'Richiesta', 'Altro', 'Azienda B')`;
    const facts = await readTaskPlanningFacts(db, { organizationId: A.org, now: T0 });
    expect(facts.tasks.byAgentStatus).toEqual([{ agentKey: 'cfo', status: 'open', count: 1 }]);
    expect(facts.tasks.items).toHaveLength(1);
    expect(facts.tasks.items[0]).toMatchObject({ ref: 'T1', status: 'open', origin: 'owner', deadline: '2026-11-30', daysToDeadline: 3 });
    expect(facts.tasks.items[0]?.title).not.toMatch(/Marta|mario@/);
    expect(facts.linkables.leads.items.map((item) => [item.ref, item.title])).toEqual([['L1', 'Rossi Srl']]);
    expect(facts.proposals).toEqual({ cap: 3, capIsProposed: true, createdToday: 0, remainingToday: 3 });
    // Versione 2 (puntata 73): consensi del briefing con la coda a parte; nessuna richiesta, campi della coda vuoti.
    expect(facts.schemaVersion).toBe(2);
    expect(facts.company.approvals).toEqual({ pending: 0, oldestPendingHours: null, queued: 0, oldestQueuedHours: null, lastQueuedExpectedDay: null, approvedExpiringWithin24h: 0 });
    const text = JSON.stringify(facts);
    for (const secret of ['Mario Rossi', 'persona@esempio.it', 'Solo Persona', 'Azienda B']) expect(text).not.toContain(secret);
  });
});

describe('proposte del CEO', () => {
  it('nasce un compito proposto per ogni proposta valida, con il collegamento tradotto e il rimando al rapporto', async () => {
    const A = await newOrg('crea');
    const [lead] = await sql`insert into leads (organization_id, source, received_at, legal_basis, contact_name, company_name) values (${A.org}, 'manual', ${T0}, 'Richiesta', 'Mario', 'Bianchi Spa') returning id`;
    const { reportId, rows } = await propose(A, T0, output([proposal({ linkRef: 'L1' })]));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ position: 1, outcome: 'created', discardReason: null, linkRef: 'L1', leadId: lead?.id });
    const [task] = await sql`select origin, status, created_by, proposed_by_report_id, lead_id, heartbeat_enabled from agent_tasks where id = ${rows[0]?.agentTaskId as string}`;
    expect(task).toEqual({ origin: 'ceo', status: 'proposed', created_by: null, proposed_by_report_id: reportId, lead_id: lead?.id, heartbeat_enabled: false });
    const [history] = await sql`select from_status, to_status, actor_agent_key, actor_user_id from agent_task_transitions where agent_task_id = ${rows[0]?.agentTaskId as string}`;
    expect(history).toEqual({ from_status: null, to_status: 'proposed', actor_agent_key: 'ceo', actor_user_id: null });
    expect(await countProposedAgentTasks(db, A.org)).toBe(1);
    expect((await proposalsOfTasks(db, A.org, [rows[0]?.agentTaskId as string])).get(rows[0]?.agentTaskId as string)).toEqual({ reportId, position: 1, reason: 'Il lead è nuovo.' });
    expect(await listTaskProposals(db, A.org, reportId)).toHaveLength(1);
  });

  it('scarti con il motivo: doppione, agente non attivo, tetto raggiunto', async () => {
    const A = await newOrg('scarti');
    await createAgentTask(db, {
      organizationId: A.org, userId: A.user, now: T0, agentKey: 'cfo', title: 'Controllare le spese', description: 'D',
      deadline: null, maxCostEur: null, heartbeatEnabled: false, initiativeId: null, opportunityId: null, leadId: null, clientId: null,
    });
    await sql`update agents set active = false where organization_id = ${A.org} and key = 'rnd'`;
    const first = await propose(A, T0, output([proposal({ title: 'Controllare le spese!' }), proposal({ title: 'Ricerca', agentKey: 'rnd' }), proposal({ title: 'Uno' })]));
    expect(first.rows.map((row) => [row.outcome, row.discardReason])).toEqual([
      ['discarded', 'DUPLICATE'],
      ['discarded', 'AGENT_INACTIVE'],
      ['created', null],
    ]);
    const second = await propose(A, at(0, 30), output([proposal({ title: 'Due' }), proposal({ title: 'Tre' }), proposal({ title: 'Quattro' })]));
    expect(second.rows.map((row) => [row.outcome, row.discardReason])).toEqual([
      ['created', null],
      ['created', null],
      ['discarded', 'CAP_REACHED'],
    ]);
    expect(await readTaskProposalCap(db as never, A.org, at(0, 31))).toMatchObject({ createdToday: 3, remainingToday: 0 });
    // Il giorno dopo (Roma) il tetto riparte.
    expect(await readTaskProposalCap(db as never, A.org, at(1))).toMatchObject({ createdToday: 0, remainingToday: 3 });
  });

  it('con un errore grave nessun compito nasce: riferimento sconosciuto, numeri inventati, azioni affermate', async () => {
    const A = await newOrg('gravi');
    const unknown = await propose(A, T0, output([proposal({ title: 'Uno' }), proposal({ title: 'Due', linkRef: 'O4' })]));
    expect(unknown.rows.map((row) => [row.outcome, row.discardReason, row.opportunityId])).toEqual([
      ['discarded', 'CHECKS_FAILED', null],
      ['discarded', 'UNKNOWN_REF', null],
    ]);
    const invented = await propose(A, at(0, 10), output([proposal({ title: 'Tre', description: 'Chiamare 47 clienti.' })]));
    expect(invented.rows.map((row) => row.discardReason)).toEqual(['CHECKS_FAILED']);
    const claimed = await propose(A, at(0, 20), output([proposal({ title: 'Quattro' })], 'Ho creato il compito per il CMO.'));
    expect(claimed.rows.map((row) => row.discardReason)).toEqual(['CHECKS_FAILED']);
    expect(await countProposedAgentTasks(db, A.org)).toBe(0);
  });

  it('due rapporti in corsa sotto lo stesso tetto: ne nascono al più tre in tutto', async () => {
    const A = await newOrg('corsa');
    const facts = await readTaskPlanningFacts(db, { organizationId: A.org, now: T0 });
    const one = output([proposal({ title: 'A1' }), proposal({ title: 'A2' })]);
    const two = output([proposal({ title: 'B1' }), proposal({ title: 'B2' })]);
    const reportOne = await completedPlanningReport(sql, db, A, T0, one, facts);
    const reportTwo = await completedPlanningReport(sql, db, A, at(0, 1), two, facts);
    const apply = (reportId: string, value: TaskPlanningOutput) =>
      db.transaction((tx) => applyTaskProposals(tx, { organizationId: A.org, reportId, now: at(0, 2), facts, output: value, checks: checkTaskPlanning(value, facts) }));
    const [rowsOne, rowsTwo] = await Promise.all([apply(reportOne, one), apply(reportTwo, two)]);
    const all = [...rowsOne, ...rowsTwo];
    expect(all.filter((row) => row.outcome === 'created')).toHaveLength(3);
    expect(all.filter((row) => row.discardReason === 'CAP_REACHED')).toHaveLength(1);
    const [count] = await sql`select count(*)::int as n from agent_tasks where organization_id = ${A.org} and origin = 'ceo'`;
    expect(count?.n).toBe(3);
  });
});

describe('vincoli nel database', () => {
  it('una proposta del CEO nasce solo da un ceo.task_planning completato, al più tre per rapporto', async () => {
    const A = await newOrg('vincoli');
    const base = { organization_id: A.org, origin: 'ceo', agent_key: 'cfo', title: 'T', description: 'D', status: 'proposed', created_at: T0, updated_at: T0 };
    expect(await rejection(sql`insert into agent_tasks ${sql(base as never)}`)).toMatch(/agent_tasks_proposed_by_ck|suo rapporto completato|ceo\.task_planning o da un ceo\.task_update completato/);
    const [briefing] = await sql`insert into agent_reports (organization_id, agent_id, task_key, requested_by, requested_at)
      select ${A.org}, id, 'ceo.briefing', ${A.user}, ${T0} from agents where organization_id = ${A.org} and key = 'ceo' returning id`;
    expect(await rejection(sql`insert into agent_tasks ${sql({ ...base, proposed_by_report_id: briefing?.id } as never)}`)).toMatch(/suo rapporto completato|ceo\.task_planning o da un ceo\.task_update completato/);
    await sql`update agent_reports set status = 'failed', outcome_code = 'TIMEOUT', finished_at = ${T0} where id = ${briefing?.id as string}`;
    const reportId = await completedPlanningReport(sql, db, A, T0);
    // Un proprietario non porta il rapporto.
    expect(await rejection(sql`insert into agent_tasks ${sql({ ...base, origin: 'owner', status: 'open', created_by: A.user, proposed_by_report_id: reportId } as never)}`)).toMatch(/agent_tasks_proposed_by_ck/);
    for (const title of ['P1', 'P2', 'P3']) await planTask(A, reportId, title, T0);
    const other = await completedPlanningReport(sql, db, A, at(1));
    expect(await rejection(planTask(A, reportId, 'P4', at(1)))).toMatch(/al più 3 compiti per rapporto/);
    // Il rapporto che l'ha proposto non cambia.
    const [task] = await sql`select id from agent_tasks where proposed_by_report_id = ${reportId} limit 1`;
    expect(await rejection(sql`update agent_tasks set proposed_by_report_id = ${other}, version = 2 where id = ${task?.id as string}`)).toMatch(/non cambiano/);
  });

  it('tetto giornaliero imposto anche dal database, con il valore della policy; CHECK sulla policy', async () => {
    const A = await newOrg('tetto');
    const version = (n: number, limits: Record<string, unknown>) => ({
      organization_id: A.org, version: n, document: sql.json({ capabilities: [], limits } as never), change_kind: 'restriction',
      actor_kind: 'owner', actor_user_id: A.user, reason: 'Prova',
    });
    const [proposed] = await sql`select agent_tasks_daily_proposal_cap(${A.org}) as cap`;
    expect(proposed?.cap).toBe(PROPOSED_DAILY_TASK_PROPOSAL_CAP);
    expect(await rejection(sql`insert into policy_versions ${sql(version(1, { dailyTaskProposalCap: 21 }) as never)}`)).toMatch(/policy_versions_daily_task_proposal_cap_ck/);
    expect(await rejection(sql`insert into policy_versions ${sql(version(1, { dailyTaskProposalCap: 1.5 }) as never)}`)).toMatch(/policy_versions_daily_task_proposal_cap_ck/);
    await sql`insert into policy_versions ${sql(version(1, { dailyTaskProposalCap: 1 }) as never)}`;
    const reportId = await completedPlanningReport(sql, db, A, T0);
    await planTask(A, reportId, 'Primo', T0);
    expect(await rejection(planTask(A, reportId, 'Secondo', at(0, 5)))).toMatch(/tetto di 1 compiti proposti dal CEO già raggiunto/);
    // Il giorno dopo nel fuso di Roma si riparte; un compito del proprietario non conta mai.
    await planTask(A, reportId, 'Domani', at(1));
    expect(await readTaskProposalCap(db as never, A.org, at(1))).toEqual({ cap: 1, capIsProposed: false, createdToday: 1, remainingToday: 0 });
  });

  it('proposte in sola aggiunta, coerenti con il compito nato; accettare sceglie il battito, gli altri passaggi no', async () => {
    const A = await newOrg('proposte');
    const B = await newOrg('altra');
    const { rows, reportId } = await propose(A, T0, output([proposal({ title: 'Da accettare' }), proposal({ title: 'Da respingere' })]));
    const first = rows[0]?.id as string;
    expect(await rejection(sql`update agent_task_proposals set reason = 'x' where id = ${first}`)).toMatch(/non si modificano/);
    expect(await rejection(sql`delete from agent_task_proposals where id = ${first}`)).toMatch(/non si modificano/);
    expect(
      await rejection(sql`insert into agent_task_proposals ${sql({ organization_id: A.org, report_id: reportId, position: 3, agent_key: 'cmo', title: 'Altro', description: 'D', reason: 'R', outcome: 'created', agent_task_id: rows[1]?.agentTaskId } as never)}`),
    ).toMatch(/non è quello proposto|agent_task_proposals_task_uq/);
    expect(
      await rejection(sql`insert into agent_task_proposals ${sql({ organization_id: A.org, report_id: reportId, position: 3, agent_key: 'cmo', title: 'Altro', description: 'D', reason: 'R', outcome: 'discarded' } as never)}`),
    ).toMatch(/agent_task_proposals_outcome_ck/);
    const accepted = rows[0]?.agentTaskId as string;
    const refused = rows[1]?.agentTaskId as string;
    // Altra azienda: non si trova.
    expect(await transitionAgentTask(db, { organizationId: B.org, taskId: accepted, userId: B.user, now: at(0, 5), to: 'open', expectedVersion: 1, reason: null })).toBeNull();
    await expect(
      transitionAgentTask(db, { organizationId: A.org, taskId: refused, userId: A.user, now: at(0, 5), to: 'rejected', expectedVersion: 1, reason: 'Non serve', heartbeatEnabled: true }),
    ).rejects.toMatchObject({ code: 'AGENT_TASK_HEARTBEAT_CHOICE_NOT_ALLOWED', field: 'heartbeatEnabled' });
    const opened = await transitionAgentTask(db, { organizationId: A.org, taskId: accepted, userId: A.user, now: at(0, 5), to: 'open', expectedVersion: 1, reason: null, heartbeatEnabled: true });
    expect(opened).toMatchObject({ status: 'open', heartbeatEnabled: true, version: 2 });
    // A mano: il battito insieme a un altro passaggio è un cambio di contenuto.
    expect(await rejection(sql`update agent_tasks set status = 'in_progress', heartbeat_enabled = false, version = 3 where id = ${accepted}`)).toMatch(/non cambia il contenuto/);
    expect(await countProposedAgentTasks(db, A.org)).toBe(1);
    expect(await countProposedAgentTasks(db, B.org)).toBe(0);
  });
});
