import { AGENT_REPORT_QUEUE, AGENT_REPORT_SCHEDULE_QUEUE } from '@iconweave/contracts';
import {
  and,
  applyInitiativeTransition,
  createDatabase,
  type Database,
  eq,
  insertInitiative,
  insertModelBudgetVersion,
  insertReportScheduleVersion,
  loadScheduleTurn,
  schema,
  seedOwner,
  sql,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakePresence } from '../testing/fake-presence.js';
import { sendAgentReportInTransaction } from './queue.js';
import { AgentReportScheduler, startAgentReportScheduleWorkers } from './scheduler.js';

// Giro della pianificazione dei rapporti su PostgreSQL reale e pg-boss vero: il rapporto pianificato nasce con il suo
// lavoro nella stessa transazione, al più uno per compito e giorno; fuori dalla finestra o in un giorno non scelto non
// nasce nulla; i salti si registrano con il motivo e si scrivono nel log una volta sola. Nessun modello chiamato: il
// lavoro `agent-report` resta in coda (nessun consumatore in questa prova). Istanti sempre espliciti.

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
let boss: PgBoss;
const logs: string[] = [];
const logger = { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) };
let scheduler: AgentReportScheduler;

/** Mercoledì 18/11/2026: 07:31 di Roma (06:31 UTC). */
const WED_0731 = new Date('2026-11-18T06:31:00.000Z');

async function owner(name: string, withBudget: boolean) {
  const seeded = await seedOwner(db, { organizationName: `Giro ${name}`, email: `giro-${name}@example.test`, fullName: name });
  if (withBudget) {
    await insertModelBudgetVersion(db, {
      organizationId: seeded.organizationId,
      userId: seeded.userId,
      version: 1,
      monthlyLimitEur: '100.00',
      dailyLimitEur: '10.00',
      perCallLimitEur: '1.00',
      usdEurRate: '0.92',
      alertThresholds: [50, 80],
      reason: 'Tetto per le prove',
      now: new Date('2026-11-01T00:00:00.000Z'),
    });
  }
  const schedule = await insertReportScheduleVersion(db, {
    organizationId: seeded.organizationId,
    taskKey: 'ceo.briefing',
    version: 1,
    enabled: true,
    minute: 450,
    weekdays: [1, 2, 3, 4, 5],
    reason: null,
    userId: seeded.userId,
    now: new Date('2026-11-01T00:00:00.000Z'),
  });
  return { org: seeded.organizationId, user: seeded.userId, schedule };
}

async function scheduledReports(org: string) {
  return db
    .select({ id: schema.agentReports.id, scheduledFor: schema.agentReports.scheduledFor, requestedBy: schema.agentReports.requestedBy })
    .from(schema.agentReports)
    .where(and(eq(schema.agentReports.organizationId, org), eq(schema.agentReports.origin, 'scheduled')));
}

