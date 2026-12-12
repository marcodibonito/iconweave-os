import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  AgentReportError,
  type AgentReportScheduleRow,
  createDatabase,
  type Database,
  enabledReportSchedules,
  insertAgentBudgetVersion,
  insertModelBudgetVersion,
  insertReportScheduleVersion,
  lastScheduleTurns,
  latestReportSchedule,
  loadReportSchedules,
  loadScheduleTurn,
  reportScheduleOf,
  requestAgentReport,
  runScheduledReportTurn,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Rapporti pianificati (migrazione 0025) su PostgreSQL reale: versioni della pianificazione in sola aggiunta, origine e
// giorno del turno sui rapporti con al più un pianificato al giorno per compito, registro dei turni (creato o saltato con
// il motivo, riscritto solo se cambia), audit del proprietario, avvisi dei rapporti pianificati. Poi il turno: rapporto,
// turno e lavoro nella stessa transazione; salto per arresto, tetto assente, rapporto in corso; ripetibile.
// Istanti sempre espliciti: nessun confronto tra l'orologio del processo e `now()` del database.

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;
const A = { org: '', user: '', agents: {} as Record<string, string> };
const B = { org: '', user: '', agents: {} as Record<string, string> };
type Owner = typeof A;
const BRIEFING = 'ceo.briefing';
const SYSTEM = 'cto.system_report';
/** Mercoledì 18/11/2026 alle 07:31 di Roma (06:31 UTC). */
const T0 = new Date('2026-11-18T06:31:00.000Z');
const DAY = '2026-11-18';
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  closeDb = connection.close;
  for (const [target, name] of [[A, 'A'], [B, 'B']] as const) {
    const seeded = await seedOwner(db, { organizationName: `Pianificati ${name}`, email: `pianificati-${name}@example.test`, fullName: name });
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

/** Prossima versione della pianificazione di un compito (accesa alle 07:30 lun–ven, salvo campi diversi). */
async function schedule(owner: Owner, taskKey: string, fields: Partial<{ enabled: boolean; minute: number; weekdays: number[]; userId: string }> = {}) {
  const latest = await latestReportSchedule(db, owner.org, taskKey);
  return insertReportScheduleVersion(db, {
    organizationId: owner.org,
    taskKey: taskKey as typeof BRIEFING,
    version: (latest?.version ?? 0) + 1,
    enabled: fields.enabled ?? true,
    minute: fields.minute ?? 450,
    weekdays: fields.weekdays ?? [1, 2, 3, 4, 5],
    reason: null,
    userId: fields.userId ?? owner.user,
    now: T0,
  });
}

/** Chiude i rapporti in coda o in corso, così le prove non si bloccano a vicenda (un solo rapporto in corso per compito). */
async function closeActive(): Promise<void> {
  await sql`update agent_reports set status = 'failed', outcome_code = 'QUEUE_EXPIRED', finished_at = requested_at + interval '1 second'
    where organization_id in (${A.org}, ${B.org}) and status = 'queued'`;
}

const noSend = async () => undefined;

describe('schema', () => {
  it('due tabelle nuove, l’indice unico dei pianificati e le chiavi composte', async () => {
    const tables = await sql`select table_name from information_schema.tables where table_schema = 'public'
      and table_name in ('agent_report_schedules', 'agent_report_schedule_turns') order by table_name`;
    expect(tables.map((t) => t.table_name)).toEqual(['agent_report_schedule_turns', 'agent_report_schedules']);
    const [index] = await sql`select indexdef from pg_indexes where indexname = 'agent_reports_scheduled_uq'`;
    expect(index?.indexdef).toMatch(/UNIQUE INDEX .* \(organization_id, task_key, scheduled_for\) WHERE \(origin = 'scheduled'::text\)/);
    const keys = await sql`select conname, pg_get_constraintdef(oid) as def from pg_constraint
      where conrelid in ('agent_report_schedules'::regclass, 'agent_report_schedule_turns'::regclass) and contype = 'f' order by conname`;
    expect(keys.map((k) => [k.conname, k.def])).toEqual([
      ['agent_report_schedule_turns_organization_id_fkey', 'FOREIGN KEY (organization_id) REFERENCES organizations(id)'],
      ['agent_report_schedule_turns_report_id_fkey', 'FOREIGN KEY (organization_id, report_id) REFERENCES agent_reports(organization_id, id)'],
      ['agent_report_schedule_turns_schedule_id_fkey', 'FOREIGN KEY (organization_id, schedule_id) REFERENCES agent_report_schedules(organization_id, id)'],
      ['agent_report_schedules_created_by_fkey', 'FOREIGN KEY (organization_id, created_by) REFERENCES users(organization_id, id)'],
      ['agent_report_schedules_organization_id_fkey', 'FOREIGN KEY (organization_id) REFERENCES organizations(id)'],
    ]);
  });

  it('preferenze delle notifiche: il gruppo dei rapporti è acceso per difetto', async () => {
    const [column] = await sql`select column_default, is_nullable from information_schema.columns
      where table_name = 'notification_settings' and column_name = 'agent_reports_enabled'`;
    expect(column).toEqual({ column_default: 'true', is_nullable: 'NO' });
  });
});

describe('versioni della pianificazione', () => {
  it('in fila per azienda e compito, in sola aggiunta', async () => {
    const v1 = await schedule(B, SYSTEM, { enabled: false, weekdays: [] });
    expect(v1).toMatchObject({ version: 1, enabled: false, weekdays: [], runMinute: 450, reason: null });
    const base = { organization_id: B.org, task_key: SYSTEM, enabled: true, run_minute: 480, weekdays: [1], created_by: B.user };
    expect(await rejection(sql`insert into agent_report_schedules ${sql({ ...base, version: 3 })}`)).toMatch(/la versione nuova è 2/);
    const v2 = await schedule(B, SYSTEM, { weekdays: [1] });
    expect(v2.version).toBe(2);
    // L'altro compito ha la sua fila.
    expect((await schedule(B, BRIEFING, { enabled: false, weekdays: [] })).version).toBe(1);
    await expect(sql`update agent_report_schedules set enabled = false where id = ${v2.id}`).rejects.toThrow(/non si modifica/);
    await expect(sql`delete from agent_report_schedules where id = ${v2.id}`).rejects.toThrow(/non si modifica/);
    expect((await loadReportSchedules(db, B.org)).get(SYSTEM)?.version).toBe(2);
  });

  it('compito, ora, giorni, motivo e autore controllati', async () => {
    const latest = await latestReportSchedule(db, A.org, 'cfo.commentary');
    expect(latest).toBeUndefined();
    const base = { organization_id: A.org, task_key: SYSTEM, version: 1, enabled: true, run_minute: 480, weekdays: [1], created_by: A.user };
    expect(await rejection(sql`insert into agent_report_schedules ${sql({ ...base, task_key: 'cfo.commentary' })}`)).toMatch(/task_key_ck/);
    expect(await rejection(sql`insert into agent_report_schedules ${sql({ ...base, run_minute: 1440 })}`)).toMatch(/minute_ck/);
    expect(await rejection(sql`insert into agent_report_schedules ${sql({ ...base, run_minute: -1 })}`)).toMatch(/minute_ck/);
    for (const weekdays of [[2, 1], [1, 1], [0], [8], [1, 2, 3, 4, 5, 6, 7, 7]]) {
      expect(await rejection(sql`insert into agent_report_schedules ${sql({ ...base, weekdays })}`), String(weekdays)).toMatch(/weekdays_ck/);
    }
    expect(await rejection(sql`insert into agent_report_schedules ${sql({ ...base, weekdays: [] })}`)).toMatch(/weekdays_ck/);
    expect(await rejection(sql`insert into agent_report_schedules ${sql({ ...base, reason: '  ' })}`)).toMatch(/reason_ck/);
    expect(await rejection(sql`insert into agent_report_schedules ${sql({ ...base, created_by: B.user })}`)).toMatch(/created_by_fkey/);
  });
});

describe('origine dei rapporti', () => {
  afterEach(closeActive);

  it('a mano per difetto; origine e giorno del turno insieme', async () => {
    const row = await requestAgentReport(db, noSend, { organizationId: A.org, userId: A.user, taskKey: SYSTEM, now: T0 });
    expect(row).toMatchObject({ origin: 'manual', scheduledFor: null, requestedBy: A.user });
    await closeActive();
    const base = { organization_id: A.org, agent_id: A.agents.cto as string, task_key: SYSTEM, requested_by: A.user, requested_at: T0 };
    // Pianificato senza giorno: il trigger lo ferma già (nessuna pianificazione accesa qui); il CHECK resta dietro.
    expect(await rejection(sql`insert into agent_reports ${sql({ ...base, origin: 'scheduled' })}`)).toMatch(/pianificazione accesa|origin_ck/);
    expect(await rejection(sql`insert into agent_reports ${sql({ ...base, scheduled_for: DAY })}`)).toMatch(/origin_ck/);
    expect(await rejection(sql`insert into agent_reports ${sql({ ...base, origin: 'automatic', scheduled_for: DAY })}`)).toMatch(/origin_ck/);
  });

  it('un pianificato solo con la pianificazione accesa, a nome dell’autore dell’ultima versione', async () => {
    const base = { organization_id: A.org, agent_id: A.agents.cto as string, task_key: SYSTEM, requested_at: T0, origin: 'scheduled', scheduled_for: DAY };
    expect(await rejection(sql`insert into agent_reports ${sql({ ...base, requested_by: A.user })}`)).toMatch(/senza una pianificazione accesa/);
    await schedule(A, SYSTEM, { enabled: false, weekdays: [] });
    expect(await rejection(sql`insert into agent_reports ${sql({ ...base, requested_by: A.user })}`)).toMatch(/senza una pianificazione accesa/);
    await schedule(A, SYSTEM);
    // Un secondo utente della stessa azienda non è l'autore della versione in uso.
    const [other] = await sql`insert into users (organization_id, email, full_name) values (${A.org}, 'altro@example.test', 'Altro') returning id`;
    expect(await rejection(sql`insert into agent_reports ${sql({ ...base, requested_by: other?.id as string })}`)).toMatch(/autore della pianificazione/);
    const [row] = await sql`insert into agent_reports ${sql({ ...base, requested_by: A.user })} returning id`;
    // Al più uno al giorno per compito, anche finito.
    await closeActive();
    expect(await rejection(sql`insert into agent_reports ${sql({ ...base, requested_by: A.user })}`)).toMatch(/agent_reports_scheduled_uq/);
    // Origine e giorno non cambiano.
    await expect(sql`update agent_reports set status = 'failed', outcome_code = 'TIMEOUT', origin = 'manual', scheduled_for = null where id = ${row?.id as string}`).rejects.toThrow();
  });

  it('origine e giorno fanno parte dell’identità di un rapporto in corso', async () => {
    await schedule(A, BRIEFING);
    const [row] = await sql`insert into agent_reports ${sql({
      organization_id: A.org,
      agent_id: A.agents.ceo as string,
      task_key: BRIEFING,
      requested_by: A.user,
      requested_at: T0,
      origin: 'scheduled',
      scheduled_for: '2026-11-10',
    })} returning id`;
    await expect(
      sql`update agent_reports set status = 'failed', outcome_code = 'TIMEOUT', finished_at = requested_at + interval '1 second', scheduled_for = '2026-11-11' where id = ${row?.id as string}`,
    ).rejects.toThrow(/identità del rapporto/);
  });
});

describe('registro dei turni', () => {
  afterEach(closeActive);

  it('saltato con motivo, creato con il pianificato dello stesso compito e giorno; creato non cambia più', async () => {
    const v = await schedule(A, SYSTEM);
    const base = { organization_id: A.org, task_key: SYSTEM, scheduled_for: '2026-11-12', schedule_id: v.id, first_at: T0, updated_at: T0 };
    expect(await rejection(sql`insert into agent_report_schedule_turns ${sql({ ...base, status: 'skipped' })}`)).toMatch(/outcome_ck/);
    expect(await rejection(sql`insert into agent_report_schedule_turns ${sql({ ...base, status: 'skipped', skip_code: 'MAYBE' })}`)).toMatch(/skip_ck/);
    expect(await rejection(sql`insert into agent_report_schedule_turns ${sql({ ...base, status: 'created' })}`)).toMatch(/outcome_ck/);
    expect(await rejection(sql`insert into agent_report_schedule_turns ${sql({ ...base, status: 'skipped', skip_code: 'REPORT_PENDING', updated_at: at(-1) })}`)).toMatch(
      /times_ck/,
    );
    const briefing = await schedule(A, BRIEFING);
    expect(
      await rejection(sql`insert into agent_report_schedule_turns ${sql({ ...base, schedule_id: briefing.id, status: 'skipped', skip_code: 'REPORT_PENDING' })}`),
    ).toMatch(/pianificazione di un altro compito/);
    const [turn] = await sql`insert into agent_report_schedule_turns ${sql({ ...base, status: 'skipped', skip_code: 'REPORT_PENDING' })} returning id`;
    const turnId = turn?.id as string;
    // Rapporto a mano: non è il pianificato del turno.
    const manual = await requestAgentReport(db, noSend, { organizationId: A.org, userId: A.user, taskKey: SYSTEM, now: T0 });
    await expect(sql`update agent_report_schedule_turns set status = 'created', skip_code = null, report_id = ${manual.id} where id = ${turnId}`).rejects.toThrow(
      /non è il pianificato/,
    );
    await closeActive();
    // Pianificato di un altro giorno: nemmeno.
    const [other] = await sql`insert into agent_reports ${sql({
      organization_id: A.org,
      agent_id: A.agents.cto as string,
      task_key: SYSTEM,
      requested_by: A.user,
      requested_at: T0,
      origin: 'scheduled',
      scheduled_for: '2026-11-13',
    })} returning id`;
    await expect(sql`update agent_report_schedule_turns set status = 'created', skip_code = null, report_id = ${other?.id as string} where id = ${turnId}`).rejects.toThrow(
      /non è il pianificato/,
    );
    await closeActive();
    const [right] = await sql`insert into agent_reports ${sql({
      organization_id: A.org,
      agent_id: A.agents.cto as string,
      task_key: SYSTEM,
      requested_by: A.user,
      requested_at: T0,
      origin: 'scheduled',
      scheduled_for: '2026-11-12',
    })} returning id`;
    await expect(sql`update agent_report_schedule_turns set scheduled_for = '2026-11-14' where id = ${turnId}`).rejects.toThrow(/non cambiano/);
    await sql`update agent_report_schedule_turns set status = 'created', skip_code = null, report_id = ${right?.id as string}, updated_at = ${at(60)} where id = ${turnId}`;
    await expect(sql`update agent_report_schedule_turns set updated_at = ${at(120)} where id = ${turnId}`).rejects.toThrow(/creato non cambia/);
    await expect(sql`delete from agent_report_schedule_turns where id = ${turnId}`).rejects.toThrow(/non si cancella/);
    expect(await rejection(sql`insert into agent_report_schedule_turns ${sql({ ...base, status: 'skipped', skip_code: 'AGENT_MISSING' })}`)).toMatch(/day_uq/);
  });
});

describe('audit e notifiche', () => {
  afterEach(closeActive);

  it('cambio della pianificazione: solo del proprietario', async () => {
    const base = { organization_id: A.org, kind: 'agent_report_schedule_changed', details: sql.json({ taskKey: SYSTEM }) };
    expect(await rejection(sql`insert into audit_events ${sql({ ...base, actor_kind: 'system' })}`)).toMatch(/agent_report_schedule_ck/);
    await sql`insert into audit_events ${sql({ ...base, actor_kind: 'owner', actor_user_id: A.user })}`;
  });

  it('avviso di un rapporto pianificato finito, con la chiave del rapporto e il codice chiuso, immutabile', async () => {
    await schedule(A, BRIEFING);
    const [report] = await sql`insert into agent_reports ${sql({
      organization_id: A.org,
      agent_id: A.agents.ceo as string,
      task_key: BRIEFING,
      requested_by: A.user,
      requested_at: T0,
      origin: 'scheduled',
      scheduled_for: '2026-11-15',
    })} returning id`;
    const id = report?.id as string;
    const base = { organization_id: A.org, subject_id: id, status: 'pending', matured_at: at(600), due_at: at(600), report_task_key: BRIEFING };
    const failed = { ...base, kind: 'agent_report_failed', key: `agent-report:${id}`, report_reason: 'budget' };
    // Ancora in coda: nessun avviso.
    expect(await rejection(sql`insert into notifications ${sql(failed)}`)).toMatch(/rapporto pianificato finito/);
    await sql`update agent_reports set status = 'denied', outcome_code = 'BUDGET_NOT_SET', finished_at = ${at(300)} where id = ${id}`;
    expect(await rejection(sql`insert into notifications ${sql({ ...failed, kind: 'agent_report_ready', report_reason: null })}`)).toMatch(/rapporto pianificato finito/);
    expect(await rejection(sql`insert into notifications ${sql({ ...failed, key: `report:${id}` })}`)).toMatch(/notifications_key_ck/);
    expect(await rejection(sql`insert into notifications ${sql({ ...failed, report_reason: null })}`)).toMatch(/notifications_report_ck/);
    expect(await rejection(sql`insert into notifications ${sql({ ...failed, report_level: 'ok' })}`)).toMatch(/notifications_report_ck/);
    expect(await rejection(sql`insert into notifications ${sql({ ...failed, report_reason: 'Testo libero' })}`)).toMatch(/notifications_report_ck/);
    expect(await rejection(sql`insert into notifications ${sql({ ...failed, report_task_key: SYSTEM })}`)).toMatch(/rapporto pianificato finito/);
    const [row] = await sql`insert into notifications ${sql(failed)} returning id`;
    await expect(sql`update notifications set report_reason = 'other' where id = ${row?.id as string}`).rejects.toThrow(/non cambiano/);
    // Una sola chiave per rapporto.
    expect(await rejection(sql`insert into notifications ${sql(failed)}`)).toMatch(/key_uq|duplicate key/);
    // Altri tipi senza campi del rapporto.
    expect(
      await rejection(sql`insert into notifications ${sql({ ...failed, kind: 'approval_pending', key: `approval:${id}`, report_reason: null })}`),
    ).toMatch(/notifications_report_ck/);
  });

  it('un rapporto a mano non avvisa', async () => {
    const manual = await requestAgentReport(db, noSend, { organizationId: B.org, userId: B.user, taskKey: SYSTEM, now: T0 });
    await sql`update agent_reports set status = 'failed', outcome_code = 'TIMEOUT', finished_at = ${at(60)} where id = ${manual.id}`;
    const notice = {
      organization_id: B.org,
      kind: 'agent_report_failed',
      key: `agent-report:${manual.id}`,
      subject_id: manual.id,
      status: 'pending',
      matured_at: at(600),
      due_at: at(600),
      report_task_key: SYSTEM,
      report_reason: 'provider',
    };
    expect(await rejection(sql`insert into notifications ${sql(notice)}`)).toMatch(/rapporto pianificato finito/);
  });
});

describe('turno della pianificazione', () => {
  afterEach(closeActive);

  /** Organizzazione pulita per ogni prova del turno: le altre prove hanno già scritto versioni e rapporti. */
  async function freshOwner(name: string): Promise<Owner> {
    const seeded = await seedOwner(db, { organizationName: `Turni ${name}`, email: `turni-${name}@example.test`, fullName: name });
    const owner: Owner = { org: seeded.organizationId, user: seeded.userId, agents: {} };
    const rows = await sql`select key, id from agents where organization_id = ${owner.org}`;
    for (const row of rows) owner.agents[row.key as string] = row.id as string;
    return owner;
  }

  async function budget(owner: Owner) {
    await insertModelBudgetVersion(db, {
      organizationId: owner.org,
      userId: owner.user,
      version: 1,
      monthlyLimitEur: '120.00',
      dailyLimitEur: '8.00',
      perCallLimitEur: '2.00',
      usdEurRate: '0.92',
      alertThresholds: [50, 80],
      reason: 'Tetto per le prove',
      now: at(-3600),
    });
  }

  it('senza tetto ⇒ saltato BUDGET_NOT_SET, scritto una volta; arresto ⇒ motivo nuovo; poi creato nella stessa transazione', async () => {
    const owner = await freshOwner('uno');
    const v = await schedule(owner, BRIEFING);
    const first = await runScheduledReportTurn(db, noSend, { schedule: v, scheduledFor: DAY, now: T0 });
    expect(first).toEqual({ status: 'skipped', code: 'BUDGET_NOT_SET', changed: true });
    const again = await runScheduledReportTurn(db, noSend, { schedule: v, scheduledFor: DAY, now: at(60) });
    expect(again).toEqual({ status: 'skipped', code: 'BUDGET_NOT_SET', changed: false });
    expect(await loadScheduleTurn(db, { organizationId: owner.org, taskKey: BRIEFING, scheduledFor: DAY })).toMatchObject({
      status: 'skipped',
      skipCode: 'BUDGET_NOT_SET',
      updatedAt: expect.stringContaining('06:31:00'),
    });
    await budget(owner);
    await sql`insert into organization_controls ${sql({ organization_id: owner.org, emergency_stop_active: true, last_change_reason: 'Prova', changed_by: owner.user })}`;
    expect(await runScheduledReportTurn(db, noSend, { schedule: v, scheduledFor: DAY, now: at(120) })).toEqual({
      status: 'skipped',
      code: 'EMERGENCY_STOP',
      changed: true,
    });
    await sql`update organization_controls set emergency_stop_active = false where organization_id = ${owner.org}`;

    // Accodamento che fallisce: né rapporto né turno creato.
    const failing = async () => {
      throw new Error('coda non raggiungibile');
    };
    await expect(runScheduledReportTurn(db, failing, { schedule: v, scheduledFor: DAY, now: at(180) })).rejects.toThrow(/coda non raggiungibile/);
    expect(await loadScheduleTurn(db, { organizationId: owner.org, taskKey: BRIEFING, scheduledFor: DAY })).toMatchObject({ status: 'skipped' });

    const sent: { organizationId: string; reportId: string }[] = [];
    const created = await runScheduledReportTurn(db, async (_tx, job) => void sent.push(job), { schedule: v, scheduledFor: DAY, now: at(240) });
    expect(created.status).toBe('created');
    const reportId = created.status === 'created' ? created.reportId : '';
    expect(sent).toEqual([{ organizationId: owner.org, reportId }]);
    const [report] = await sql`select origin, scheduled_for::text as day, requested_by, status from agent_reports where id = ${reportId}`;
    expect(report).toEqual({ origin: 'scheduled', day: DAY, requested_by: owner.user, status: 'queued' });
    const turn = await loadScheduleTurn(db, { organizationId: owner.org, taskKey: BRIEFING, scheduledFor: DAY });
    expect(turn).toMatchObject({ status: 'created', reportId, skipCode: null, scheduleId: v.id });
    expect(new Date(turn?.firstAt as string).toISOString()).toBe(T0.toISOString());
    // Un altro giro (o un altro worker) sullo stesso turno: niente.
    expect(await runScheduledReportTurn(db, noSend, { schedule: v, scheduledFor: DAY, now: at(300) })).toEqual({ status: 'already' });
    const [{ n }] = (await sql`select count(*)::int as n from agent_reports where organization_id = ${owner.org}`) as unknown as [{ n: number }];
    expect(n).toBe(1);
    const last = await lastScheduleTurns(db, owner.org);
    expect(last.get(BRIEFING)?.report).toMatchObject({ id: reportId, status: 'queued' });
  });

  it('tetto mensile dell’agente che non regge il rapporto ⇒ AGENT_BUDGET_REACHED; senza tetto proprio il turno crea', async () => {
    const owner = await freshOwner('tetto-agente');
    await budget(owner);
    const v = await schedule(owner, BRIEFING);
    const cap = (version: number, monthlyLimitEur: string | null) =>
      insertAgentBudgetVersion(db, { organizationId: owner.org, agentKey: 'ceo', userId: owner.user, version, monthlyLimitEur, reason: 'Prova', now: at(-60) });
    await cap(1, '0');
    expect(await runScheduledReportTurn(db, noSend, { schedule: v, scheduledFor: DAY, now: T0 })).toEqual({
      status: 'skipped',
      code: 'AGENT_BUDGET_REACHED',
      changed: true,
    });
    await cap(2, null);
    expect((await runScheduledReportTurn(db, noSend, { schedule: v, scheduledFor: DAY, now: at(60) })).status).toBe('created');
    await closeActive();
  });

  it('rapporto dello stesso compito in corso ⇒ REPORT_PENDING; pianificazione cambiata ⇒ nulla nasce', async () => {
    const owner = await freshOwner('due');
    await budget(owner);
    const v = await schedule(owner, SYSTEM);
    await requestAgentReport(db, noSend, { organizationId: owner.org, userId: owner.user, taskKey: SYSTEM, now: T0 });
    expect(await runScheduledReportTurn(db, noSend, { schedule: v, scheduledFor: DAY, now: at(30) })).toEqual({
      status: 'skipped',
      code: 'REPORT_PENDING',
      changed: true,
    });
    await closeActive();
    const v2 = await schedule(owner, SYSTEM, { enabled: false, weekdays: [] });
    expect(await runScheduledReportTurn(db, noSend, { schedule: v, scheduledFor: DAY, now: at(60) })).toEqual({ status: 'changed' });
    await expect(
      requestAgentReport(db, noSend, { organizationId: owner.org, taskKey: SYSTEM, now: at(60), origin: 'scheduled', scheduledFor: DAY, scheduleId: v2.id }),
    ).rejects.toMatchObject({ code: 'AGENT_REPORT_SCHEDULE_CHANGED' });
    expect((await enabledReportSchedules(db)).some((row) => row.organizationId === owner.org)).toBe(false);
    expect(reportScheduleOf(v2)).toEqual({ enabled: false, minute: 450, weekdays: [] });
  });

  it('due giri concorrenti sullo stesso turno ⇒ un solo rapporto', async () => {
    const owner = await freshOwner('tre');
    await budget(owner);
    const v: AgentReportScheduleRow = await schedule(owner, BRIEFING);
    const results = await Promise.all(
      Array.from({ length: 4 }, (_, i) => runScheduledReportTurn(db, noSend, { schedule: v, scheduledFor: DAY, now: at(i) })),
    );
    expect(results.filter((r) => r.status === 'created')).toHaveLength(1);
    // Le altre vedono il rapporto del giorno (già esistente) o quello in corso.
    for (const result of results.filter((r) => r.status !== 'created')) {
      expect(['already', 'skipped']).toContain(result.status);
    }
    const [{ n }] = (await sql`select count(*)::int as n from agent_reports where organization_id = ${owner.org} and origin = 'scheduled'`) as unknown as [
      { n: number },
    ];
    expect(n).toBe(1);
    expect(await loadScheduleTurn(db, { organizationId: owner.org, taskKey: BRIEFING, scheduledFor: DAY })).toMatchObject({ status: 'created' });
  });

  it('errore di dominio tradotto: rapporto pianificato già esistente ⇒ AGENT_REPORT_ALREADY_SCHEDULED con l’identificativo', async () => {
    const owner = await freshOwner('quattro');
    const v = await schedule(owner, BRIEFING);
    const first = await requestAgentReport(db, noSend, { organizationId: owner.org, taskKey: BRIEFING, now: T0, origin: 'scheduled', scheduledFor: DAY, scheduleId: v.id });
    await closeActive();
    const error = await requestAgentReport(db, noSend, {
      organizationId: owner.org,
      taskKey: BRIEFING,
      now: at(60),
      origin: 'scheduled',
      scheduledFor: DAY,
      scheduleId: v.id,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AgentReportError);
    expect(error).toMatchObject({ code: 'AGENT_REPORT_ALREADY_SCHEDULED', reportId: first.id });
  });
});
