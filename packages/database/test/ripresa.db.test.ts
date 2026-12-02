import { randomUUID } from 'node:crypto';
import { evaluateGateEvidence } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AgentReportError,
  closeLostWorkerExecutions,
  createDatabase,
  type Database,
  listInterruptedWork,
  readGateFacts,
  readInterruptedWorkSummary,
  registerWorkerInstance,
  resumeAgentReport,
  stopWorkerInstance,
  touchWorkerInstance,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Ripresa dopo un crash (migrazione 0063, prove T05 e T12) su PostgreSQL reale: istanze del worker in sola aggiunta con
// il solo battito e l'arresto, esecuzioni con l'istanza che le ha prese, chiusura immediata all'arresto ordinato
// (`WORKER_STOPPED`) e per le istanze perse (`WORKER_LOST`) con compare-and-set, «Chiedi di nuovo» su un rapporto
// interrotto, vista del lavoro interrotto e fatti del gate G1. Istanti sempre espliciti.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', cto: '' };
const B = { org: '', user: '', cto: '' };
// Ogni prova parte un giorno dopo la precedente: un rapporto di una prova non «riprende» quello di un'altra.
let T0 = new Date('2026-10-01T10:00:00.000Z');
const MIN = 60_000;
const at = (minutes: number) => new Date(T0.getTime() + minutes * MIN);
const noSend = async () => undefined;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 4 });
  db = connection.db;
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(db, { organizationName: `Ripresa ${name}`, email: `ripresa-${name}@example.test`, fullName: name });
    target.org = seeded.organizationId;
    target.user = seeded.userId;
    const [agent] = await sql`select id from agents where organization_id = ${target.org} and key = 'cto'`;
    target.cto = agent?.id as string;
  }
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