async function queuedJobs(reportId: string): Promise<number> {
  const rows = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from pgboss.job where name = ${AGENT_REPORT_QUEUE} and data->>'reportId' = ${reportId}`,
  );
  return [...rows][0]?.n ?? 0;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 8 });
  db = connection.db;
  boss = new PgBoss({ connectionString: testDb.url, supervise: false, schedule: false, migrate: true });
  boss.on('error', () => undefined);
  await boss.start();
  for (const name of [AGENT_REPORT_QUEUE]) if (!(await boss.getQueue(name))) await boss.createQueue(name, { retryLimit: 0 });
  scheduler = new AgentReportScheduler({ db, send: sendAgentReportInTransaction(boss), logger });
});

afterAll(async () => {
  await boss?.stop({ graceful: false });
  await connection?.close();
  await testDb?.drop();
});

describe('giro della pianificazione', () => {
  it('turno dovuto ⇒ un rapporto pianificato a nome dell’autore, con il lavoro in coda; un secondo giro non fa nulla', async () => {
    const a = await owner('uno', true);
    logs.length = 0;
    const first = await scheduler.tick(WED_0731);
    const mine = first.results.filter((r) => r.organizationId === a.org);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.result.status).toBe('created');
    const reports = await scheduledReports(a.org);
    expect(reports).toEqual([{ id: expect.any(String), scheduledFor: '2026-11-18', requestedBy: a.user }]);
    expect(await queuedJobs(reports[0]?.id as string)).toBe(1);
    expect(logs.filter((m) => m.includes(reports[0]?.id as string))).toHaveLength(1);

    logs.length = 0;
    const second = await scheduler.tick(new Date(WED_0731.getTime() + 60_000));
    expect(second.results.find((r) => r.organizationId === a.org)?.result).toEqual({ status: 'already' });
    expect(await scheduledReports(a.org)).toHaveLength(1);
    expect(await queuedJobs(reports[0]?.id as string)).toBe(1);
    expect(logs).toEqual([]);
  });

  it('risveglio breve del computer: il giro non crea nulla; da sveglio davvero sì (puntata 107)', async () => {
    const a = await owner('sonno', true);
    const presence = new FakePresence();
    presence.awake = false;
    const sleepy = new AgentReportScheduler({ db, send: sendAgentReportInTransaction(boss), logger, presence });
    expect(await sleepy.tick(WED_0731)).toEqual({ due: 0, results: [] });
    expect(await scheduledReports(a.org)).toEqual([]);
    presence.awake = true;
    const awake = await sleepy.tick(WED_0731);
    expect(awake.results.find((r) => r.organizationId === a.org)?.result.status).toBe('created');
  });

  it('fuori dalla finestra, prima dell’ora o in un giorno non scelto: nulla', async () => {
    const a = await owner('due', true);
    for (const at of [
      '2026-11-18T06:29:00.000Z', // 07:29, prima dell'ora
      '2026-11-18T08:30:00.000Z', // 09:30, finestra chiusa (07:30 + 2 ore)
      '2026-11-18T14:00:00.000Z', // 15:00: nessun recupero
      '2026-11-21T06:31:00.000Z', // sabato
    ]) {
      const result = await scheduler.tick(new Date(at));
      expect(result.results.filter((r) => r.organizationId === a.org), at).toEqual([]);
    }
    expect(await scheduledReports(a.org)).toEqual([]);
    expect(await loadScheduleTurn(db, { organizationId: a.org, taskKey: 'ceo.briefing', scheduledFor: '2026-11-18' })).toBeUndefined();
  });

  it('senza tetto di spesa ⇒ turno saltato con il motivo, una riga di log; poi il tetto arriva e il rapporto nasce', async () => {
    const a = await owner('tre', false);
    logs.length = 0;
    const first = await scheduler.tick(WED_0731);
    expect(first.results.find((r) => r.organizationId === a.org)?.result).toEqual({ status: 'skipped', code: 'BUDGET_NOT_SET', changed: true });
    await scheduler.tick(new Date(WED_0731.getTime() + 60_000));
    await scheduler.tick(new Date(WED_0731.getTime() + 120_000));
    expect(logs.filter((m) => m.includes('BUDGET_NOT_SET'))).toHaveLength(1);
    expect(await loadScheduleTurn(db, { organizationId: a.org, taskKey: 'ceo.briefing', scheduledFor: '2026-11-18' })).toMatchObject({
      status: 'skipped',
      skipCode: 'BUDGET_NOT_SET',
    });
    await insertModelBudgetVersion(db, {
      organizationId: a.org,
      userId: a.user,
      version: 1,
      monthlyLimitEur: '100.00',
      dailyLimitEur: '10.00',
      perCallLimitEur: '1.00',
      usdEurRate: '0.92',
      alertThresholds: [50, 80],
      reason: 'Tetto arrivato dopo',
      now: new Date('2026-11-18T06:40:00.000Z'),
    });
    const later = await scheduler.tick(new Date('2026-11-18T06:45:00.000Z'));
    expect(later.results.find((r) => r.organizationId === a.org)?.result.status).toBe('created');
    expect(await loadScheduleTurn(db, { organizationId: a.org, taskKey: 'ceo.briefing', scheduledFor: '2026-11-18' })).toMatchObject({
      status: 'created',
      skipCode: null,
    });
  });

  it('rapporto che costerebbe più del tetto per chiamata ⇒ saltato, nessun rapporto né lavoro; alzato il tetto in tempo, parte', async () => {
    const a = await owner('spesa', true);
    await db.execute(sql`
      with entry as (
        insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
          input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, version, created_by)
        values (${a.org}, 'voce', 'Modello', 'anthropic_bedrock', 'eu.anthropic.claude-opus-5-5', '{"awsRegion": "eu-west-1"}'::jsonb,
          'standard', true, '500', '2500', 'USD', '2026-11-17', '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, 1, ${a.user})
        returning id)
      insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
      select ${a.org}, g.id, 1, entry.id, 'medium', ${a.user} from entry, agents g where g.organization_id = ${a.org} and g.key = 'ceo'`);
    logs.length = 0;
    const first = await scheduler.tick(WED_0731);
    expect(first.results.find((r) => r.organizationId === a.org)?.result).toEqual({ status: 'skipped', code: 'CALL_BUDGET_EXCEEDED', changed: true });
    await scheduler.tick(new Date(WED_0731.getTime() + 60_000));
    expect(logs.filter((m) => m.includes('CALL_BUDGET_EXCEEDED'))).toHaveLength(1);
    expect(await scheduledReports(a.org)).toEqual([]);
    await insertModelBudgetVersion(db, {
      organizationId: a.org, userId: a.user, version: 2, monthlyLimitEur: '100000.00', dailyLimitEur: '100000.00', perCallLimitEur: '100000.00',
      usdEurRate: '0.92', alertThresholds: [], reason: 'Tetto alzato nella finestra', now: new Date('2026-11-18T06:40:00.000Z'),
    });
    const later = await scheduler.tick(new Date('2026-11-18T06:45:00.000Z'));
    expect(later.results.find((r) => r.organizationId === a.org)?.result.status).toBe('created');
    expect(await scheduledReports(a.org)).toHaveLength(1);
  });

  it('pianificazione spenta: il giro non la vede', async () => {
    const a = await owner('quattro', true);
    await insertReportScheduleVersion(db, {
      organizationId: a.org,
      taskKey: 'ceo.briefing',
      version: 2,
      enabled: false,
      minute: 450,
      weekdays: [1, 2, 3, 4, 5],
      reason: 'Spenta',
      userId: a.user,
      now: new Date('2026-11-02T00:00:00.000Z'),
    });
    const result = await scheduler.tick(WED_0731);
    expect(result.results.filter((r) => r.organizationId === a.org)).toEqual([]);
  });

  it('giri concorrenti ⇒ un solo rapporto e un solo lavoro', async () => {
    const a = await owner('cinque', true);
    await Promise.all(Array.from({ length: 4 }, (_, i) => scheduler.tick(new Date(WED_0731.getTime() + i * 1000))));
    const reports = await scheduledReports(a.org);
    expect(reports).toHaveLength(1);
    expect(await queuedJobs(reports[0]?.id as string)).toBe(1);
  });

  it('rapporto della sera alle 19:00: il turno nasce per il suo compito, accanto al briefing del mattino', async () => {
    const a = await owner('sera', true);
    await insertReportScheduleVersion(db, {
      organizationId: a.org,
      taskKey: 'ceo.evening_report',
      version: 1,
      enabled: true,
      minute: 19 * 60,
      weekdays: [1, 2, 3, 4, 5],
      reason: null,
      userId: a.user,
      now: new Date('2026-11-01T00:00:00.000Z'),
    });
    // 18:59 di Roma: prima dell'ora, niente sera (e il briefing è fuori finestra).
    expect((await scheduler.tick(new Date('2026-11-18T17:59:00.000Z'))).results.filter((r) => r.organizationId === a.org)).toEqual([]);
    // 19:01 di Roma.
    const result = await scheduler.tick(new Date('2026-11-18T18:01:00.000Z'));
    const mine = result.results.filter((r) => r.organizationId === a.org);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ taskKey: 'ceo.evening_report', result: { status: 'created' } });
    const reports = await db
      .select({ id: schema.agentReports.id, taskKey: schema.agentReports.taskKey, scheduledFor: schema.agentReports.scheduledFor })
      .from(schema.agentReports)
      .where(and(eq(schema.agentReports.organizationId, a.org), eq(schema.agentReports.origin, 'scheduled')));
    expect(reports).toEqual([{ id: expect.any(String), taskKey: 'ceo.evening_report', scheduledFor: '2026-11-18' }]);
    expect(await queuedJobs(reports[0]?.id as string)).toBe(1);
    expect(await loadScheduleTurn(db, { organizationId: a.org, taskKey: 'ceo.evening_report', scheduledFor: '2026-11-18' })).toMatchObject({
      status: 'created',
      skipCode: null,
    });
  });

  it('rassegna della ricerca il lunedì alle 09:00: senza iniziative turno saltato NOTHING_TO_REVIEW, poi il rapporto nasce', async () => {
    const a = await owner('ricerca', true);
    await insertReportScheduleVersion(db, {
      organizationId: a.org,
      taskKey: 'rnd.weekly_review',
      version: 1,
      enabled: true,
      minute: 9 * 60,
      weekdays: [1],
      reason: null,
      userId: a.user,
      now: new Date('2026-11-01T00:00:00.000Z'),
    });
    // Lunedì 23/11/2026 alle 09:01 di Roma: nessuna iniziativa da esaminare.
    const first = await scheduler.tick(new Date('2026-11-23T08:01:00.000Z'));
    const weekly = (r: typeof first) => r.results.filter((x) => x.organizationId === a.org && x.taskKey === 'rnd.weekly_review');
    expect(weekly(first)).toEqual([expect.objectContaining({ result: { status: 'skipped', code: 'NOTHING_TO_REVIEW', changed: true } })]);
    expect(await loadScheduleTurn(db, { organizationId: a.org, taskKey: 'rnd.weekly_review', scheduledFor: '2026-11-23' })).toMatchObject({
      status: 'skipped',
      skipCode: 'NOTHING_TO_REVIEW',
    });
    // Un'iniziativa aperta arriva: al giro dopo, nella stessa finestra, il rapporto nasce con il suo lavoro.
    const at = new Date('2026-11-23T08:02:00.000Z');
    let row = await db.transaction((tx) =>
      insertInitiative(tx, {
        organizationId: a.org, origin: 'owner', kind: 'research', title: 'Prova', objective: 'Capire', responsibleAgentKey: 'rnd',
        evidence: [{ source: 'Colloqui', certainty: 'fact', note: null }], risks: [], alternatives: ['Uno', 'Due', 'Tre'], maxCostEur: '50.00',
        deadline: '2030-12-31', environment: null, completionCriterion: 'Fatto', stopRule: 'Oltre 50 euro', leadId: null, opportunityId: null,
        createdBy: a.user, now: at,
      }),
    );
    for (const to of ['PROPOSED', 'EVALUATING', 'AUTHORIZED']) {
      const next = await db.transaction((tx) =>
        applyInitiativeTransition(tx, {
          organizationId: a.org, id: row.id, expectedVersion: row.version, from: row.status, to, reason: null, actor: { userId: a.user }, now: at,
        }),
      );
      if (!next) throw new Error('Transizione non applicata');
      row = next;
    }
    const second = await scheduler.tick(new Date('2026-11-23T08:03:00.000Z'));
    expect(weekly(second)).toEqual([expect.objectContaining({ result: { status: 'created', reportId: expect.any(String) } })]);
    const created = weekly(second)[0]?.result as { reportId: string };
    expect(await queuedJobs(created.reportId)).toBe(1);
  });

  it('coda del giro: `stately`, nessun ritentativo; spenta con schedule null', async () => {
    await startAgentReportScheduleWorkers({ boss, scheduler, logger, schedule: null });
    expect(await boss.getQueue(AGENT_REPORT_SCHEDULE_QUEUE)).toMatchObject({ name: AGENT_REPORT_SCHEDULE_QUEUE, policy: 'stately', retryLimit: 0 });
  });
});