// Ogni prova parte senza esecuzioni in corso (chiuse, non cancellate: il database non lo permette).
beforeEach(async () => {
  T0 = new Date(T0.getTime() + 24 * 60 * MIN);
  await sql`update agent_reports set status = 'failed', outcome_code = 'QUEUE_EXPIRED', finished_at = coalesce(started_at, requested_at), lease_until = null
    where status in ('queued', 'running')`;
  await sql`update backup_runs set status = 'failed', error_code = 'QUEUE_EXPIRED', finished_at = coalesce(started_at, queued_at), lease_until = null
    where status in ('queued', 'running')`;
  await sql`update import_runs set status = 'failed', outcome_code = 'INTERNAL', message = 'chiusa dalla prova', finished_at = coalesce(started_at, requested_at)
    where status in ('queued', 'running')`;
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

type Owner = typeof A;

/** Rapporto tecnico del CTO preso in carico dall'istanza indicata. */
async function runningReport(owner: Owner, instanceId: string | null, requestedAt = at(-10)): Promise<string> {
  const [row] = await sql`insert into agent_reports ${sql({
    organization_id: owner.org,
    agent_id: owner.cto,
    task_key: 'cto.system_report',
    requested_by: owner.user,
    requested_at: requestedAt,
  })} returning id`;
  const id = row?.id as string;
  await sql`update agent_reports set status = 'running', started_at = ${new Date(requestedAt.getTime() + 1000)},
    lease_until = ${at(30)}, input = '{"schemaVersion":1}'::jsonb, input_hash = ${'a'.repeat(64)}, worker_instance_id = ${instanceId}
    where id = ${id}`;
  return id;
}

async function runningBackup(owner: Owner, instanceId: string): Promise<string> {
  const [row] = await sql`insert into backup_runs (organization_id, kind, origin, requested_by, queued_at)
    values (${owner.org}, 'backup', 'manual', ${owner.user}, ${at(-10)}) returning id`;
  const id = row?.id as string;
  await sql`update backup_runs set status = 'running', started_at = ${at(-9)}, lease_until = ${at(30)}, worker_instance_id = ${instanceId} where id = ${id}`;
  return id;
}

async function runningImport(owner: Owner, instanceId: string): Promise<string> {
  const [row] = await sql`insert into import_runs (organization_id, source, trigger, requested_by, requested_at)
    values (${owner.org}, 'fatture_in_cloud', 'manual', ${owner.user}, ${at(-10)}) returning id`;
  const id = row?.id as string;
  await sql`update import_runs set status = 'running', started_at = ${at(-9)}, heartbeat_at = ${at(-1)}, executor = 'prova',
    window_from = '2026-01-01', window_to = '2026-11-30', worker_instance_id = ${instanceId} where id = ${id}`;
  return id;
}

const instance = async (now = T0) => (await registerWorkerInstance(db, { now, codeVersion: '0063_ripresa', hostHash: '0123456789ab' })).id;

describe('istanze del worker (vincoli)', () => {
  it('nasce in funzione; battito solo in avanti; arresto una volta; identità fissa; nessuna cancellazione', async () => {
    const id = await instance();
    expect(await rejection(sql`insert into worker_instances (id, stopped_at) values (${randomUUID()}, now())`)).toMatch(/nasce in funzione/);
    expect(await rejection(sql`insert into worker_instances (id, code_version) values (${randomUUID()}, 'a b')`)).toMatch(/code_version_ck/);
    expect(await rejection(sql`insert into worker_instances (id, host_hash) values (${randomUUID()}, 'XYZ')`)).toMatch(/host_hash_ck/);
    expect(await touchWorkerInstance(db, { id, now: at(1) })).toBe(true);
    // un battito più vecchio non riporta indietro (greatest), uno scritto a mano è rifiutato
    expect(await touchWorkerInstance(db, { id, now: at(0) })).toBe(true);
    expect(await rejection(sql`update worker_instances set last_seen_at = ${at(0)} where id = ${id}`)).toMatch(/non torna indietro/);
    expect(await rejection(sql`update worker_instances set code_version = 'altro' where id = ${id}`)).toMatch(/non cambiano/);
    // dalla migrazione 0064 si toglie solo dalla pulizia della conservazione
    expect(await rejection(sql`delete from worker_instances where id = ${id}`)).toMatch(/solo dalla pulizia/);
    expect(await rejection(sql`truncate worker_instances cascade`)).toMatch(/.+/);
    await stopWorkerInstance(db, { id, now: at(2) });
    expect(await touchWorkerInstance(db, { id, now: at(3) })).toBe(false);
    expect(await rejection(sql`update worker_instances set last_seen_at = ${at(5)} where id = ${id}`)).toMatch(/ferma non cambia/);
  });

  it('esecuzioni: l\'istanza si scrive solo entrando o restando in corso, mai all\'inserimento, mai tolta', async () => {
    const id = await instance();
    expect(
      await rejection(sql`insert into backup_runs (organization_id, kind, origin, requested_by, worker_instance_id)
        values (${A.org}, 'backup', 'manual', ${A.user}, ${id})`),
    ).toMatch(/nasce|worker_instance/);
    const report = await runningReport(A, id);
    expect(await rejection(sql`update agent_reports set worker_instance_id = null where id = ${report}`)).toMatch(/worker_instance|transizione/);
    await sql`update agent_reports set status = 'failed', outcome_code = 'LEASE_EXPIRED', finished_at = ${at(1)}, lease_until = null where id = ${report}`;
    expect(await rejection(sql`update agent_reports set worker_instance_id = ${await instance()} where id = ${report}`)).toMatch(/.+/);
    const run = await runningImport(A, id);
    await sql`update import_runs set status = 'failed', outcome_code = 'INTERNAL', message = 'x', finished_at = ${at(1)} where id = ${run}`;
    expect(await rejection(sql`update import_runs set worker_instance_id = ${await instance()} where id = ${run}`)).toMatch(/.+/);
  });

  it('i codici WORKER_STOPPED e WORKER_LOST sono ammessi dove i codici sono chiusi', async () => {
    const id = await instance();
    const backup = await runningBackup(A, id);
    await sql`update backup_runs set status = 'failed', error_code = 'WORKER_LOST', finished_at = ${at(1)}, lease_until = null where id = ${backup}`;
    const run = await runningImport(A, id);
    expect(await rejection(sql`update import_runs set status = 'failed', outcome_code = 'ALTRO', message = 'x', finished_at = ${at(1)} where id = ${run}`)).toMatch(/outcome_code_ck/);
    await sql`update import_runs set status = 'failed', outcome_code = 'WORKER_STOPPED', message = 'x', finished_at = ${at(1)} where id = ${run}`;
  });
});

describe('chiusura immediata (T05, T12)', () => {
  it('arresto ordinato: l\'istanza si ferma e chiude rapporto, backup e importazione WORKER_STOPPED; le altre non cambiano', async () => {
    const mine = await instance();
    const other = await instance();
    const report = await runningReport(A, mine);
    const backup = await runningBackup(A, mine);
    const run = await runningImport(B, mine);
    const foreign = await runningReport(B, other);
    const closed = await stopWorkerInstance(db, { id: mine, now: at(1) });
    expect(closed).toMatchObject({ agentReports: 1, backups: 1, imports: 1, mail: 0, calendar: 0, comparisonItems: 0 });
    const [r] = await sql`select status, outcome_code, finished_at, lease_until, model_call_ids from agent_reports where id = ${report}`;
    expect(r).toMatchObject({ status: 'failed', outcome_code: 'WORKER_STOPPED', lease_until: null });
    const [b] = await sql`select status, error_code from backup_runs where id = ${backup}`;
    expect(b).toMatchObject({ status: 'failed', error_code: 'WORKER_STOPPED' });
    const [i] = await sql`select status, outcome_code, message from import_runs where id = ${run}`;
    expect(i).toMatchObject({ status: 'failed', outcome_code: 'WORKER_STOPPED' });
    expect(i?.message).toMatch(/interrotta/);
    const [f] = await sql`select status from agent_reports where id = ${foreign}`;
    expect(f?.status).toBe('running');
    const [w] = await sql`select stopped_at from worker_instances where id = ${mine}`;
    expect(w?.stopped_at).not.toBeNull();
    // ripetibile: una seconda chiamata non trova nulla
    expect(await stopWorkerInstance(db, { id: mine, now: at(2) })).toMatchObject({ agentReports: 0, backups: 0, imports: 0 });
  });

  it('istanza persa: senza battito da oltre 60 s ⇒ WORKER_LOST; un\'istanza viva e una finita nel frattempo non si toccano', async () => {
    const lost = await instance(at(0));
    const alive = await instance(at(0));
    await touchWorkerInstance(db, { id: alive, now: at(5) });
    const finished = await runningReport(A, lost, at(-20));
    // finito nel frattempo (compare-and-set: lo stato non è più `running`)
    await sql`update agent_reports set status = 'failed', outcome_code = 'TIMEOUT', finished_at = ${at(-15)}, lease_until = null where id = ${finished}`;
    const lostReport = await runningReport(A, lost);
    const aliveBackup = await runningBackup(A, alive);
    // a 60 s esatti dall'ultimo battito non è ancora persa
    expect((await closeLostWorkerExecutions(db, { now: at(1) })).agentReports).toBe(0);
    const closed = await closeLostWorkerExecutions(db, { now: at(5), exceptId: alive });
    expect(closed.agentReports).toBe(1);
    expect(closed.backups).toBe(0);
    const rows = await sql`select id, status, outcome_code from agent_reports where id in (${lostReport}, ${finished}) order by requested_at`;
    expect(rows.find((row) => row.id === lostReport)).toMatchObject({ status: 'failed', outcome_code: 'WORKER_LOST' });
    expect(rows.find((row) => row.id === finished)).toMatchObject({ status: 'failed', outcome_code: 'TIMEOUT' });
    const [b] = await sql`select status from backup_runs where id = ${aliveBackup}`;
    expect(b?.status).toBe('running');
    // l'istanza persa non risulta fermata in ordine
    const [w] = await sql`select stopped_at from worker_instances where id = ${lost}`;
    expect(w?.stopped_at).toBeNull();
  });

  it('due giri in corsa sulla stessa istanza persa ⇒ un solo esito', async () => {
    const lost = await instance(at(0));
    const report = await runningReport(A, lost);
    const [first, second] = await Promise.all([
      closeLostWorkerExecutions(db, { now: at(5) }),
      stopWorkerInstance(db, { id: lost, now: at(5) }),
    ]);
    expect(first.agentReports + second.agentReports).toBe(1);
    const [r] = await sql`select status, outcome_code from agent_reports where id = ${report}`;
    expect(r?.status).toBe('failed');
    expect(['WORKER_LOST', 'WORKER_STOPPED']).toContain(r?.outcome_code);
  });
});

describe('«Chiedi di nuovo»', () => {
  async function interrupted(owner: Owner): Promise<string> {
    const id = await instance();
    const report = await runningReport(owner, id);
    await stopWorkerInstance(db, { id, now: at(1) });
    return report;
  }

  it('rapporto nuovo, a mano, stesso compito; il vecchio non cambia; una seconda richiesta ⇒ ALREADY_RESUMED', async () => {
    const old = await interrupted(A);
    const [before] = await sql`select * from agent_reports where id = ${old}`;
    const sent: string[] = [];
    const row = await resumeAgentReport(db, async (_tx, job) => void sent.push(job.reportId), { organizationId: A.org, reportId: old, userId: A.user, now: at(2) });
    expect(row).toMatchObject({ status: 'queued', origin: 'manual', taskKey: 'cto.system_report', resumesReportId: old });
    expect(sent).toEqual([row?.id]);
    const [after] = await sql`select * from agent_reports where id = ${old}`;
    expect(after).toEqual(before);
    const error = await resumeAgentReport(db, noSend, { organizationId: A.org, reportId: old, userId: A.user, now: at(3) }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AgentReportError);
    expect(error).toMatchObject({ code: 'AGENT_REPORT_ALREADY_RESUMED', reportId: row?.id });
  });

  it('richieste concorrenti ⇒ una sola riuscita', async () => {
    const old = await interrupted(A);
    const results = await Promise.allSettled([
      resumeAgentReport(db, noSend, { organizationId: A.org, reportId: old, userId: A.user, now: at(2) }),
      resumeAgentReport(db, noSend, { organizationId: A.org, reportId: old, userId: A.user, now: at(2) }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: 'AGENT_REPORT_ALREADY_RESUMED' });
    const [count] = await sql`select count(*)::int as n from agent_reports where resumes_report_id = ${old}`;
    expect(count?.n).toBe(1);
  });

  it('altra azienda ⇒ null; non interrotto ⇒ NOT_INTERRUPTED; uno successivo in coda ⇒ ALREADY_RESUMED con il suo id', async () => {
    const old = await interrupted(A);
    expect(await resumeAgentReport(db, noSend, { organizationId: B.org, reportId: old, userId: B.user, now: at(2) })).toBeNull();
    const done = await runningReport(B, null, at(-30));
    await sql`update agent_reports set status = 'failed', outcome_code = 'TIMEOUT', finished_at = ${at(0)}, lease_until = null where id = ${done}`;
    await expect(resumeAgentReport(db, noSend, { organizationId: B.org, reportId: done, userId: B.user, now: at(2) })).rejects.toMatchObject({
      code: 'AGENT_REPORT_NOT_INTERRUPTED',
    });
    const later = await runningReport(A, null, at(1));
    await expect(resumeAgentReport(db, noSend, { organizationId: A.org, reportId: old, userId: A.user, now: at(2) })).rejects.toMatchObject({
      code: 'AGENT_REPORT_ALREADY_RESUMED',
      reportId: later,
    });
  });

  it('il database ammette la ripresa solo a mano, di un rapporto interrotto, con lo stesso compito, una volta, immutabile', async () => {
    const old = await interrupted(A);
    const insert = (fields: Record<string, unknown>) =>
      sql`insert into agent_reports ${sql({ organization_id: A.org, agent_id: A.cto, task_key: 'cto.system_report', requested_by: A.user, requested_at: at(3), ...fields })} returning id`;
    expect(await rejection(insert({ resumes_report_id: old, origin: 'scheduled', scheduled_for: '2026-11-30' }))).toMatch(/resumes_ck|ripres|pianific/);
    const done = await runningReport(A, null, at(-40));
    await sql`update agent_reports set status = 'failed', outcome_code = 'TIMEOUT', finished_at = ${at(0)}, lease_until = null where id = ${done}`;
    expect(await rejection(insert({ resumes_report_id: done }))).toMatch(/interrott/);
    expect(await rejection(insert({ resumes_report_id: randomUUID() }))).toMatch(/.+/);
    const [ok] = await insert({ resumes_report_id: old });
    expect(await rejection(sql`update agent_reports set resumes_report_id = null where id = ${ok?.id as string}`)).toMatch(/.+/);
    await sql`update agent_reports set status = 'failed', outcome_code = 'QUEUE_EXPIRED', finished_at = ${at(4)} where id = ${ok?.id as string}`;
    expect(await rejection(insert({ resumes_report_id: old }))).toMatch(/agent_reports_resumes_uq/);
  });
});

describe('vista del lavoro interrotto e gate G1', () => {
  it('righe per tipo con chi riprende, effetto possibile e ripresa; filtri; un\'altra azienda non vede nulla', async () => {
    const before = await listInterruptedWork(db, { organizationId: B.org, now: at(10), limit: 1000, offset: 0 });
    const id = await instance();
    const report = await runningReport(B, id);
    const backup = await runningBackup(B, id);
    await stopWorkerInstance(db, { id, now: at(1) });
    const list = await listInterruptedWork(db, { organizationId: B.org, now: at(10), limit: 1000, offset: 0 });
    const mine = list.items.filter((item) => !before.items.some((b) => b.id === item.id));
    const r = mine.find((item) => item.id === report);
    expect(r).toMatchObject({ kind: 'agent_report', code: 'WORKER_STOPPED', pickedUpBy: 'owner', possibleEffect: 'model_cost', state: 'open', resumable: true });
    expect(r?.subject.key).toBe('cto.system_report');
    expect(mine.find((item) => item.id === backup)).toMatchObject({ kind: 'backup', possibleEffect: 'none', pickedUpBy: 'owner', resumable: false });
    expect(list.windowDays).toBe(30);
    // filtri
    const onlyBackups = await listInterruptedWork(db, { organizationId: B.org, now: at(10), limit: 1000, offset: 0, kind: 'backup' });
    expect(onlyBackups.items.every((item) => item.kind === 'backup')).toBe(true);
    // ripreso ⇒ stato resumed con il rimando
    const resumed = await resumeAgentReport(db, noSend, { organizationId: B.org, reportId: report, userId: B.user, now: at(2) });
    const after = await listInterruptedWork(db, { organizationId: B.org, now: at(10), limit: 1000, offset: 0, state: 'resumed' });
    expect(after.items.find((item) => item.id === report)).toMatchObject({ state: 'resumed', resumable: false, resumedBy: { kind: 'agent_report', id: resumed?.id } });
    // l'azienda A non vede le righe di B
    const other = await listInterruptedWork(db, { organizationId: A.org, now: at(10), limit: 1000, offset: 0 });
    expect(other.items.some((item) => item.id === report || item.id === backup)).toBe(false);
    const summary = await readInterruptedWorkSummary(db, { organizationId: B.org, now: at(10) });
    expect(summary.total).toBe(summary.open + summary.resumed);
    expect(summary.byKind.agent_report.resumed).toBeGreaterThanOrEqual(1);
  });

  it('G1: non valutabile senza interruzioni; aperta da oltre 24 ore ⇒ non soddisfatta; ripresa ⇒ soddisfatta', async () => {
    const seeded = await seedOwner(db, { organizationName: 'Ripresa G1', email: 'ripresa-g1@example.test', fullName: 'G' });
    const C = { org: seeded.organizationId, user: seeded.userId, cto: '' };
    const [agent] = await sql`select id from agents where organization_id = ${C.org} and key = 'cto'`;
    C.cto = agent?.id as string;
    const g1 = async (now: Date) => evaluateGateEvidence('G1', await readGateFacts(db, { organizationId: C.org, now })).find((e) => e.code === 'INTERRUPTED_WORK_HANDLED');
    expect(await g1(at(10))).toMatchObject({ outcome: 'not_assessable', reason: 'NO_INTERRUPTIONS' });
    const id = await instance();
    const report = await runningReport(C, id);
    await stopWorkerInstance(db, { id, now: at(1) });
    expect(await g1(at(10))).toMatchObject({ outcome: 'met' });
    expect(await g1(at(60 * 25))).toMatchObject({ outcome: 'not_met', reason: 'INTERRUPTED_WORK_OPEN' });
    await resumeAgentReport(db, noSend, { organizationId: C.org, reportId: report, userId: C.user, now: at(2) });
    expect(await g1(at(60 * 25))).toMatchObject({ outcome: 'met' });
    // oltre la finestra di 30 giorni non conta più
    expect(await g1(at(60 * 24 * 31))).toMatchObject({ outcome: 'not_assessable' });
  });
});
