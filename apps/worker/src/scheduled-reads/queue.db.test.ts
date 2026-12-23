import type { MailPurpose, ScheduledReadService } from '@iconweave/contracts';
import { enqueueCalendarSyncRun, enqueueDueRead, readFailedReads, readLastSucceededReads, registerWorkerInstance, sql } from '@iconweave/database';
import { FakeFattureInCloud, FakeGmail, FakeGoogleCalendar } from '@iconweave/integrations/testing';
import { PgBoss } from 'pg-boss';
import { beforeEach, describe, expect, it } from 'vitest';
import { CALENDAR_CREDENTIALS, calendarSyncFor, grantCalendar, queueCalendarRun } from '../testing/calendar-bench.js';
import { FAKE_COMPANY, FAKE_TOKEN, type FicBench, grantFicReads, importerFor, queueRun, startFicBench } from '../testing/fic-bench.js';
import { grantMailReads, MAIL_CREDENTIALS, mailImporterFor, queueMailRun } from '../testing/mail-bench.js';
import { FakePresence } from '../testing/fake-presence.js';
import type { PresenceGate } from '../system-presence.js';
import { type ReadSchedules, RETIRED_SCHEDULE_QUEUES, retireOldSchedules, ScheduledReads } from './queue.js';

// Letture pianificate (puntata 101) su PostgreSQL reale: importatori, Governor e Tool Gateway veri, servizi finti, orologio
// iniettato. La coda è un elenco in memoria: `work()` esegue ciò che il giro ha accodato, come farebbe il worker.

const SCHEDULES: ReadSchedules = { fatture_in_cloud: '0 6 * * *', mail: '30 6 * * *', calendar: '15 7 * * *' };

let bench: FicBench;
let org: string;
let user: string;
let jobs: Array<{ service: ScheduledReadService; organizationId: string; runId: string }>;
let warnings: string[];
/** Servizi senza rete in questo momento. */
let down: Set<ScheduledReadService>;
let setup: { fic: ReturnType<typeof importerFor>; mail: ReturnType<typeof mailImporterFor>; calendar: ReturnType<typeof calendarSyncFor> };

const offline = <T extends { fetch: (input: string, init: RequestInit) => Promise<Response> }>(service: T, name: ScheduledReadService): T => {
  const online = service.fetch;
  service.fetch = (input, init) => (down.has(name) ? Promise.reject(new TypeError('fetch failed')) : online.call(service, input, init));
  return service;
};

beforeEach(async () => {
  bench = await startFicBench();
  org = bench.orgA;
  user = bench.userA;
  jobs = [];
  warnings = [];
  down = new Set();
  // venerdì 13 novembre, 09:00 a Roma
  setup = {
    fic: importerFor(bench, { service: offline(new FakeFattureInCloud({ token: FAKE_TOKEN, companyId: FAKE_COMPANY }), 'fatture_in_cloud') }),
    mail: mailImporterFor(bench, { service: offline(new FakeGmail(MAIL_CREDENTIALS), 'mail') }),
    calendar: calendarSyncFor(bench, { service: offline(new FakeGoogleCalendar(CALENDAR_CREDENTIALS), 'calendar') }),
  };
  return async () => bench.close();
});

const reads = (schedules: Partial<ReadSchedules> = {}, presence?: PresenceGate) => {
  const send = (service: ScheduledReadService) => async (_tx: unknown, job: { organizationId: string; runId: string }) => void jobs.push({ service, ...job });
  return new ScheduledReads({
    db: bench.db,
    schedules: { ...SCHEDULES, ...schedules },
    send: { fatture_in_cloud: send('fatture_in_cloud'), mail: send('mail'), calendar: send('calendar') },
    logger: { log: () => undefined, warn: (message) => void warnings.push(message) },
    ...(presence ? { presence } : {}),
  });
};
const only = (service: ScheduledReadService): ReadSchedules => ({ fatture_in_cloud: null, mail: null, calendar: null, [service]: SCHEDULES[service] });

/** Esiti del giro, in parole brevi: `mail.leads:enqueued`. */
const tick = async (scheduler = reads(), organizationId = org) =>
  (await scheduler.tick(bench.clock.now()))
    .filter((row) => row.organizationId === organizationId)
    .map((row) => `${row.read.service}${row.read.service === 'mail' ? `.${row.read.purpose}` : ''}:${row.outcome}`);

async function work(): Promise<string[]> {
  const done: string[] = [];
  for (const { service, ...job } of jobs.splice(0)) {
    const row = service === 'fatture_in_cloud' ? await setup.fic.importer.run(job) : service === 'mail' ? await setup.mail.importer.run(job) : await setup.calendar.sync.run(job);
    done.push(`${service}:${row?.status}${row?.outcomeCode ? `:${row.outcomeCode}` : ''}`);
  }
  return done;
}

/** La prima lettura la chiede sempre il proprietario: da lì in poi il servizio è pianificato. */
async function readByHand(service: ScheduledReadService, purpose: MailPurpose = 'leads', as = { org, user }) {
  if (service === 'fatture_in_cloud') return setup.fic.importer.run({ organizationId: as.org, runId: await queueRun(bench, as.org, as.user) });
  if (service === 'mail') return setup.mail.importer.run({ organizationId: as.org, runId: await queueMailRun(bench, as.org, purpose, as.user) });
  return setup.calendar.sync.run({ organizationId: as.org, runId: await queueCalendarRun(bench, as.org, as.user) });
}
const minutes = (value: number) => bench.clock.advance(value * 60_000);
const scheduledRuns = async (table: string, organizationId = org) =>
  Number((await bench.db.execute<{ n: number }>(sql`select count(*)::int as n from ${sql.identifier(table)} where organization_id = ${organizationId} and trigger = 'schedule'`))[0]?.n);

describe('turno recuperato', () => {
  beforeEach(async () => {
    await grantFicReads(bench, org, user);
    expect((await readByHand('fatture_in_cloud'))?.status).toBe('completed');
  });
  const fic = () => reads(only('fatture_in_cloud'));

  it('letto dopo l’ora ⇒ nulla; il mattino dopo, al risveglio, parte una volta sola', async () => {
    expect(await tick(fic())).toEqual(['fatture_in_cloud:done']);
    // sabato: alle 05:59 il turno è ancora quello di venerdì; alle 09:40 il computer si sveglia
    bench.clock.set('2026-11-14T04:59:00.000Z');
    expect(await tick(fic())).toEqual(['fatture_in_cloud:done']);
    bench.clock.set('2026-11-14T08:40:00.000Z');
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    expect(await tick(fic())).toEqual(['fatture_in_cloud:active']);
    expect(await work()).toEqual(['fatture_in_cloud:completed']);
    expect(await tick(fic())).toEqual(['fatture_in_cloud:done']);
  });

  it('dopo mezzanotte il turno del giorno prima è ancora dovuto, e quello nuovo resta alla sua ora', async () => {
    bench.clock.set('2026-11-14T23:30:00.000Z'); // domenica 00:30 a Roma
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    await work();
    bench.clock.set('2026-11-15T05:00:00.000Z'); // domenica 06:00
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
  });

  it('dieci giorni persi ⇒ una lettura', async () => {
    bench.clock.set('2026-11-23T09:00:00.000Z');
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    await work();
    for (let i = 0; i < 5; i++) {
      minutes(20);
      expect(await tick(fic())).toEqual(['fatture_in_cloud:done']);
    }
    expect(await scheduledRuns('import_runs')).toBe(1);
  });

  it('una lettura a mano dopo l’ora soddisfa il turno; una non riuscita no, e non conta tra i tentativi', async () => {
    bench.clock.set('2026-11-14T08:00:00.000Z');
    down.add('fatture_in_cloud');
    expect((await readByHand('fatture_in_cloud'))?.outcomeCode).toBe('NETWORK');
    down.clear();
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    jobs = [];
    bench.clock.set('2026-11-15T08:00:00.000Z');
    expect((await readByHand('fatture_in_cloud'))?.status).toBe('completed');
    expect(await tick(fic())).toEqual(['fatture_in_cloud:done']);
  });

  it('settimanale: dovuto dal lunedì in poi', async () => {
    const weekly = () => reads({ ...only('fatture_in_cloud'), fatture_in_cloud: '0 6 * * 1' });
    bench.clock.set('2026-11-15T20:00:00.000Z');
    expect(await tick(weekly())).toEqual(['fatture_in_cloud:done']);
    bench.clock.set('2026-11-19T09:00:00.000Z'); // giovedì: il turno è di lunedì 16
    expect(await tick(weekly())).toEqual(['fatture_in_cloud:enqueued']);
  });

  it('spento ⇒ nulla; azienda che non ha mai letto ⇒ nulla', async () => {
    bench.clock.set('2026-11-14T08:00:00.000Z');
    expect(await tick(reads({ fatture_in_cloud: null, mail: null, calendar: null }))).toEqual([]);
    expect(await tick(reads({ fatture_in_cloud: null }))).toEqual([]);
    expect(await tick(reads(), bench.orgB)).toEqual([]);
  });

  it('due giri insieme, da due worker ⇒ una lettura sola', async () => {
    bench.clock.set('2026-11-14T08:00:00.000Z');
    const outcomes = (await Promise.all([tick(fic()), tick(fic()), tick(fic()), tick(fic())])).flat();
    expect(outcomes.filter((outcome) => outcome.endsWith(':enqueued'))).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.endsWith(':active'))).toHaveLength(3);
    expect(jobs).toHaveLength(1);
    expect(await scheduledRuns('import_runs')).toBe(1);
  });

  it('due aziende: ognuna il suo turno', async () => {
    await grantFicReads(bench, bench.orgB, bench.userB);
    await readByHand('fatture_in_cloud', 'leads', { org: bench.orgB, user: bench.userB });
    bench.clock.set('2026-11-14T08:00:00.000Z');
    await readByHand('fatture_in_cloud');
    const scheduler = fic();
    expect((await scheduler.tick(bench.clock.now())).map((row) => [row.organizationId === org ? 'A' : 'B', row.outcome]).sort()).toEqual([['A', 'done'], ['B', 'enqueued']]);
    expect(jobs.map((job) => job.organizationId)).toEqual([bench.orgB]);
  });
});

describe('nuovi tentativi', () => {
  const fic = () => reads(only('fatture_in_cloud'));
  beforeEach(async () => {
    await grantFicReads(bench, org, user);
    await readByHand('fatture_in_cloud');
    bench.clock.set('2026-11-14T08:00:00.000Z');
  });

  it('rete assente al risveglio ⇒ si riprova dopo 15 minuti, al più tre volte, poi il turno dopo', async () => {
    down.add('fatture_in_cloud');
    for (let i = 0; i < 3; i++) {
      expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
      expect(await work()).toEqual(['fatture_in_cloud:failed:NETWORK']);
      minutes(14);
      expect(await tick(fic())).toEqual([i < 2 ? 'fatture_in_cloud:waiting' : 'fatture_in_cloud:stopped']);
      minutes(1);
    }
    bench.clock.set('2026-11-14T22:00:00.000Z');
    expect(await tick(fic())).toEqual(['fatture_in_cloud:stopped']);
    down.clear();
    bench.clock.set('2026-11-15T05:00:00.000Z');
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    expect(await work()).toEqual(['fatture_in_cloud:completed']);
  });

  it('il secondo tentativo riesce ⇒ turno chiuso, nessun avviso', async () => {
    down.add('fatture_in_cloud');
    await tick(fic());
    await work();
    down.clear();
    minutes(15);
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    expect(await work()).toEqual(['fatture_in_cloud:completed']);
    expect(await tick(fic())).toEqual(['fatture_in_cloud:done']);
    expect(await readFailedReads(bench.db, { organizationId: org, cutoff: '2026-11-01T00:00:00Z' })).toEqual([]);
  });

  it('credenziali rifiutate ⇒ nessun nuovo tentativo fino al turno dopo', async () => {
    setup.fic.service.script({ kind: 'status', status: 401 });
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    expect(await work()).toEqual(['fatture_in_cloud:failed:UNAUTHORIZED']);
    minutes(60 * 12);
    expect(await tick(fic())).toEqual(['fatture_in_cloud:stopped']);
    bench.clock.set('2026-11-15T05:00:00.000Z');
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
  });

  it('permesso mancante ⇒ una lettura negata per turno', async () => {
    const asB = { org: bench.orgB, user: bench.userB };
    expect((await readByHand('fatture_in_cloud', 'leads', asB))?.outcomeCode).toBe('DENIED');
    await readByHand('fatture_in_cloud');
    expect(await tick(fic(), bench.orgB)).toEqual(['fatture_in_cloud:enqueued']);
    expect(await work()).toEqual(['fatture_in_cloud:failed:DENIED']);
    minutes(60);
    expect(await tick(fic(), bench.orgB)).toEqual(['fatture_in_cloud:stopped']);
  });

  it('computer addormentato a metà ⇒ la lettura abbandonata vale un tentativo, e si riprova', async () => {
    await tick(fic());
    const [job] = jobs.splice(0);
    await bench.db.execute(sql`update import_runs set status = 'running', started_at = ${bench.clock.now().toISOString()}::timestamptz,
      heartbeat_at = ${bench.clock.now().toISOString()}::timestamptz, window_from = '2025-01-01' where id = ${job?.runId}`);
    minutes(3);
    expect(await tick(fic())).toEqual(['fatture_in_cloud:active']);
    minutes(5);
    expect(await tick(fic())).toEqual(['fatture_in_cloud:waiting']);
    minutes(7);
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    // la presa in carico della nuova chiude quella abbandonata
    expect(await work()).toEqual(['fatture_in_cloud:completed']);
    const [old] = await bench.db.execute<{ outcome_code: string }>(sql`select outcome_code from import_runs where id = ${job?.runId}`);
    expect(old?.outcome_code).toBe('INTERNAL');
  });
});

describe('posta: lead e F24 hanno turni separati', () => {
  it('uno riuscito e l’altro no ⇒ si riprova solo l’altro', async () => {
    await grantMailReads(bench, org, user);
    await readByHand('mail', 'leads');
    await readByHand('mail', 'f24');
    bench.clock.set('2026-11-14T08:00:00.000Z');
    expect(await tick(reads(only('mail')))).toEqual(['mail.leads:enqueued', 'mail.f24:enqueued']);
    const [leads, f24] = jobs.splice(0);
    jobs = leads ? [leads] : [];
    expect(await work()).toEqual(['mail:completed']);
    down.add('mail');
    jobs = f24 ? [f24] : [];
    expect(await work()).toEqual(['mail:failed:NETWORK']);
    down.clear();
    minutes(15);
    expect(await tick(reads(only('mail')))).toEqual(['mail.leads:done', 'mail.f24:enqueued']);
    expect(await work()).toEqual(['mail:completed']);
    const last = await readLastSucceededReads(bench.db, org);
    expect(last.mail_f24?.getTime()).toBeGreaterThan(last.mail_leads?.getTime() as number);
    expect(last.fatture_in_cloud).toBeNull();
  });
});

describe('calendario e fatture', () => {
  beforeEach(async () => {
    await grantFicReads(bench, org, user);
    await grantCalendar(bench, org, user);
    await readByHand('fatture_in_cloud');
    expect((await readByHand('calendar'))?.status).toBe('completed');
    bench.clock.set('2026-11-14T08:00:00.000Z');
  });
  const both = () => reads({ mail: null });

  it('aspetta l’importazione che parte nello stesso giro; quella dopo l’importazione chiude il turno', async () => {
    expect(await tick(both())).toEqual(['fatture_in_cloud:enqueued', 'calendar:waiting_invoices']);
    expect(await tick(both())).toEqual(['fatture_in_cloud:active', 'calendar:waiting_invoices']);
    expect(await work()).toEqual(['fatture_in_cloud:completed']);
    // come `afterImport` del worker
    const { run } = await enqueueCalendarSyncRun(
      bench.db,
      { organizationId: org, trigger: 'import', requestedBy: null, now: bench.clock.now(), staleSeconds: 240, queuedExpirySeconds: 21_600 },
      async (_tx, job) => void jobs.push({ service: 'calendar', ...job }),
    );
    expect(await tick(both())).toEqual(['fatture_in_cloud:done', 'calendar:active']);
    expect(await work()).toEqual(['calendar:completed']);
    expect(await tick(both())).toEqual(['fatture_in_cloud:done', 'calendar:done']);
    expect(run.trigger).toBe('import');
    expect(await scheduledRuns('calendar_sync_runs')).toBe(0);
  });

  it('importazione non riuscita e in attesa del nuovo tentativo ⇒ il calendario parte lo stesso', async () => {
    down.add('fatture_in_cloud');
    await tick(both());
    expect(await work()).toEqual(['fatture_in_cloud:failed:NETWORK']);
    minutes(1);
    expect(await tick(both())).toEqual(['fatture_in_cloud:waiting', 'calendar:enqueued']);
    expect(await work()).toEqual(['calendar:completed']);
  });

  it('importazione che nessuno prende in carico ⇒ dopo sei ore non trattiene più', async () => {
    await tick(reads(only('fatture_in_cloud')));
    jobs = [];
    expect(await tick(reads(only('calendar')))).toEqual(['calendar:waiting_invoices']);
    minutes(6 * 60 + 1);
    expect(await tick(reads(only('calendar')))).toEqual(['calendar:enqueued']);
  });

  it('importazione dovuta ma spenta ⇒ non si aspetta', async () => {
    expect(await tick(reads(only('calendar')))).toEqual(['calendar:enqueued']);
  });

  it('un passo che lancia non ferma gli altri, e nel registro resta solo il codice', async () => {
    const broken = new ScheduledReads({
      db: bench.db,
      schedules: { ...SCHEDULES, mail: null },
      send: {
        fatture_in_cloud: async () => Promise.reject(new Error('testo riservato')),
        mail: async () => undefined,
        calendar: async (_tx, job) => void jobs.push({ service: 'calendar', ...job }),
      },
      logger: { log: () => undefined, warn: (message) => void warnings.push(message) },
    });
    // l'importazione non si è accodata (transazione annullata), quindi il calendario non ha nulla da aspettare
    expect(await tick(broken)).toEqual(['calendar:enqueued']);
    expect(await scheduledRuns('import_runs')).toBe(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('importazione da Fatture in Cloud non accodata');
    expect(warnings[0]).not.toContain('riservato');
  });
});

describe('avvisi delle letture non riuscite', () => {
  const alerts = async (organizationId = org) =>
    (await readFailedReads(bench.db, { organizationId, cutoff: '2026-11-01T00:00:00Z' })).map((row) => `${row.source}:${row.outcomeCode}`);
  /** Un turno pianificato non riuscito, scritto direttamente: conta solo la sequenza degli esiti. */
  async function run(at: string, code: string | null, options: { trigger?: string; purpose?: MailPurpose; organizationId?: string } = {}) {
    const trigger = options.trigger ?? 'schedule';
    const organizationId = options.organizationId ?? org;
    const [row] = await bench.db.execute<{ id: string }>(sql`insert into mail_runs (organization_id, purpose, trigger, requested_by, requested_at)
      values (${organizationId}, ${options.purpose ?? 'leads'}, ${trigger}, ${trigger === 'manual' ? user : null}, ${at}::timestamptz) returning id`);
    await bench.db.execute(sql`update mail_runs set status = 'running', started_at = ${at}::timestamptz, window_from = ${at}::timestamptz - interval '1 day',
      window_to = ${at}::timestamptz, scan_before = ${at}::timestamptz where id = ${row?.id}`);
    await bench.db.execute(
      code === null
        ? sql`update mail_runs set status = 'completed', finished_at = ${at}::timestamptz where id = ${row?.id}`
        : sql`update mail_runs set status = 'failed', outcome_code = ${code}, message = 'x', finished_at = ${at}::timestamptz where id = ${row?.id}`,
    );
  }

  it('errori di rete pianificati: un avviso per turno, al terzo tentativo', async () => {
    await run('2026-11-14T08:00:00Z', 'NETWORK');
    await run('2026-11-14T08:16:00Z', 'TIMEOUT');
    expect(await alerts()).toEqual([]);
    await run('2026-11-14T08:32:00Z', 'SERVER_ERROR');
    expect(await alerts()).toEqual(['mail:SERVER_ERROR']);
    for (const minute of ['00', '16', '32']) await run(`2026-11-15T08:${minute}:00Z`, 'NETWORK');
    expect(await alerts()).toHaveLength(2);
  });

  it('un tentativo al giorno che non riesce mai ⇒ l’avviso arriva lo stesso, il terzo giorno', async () => {
    for (const day of ['14', '15']) await run(`2026-11-${day}T08:00:00Z`, 'NETWORK');
    expect(await alerts()).toEqual([]);
    await run('2026-11-16T08:00:00Z', 'NETWORK');
    expect(await alerts()).toEqual(['mail:NETWORK']);
  });

  it('una lettura riuscita azzera il conto, anche a mano; l’altro scopo e l’altra azienda no', async () => {
    await run('2026-11-14T08:00:00Z', 'NETWORK');
    await run('2026-11-14T08:16:00Z', 'NETWORK');
    await run('2026-11-14T08:20:00Z', null, { trigger: 'manual' });
    await run('2026-11-15T08:00:00Z', 'NETWORK');
    expect(await alerts()).toEqual([]);
    await run('2026-11-15T08:01:00Z', null, { purpose: 'f24' });
    await run('2026-11-15T08:02:00Z', 'NETWORK', { organizationId: bench.orgB });
    await run('2026-11-15T08:16:00Z', 'NETWORK');
    await run('2026-11-15T08:32:00Z', 'NETWORK');
    expect(await alerts()).toEqual(['mail:NETWORK']);
    expect(await alerts(bench.orgB)).toEqual([]);
  });

  it('a mano, o con un errore che non passa da solo ⇒ avvisano subito, come prima', async () => {
    await run('2026-11-14T08:00:00Z', 'NETWORK', { trigger: 'manual' });
    await run('2026-11-14T09:00:00Z', 'RATE_LIMITED');
    expect((await alerts()).sort()).toEqual(['mail:NETWORK', 'mail:RATE_LIMITED']);
  });
});

describe('sonno del computer (puntata 107)', () => {
  // Il Mac a batteria si sveglia per 2–3 secondi ogni 17 minuti: abbastanza per cominciare una lettura, non per finirla.
  let presence: FakePresence;
  const fic = () => reads(only('fatture_in_cloud'), presence);
  const alerts = async () => (await readFailedReads(bench.db, { organizationId: org, cutoff: '2026-11-01T00:00:00Z' })).map((row) => row.outcomeCode);
  beforeEach(async () => {
    presence = new FakePresence();
    setup.fic = importerFor(bench, { service: setup.fic.service, presence });
    setup.mail = mailImporterFor(bench, { service: setup.mail.service, presence });
    setup.calendar = calendarSyncFor(bench, { service: setup.calendar.service, presence });
    await grantFicReads(bench, org, user);
    await readByHand('fatture_in_cloud');
    bench.clock.set('2026-11-14T08:00:00.000Z');
  });

  it('risveglio breve: il giro non accoda nulla e non scrive righe; da sveglio davvero sì', async () => {
    presence.awake = false;
    for (let i = 0; i < 4; i++) {
      expect(await tick(fic())).toEqual([]);
      minutes(17);
    }
    expect(await scheduledRuns('import_runs')).toBe(0);
    expect(jobs).toEqual([]);
    presence.awake = true;
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    expect(await work()).toEqual(['fatture_in_cloud:completed']);
  });

  it('sonno durante la lettura: SYSTEM_SLEPT, non conta tra i tre, nessun avviso, il turno si riprova da sveglio', async () => {
    down.add('fatture_in_cloud');
    presence.slept = true;
    for (let i = 0; i < 5; i++) {
      expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
      expect(await work()).toEqual(['fatture_in_cloud:failed:SYSTEM_SLEPT']);
      minutes(1);
    }
    expect(await alerts()).toEqual([]);
    // il computer resta sveglio: la lettura riesce e chiude il turno
    down.clear();
    presence.slept = false;
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    expect(await work()).toEqual(['fatture_in_cloud:completed']);
    expect(await tick(fic())).toEqual(['fatture_in_cloud:done']);
    const [message] = await bench.db.execute<{ message: string }>(sql`select message from import_runs where outcome_code = 'SYSTEM_SLEPT' limit 1`);
    expect(message?.message).toMatch(/sonno del computer/);
  });

  it('un errore certo durante un sonno resta quello che è e ferma il turno', async () => {
    presence.slept = true;
    setup.fic.service.script({ kind: 'status', status: 401 });
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    expect(await work()).toEqual(['fatture_in_cloud:failed:UNAUTHORIZED']);
    minutes(60);
    expect(await tick(fic())).toEqual(['fatture_in_cloud:stopped']);
    expect(await alerts()).toEqual(['UNAUTHORIZED']);
  });

  it('errori passeggeri senza sonno: tutto come prima (tre tentativi, un avviso)', async () => {
    down.add('fatture_in_cloud');
    for (let i = 0; i < 3; i++) {
      await tick(fic());
      expect(await work()).toEqual(['fatture_in_cloud:failed:NETWORK']);
      minutes(15);
    }
    expect(await tick(fic())).toEqual(['fatture_in_cloud:stopped']);
    expect(await alerts()).toEqual(['NETWORK']);
  });

  it('a mano parte sempre, anche in un risveglio breve; interrotta dal sonno non avvisa', async () => {
    presence.awake = false;
    expect((await readByHand('fatture_in_cloud'))?.status).toBe('completed');
    down.add('fatture_in_cloud');
    presence.slept = true;
    expect((await readByHand('fatture_in_cloud'))?.outcomeCode).toBe('SYSTEM_SLEPT');
    down.add('mail');
    await grantMailReads(bench, org, user);
    expect((await readByHand('mail'))?.outcomeCode).toBe('SYSTEM_SLEPT');
    await grantCalendar(bench, org, user);
    down.add('calendar');
    const now = bench.clock.now().toISOString();
    await bench.db.execute(sql`insert into deadlines (organization_id, kind, title, due_on, notice_days, created_at, updated_at)
      values (${org}, 'manual', 'Rinnovo dominio', '2026-12-01', 7, ${now}::timestamptz, ${now}::timestamptz)`);
    expect((await readByHand('calendar'))?.outcomeCode).toBe('SYSTEM_SLEPT');
    expect(await alerts()).toEqual([]);
  });

  it('nella serie degli avvisi un tentativo interrotto dal sonno non conta e non la interrompe', async () => {
    const insert = async (at: string, code: string) => {
      const [row] = await bench.db.execute<{ id: string }>(sql`insert into mail_runs (organization_id, purpose, trigger, requested_at)
        values (${org}, 'leads', 'schedule', ${at}::timestamptz) returning id`);
      await bench.db.execute(sql`update mail_runs set status = 'running', started_at = ${at}::timestamptz, window_from = ${at}::timestamptz - interval '1 day',
        window_to = ${at}::timestamptz, scan_before = ${at}::timestamptz where id = ${row?.id}`);
      await bench.db.execute(sql`update mail_runs set status = 'failed', outcome_code = ${code}, message = 'x', finished_at = ${at}::timestamptz where id = ${row?.id}`);
    };
    await insert('2026-11-14T08:00:00Z', 'NETWORK');
    await insert('2026-11-14T08:05:00Z', 'SYSTEM_SLEPT');
    await insert('2026-11-14T08:16:00Z', 'TIMEOUT');
    await insert('2026-11-14T08:20:00Z', 'SYSTEM_SLEPT');
    expect(await alerts()).toEqual([]);
    await insert('2026-11-14T08:32:00Z', 'SERVER_ERROR');
    expect(await alerts()).toEqual(['SERVER_ERROR']);
  });
});

describe('sonno lungo (puntata 109)', () => {
  // Il sonno è così lungo che l'esecuzione resta «in corso» senza segni di vita oltre la soglia (240 s) e la chiude un'altra
  // strada prima che finisca da sola. Se l'esecuzione è della PROPRIA istanza e un sonno visto cade dopo il suo ultimo
  // segno di vita ⇒ `SYSTEM_SLEPT`; altrimenti i codici di prima.
  let presence: FakePresence;
  let mine: string;
  let other: string;
  const alerts = async () => (await readFailedReads(bench.db, { organizationId: org, cutoff: '2026-11-01T00:00:00Z' })).map((row) => row.outcomeCode);
  const register = async () => (await registerWorkerInstance(bench.db, { now: bench.clock.now(), codeVersion: null, hostHash: null })).id;
  const withPresence = (schedules: ReadSchedules) =>
    new ScheduledReads({
      db: bench.db,
      schedules,
      send: {
        fatture_in_cloud: async (_tx, job) => void jobs.push({ service: 'fatture_in_cloud', ...job }),
        mail: async (_tx, job) => void jobs.push({ service: 'mail', ...job }),
        calendar: async (_tx, job) => void jobs.push({ service: 'calendar', ...job }),
      },
      logger: { log: () => undefined, warn: (message) => void warnings.push(message) },
      presence,
      closeSleptRuns: {
        fatture_in_cloud: () => setup.fic.importer.closeSleptRuns(),
        mail: () => setup.mail.importer.closeSleptRuns(),
        calendar: () => setup.calendar.sync.closeSleptRuns(),
      },
    });
  const fic = () => withPresence(only('fatture_in_cloud'));
  /** Il computer dorme `minutes` minuti adesso: la presenza lo vede, l'orologio va avanti. */
  const sleepFor = (value: number) => {
    const from = bench.clock.now();
    minutes(value);
    presence.sleeps.push({ from: new Date(from.getTime() + 5_000), to: bench.clock.now() });
  };
  /** Il lavoro accodato dal giro viene preso in carico da `instance` (come fa `claim`), poi il processo si addormenta. */
  const takeFic = async (instance: string) => {
    const [job] = jobs.splice(0);
    const now = bench.clock.now().toISOString();
    await bench.db.execute(sql`update import_runs set status = 'running', started_at = ${now}::timestamptz, heartbeat_at = ${now}::timestamptz,
      window_from = '2025-01-01', executor = 'worker-prova', worker_instance_id = ${instance} where id = ${job?.runId}`);
    return job?.runId as string;
  };
  const outcome = async (table: string, id: string) =>
    (await bench.db.execute<{ status: string; outcome_code: string | null; message: string | null }>(
      sql`select status, outcome_code, message from ${sql.identifier(table)} where id = ${id}`,
    ))[0];

  beforeEach(async () => {
    presence = new FakePresence();
    mine = await register();
    other = await register();
    setup.fic = importerFor(bench, { service: setup.fic.service, presence, workerInstanceId: mine });
    setup.mail = mailImporterFor(bench, { service: setup.mail.service, presence, workerInstanceId: mine });
    setup.calendar = calendarSyncFor(bench, { service: setup.calendar.service, presence, workerInstanceId: mine });
    await grantFicReads(bench, org, user);
    await readByHand('fatture_in_cloud');
    bench.clock.set('2026-11-14T08:00:00.000Z');
  });

  it('terzo tentativo fermo per un sonno di 20 minuti ⇒ SYSTEM_SLEPT, non conta, nessun avviso, il turno si riprova da sveglio', async () => {
    down.add('fatture_in_cloud');
    for (let i = 0; i < 2; i++) {
      expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
      expect(await work()).toEqual(['fatture_in_cloud:failed:NETWORK']);
      minutes(15);
    }
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    const stuck = await takeFic(mine);
    down.clear();
    sleepFor(20);
    // al risveglio breve il giro non tocca nulla
    presence.awake = false;
    expect(await tick(fic())).toEqual([]);
    expect((await outcome('import_runs', stuck))?.status).toBe('running');
    // sveglio da abbastanza: l'esecuzione ferma si chiude SYSTEM_SLEPT e non è il terzo tentativo
    presence.awake = true;
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    expect(await outcome('import_runs', stuck)).toMatchObject({ status: 'failed', outcome_code: 'SYSTEM_SLEPT', message: expect.stringMatching(/sonno del computer/) });
    expect(await work()).toEqual(['fatture_in_cloud:completed']);
    expect(await tick(fic())).toEqual(['fatture_in_cloud:done']);
    expect(await alerts()).toEqual([]);
  });

  it('stessa esecuzione ferma senza un sonno visto ⇒ conta come tentativo, e la chiude la presa in carico INTERNAL come prima', async () => {
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    const stuck = await takeFic(mine);
    minutes(15);
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    expect(await work()).toEqual(['fatture_in_cloud:completed']);
    expect((await outcome('import_runs', stuck))?.outcome_code).toBe('INTERNAL');
  });

  it('un sonno finito prima dell\'ultimo segno di vita non spiega nulla ⇒ INTERNAL', async () => {
    sleepFor(20);
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    const stuck = await takeFic(mine);
    minutes(15);
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    await work();
    expect((await outcome('import_runs', stuck))?.outcome_code).toBe('INTERNAL');
  });

  it('esecuzione di un\'altra istanza, anche con un sonno visto ⇒ INTERNAL come prima: dei suoi sonni non si sa nulla', async () => {
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    const stuck = await takeFic(other);
    sleepFor(20);
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    expect((await outcome('import_runs', stuck))?.status).toBe('running');
    await work();
    expect((await outcome('import_runs', stuck))?.outcome_code).toBe('INTERNAL');
  });

  it('worker riavviato davvero (istanza nuova, senza i sonni di prima) ⇒ INTERNAL alla presa in carico', async () => {
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    const stuck = await takeFic(mine);
    sleepFor(20);
    // il processo nuovo ha un'altra istanza e una presenza appena nata
    const restarted = await register();
    presence = new FakePresence();
    setup.fic = importerFor(bench, { service: setup.fic.service, presence, workerInstanceId: restarted });
    expect(await setup.fic.importer.closeAbandoned(null)).toBe(1);
    expect((await outcome('import_runs', stuck))?.outcome_code).toBe('INTERNAL');
  });

  it('a mano, la presa in carico della nuova chiude SYSTEM_SLEPT quella ferma della propria istanza', async () => {
    expect(await tick(fic())).toEqual(['fatture_in_cloud:enqueued']);
    const stuck = await takeFic(mine);
    sleepFor(20);
    expect((await readByHand('fatture_in_cloud'))?.status).toBe('completed');
    expect((await outcome('import_runs', stuck))?.outcome_code).toBe('SYSTEM_SLEPT');
    expect(await alerts()).toEqual([]);
  });

  it('posta e calendario: stessa regola, con compare-and-set sul segno di vita', async () => {
    await grantMailReads(bench, org, user);
    await grantCalendar(bench, org, user);
    const now = bench.clock.now().toISOString();
    const mailRun = await queueMailRun(bench, org, 'leads', user);
    await bench.db.execute(sql`update mail_runs set status = 'running', started_at = ${now}::timestamptz, heartbeat_at = ${now}::timestamptz,
      window_from = ${now}::timestamptz - interval '1 day', window_to = ${now}::timestamptz, scan_before = ${now}::timestamptz,
      executor = 'worker-prova', worker_instance_id = ${mine} where id = ${mailRun}`);
    const calendarRun = await queueCalendarRun(bench, org, user);
    await bench.db.execute(sql`update calendar_sync_runs set status = 'running', started_at = ${now}::timestamptz, heartbeat_at = ${now}::timestamptz,
      executor = 'worker-prova', worker_instance_id = ${mine} where id = ${calendarRun}`);
    sleepFor(20);
    // la lettura della posta batte appena prima del giro: è viva, non si tocca
    await bench.db.execute(sql`update mail_runs set heartbeat_at = ${bench.clock.now().toISOString()}::timestamptz where id = ${mailRun}`);
    expect(await setup.mail.importer.closeSleptRuns()).toBe(0);
    expect((await outcome('mail_runs', mailRun))?.status).toBe('running');
    expect(await setup.calendar.sync.closeSleptRuns()).toBe(1);
    expect(await outcome('calendar_sync_runs', calendarRun)).toMatchObject({ status: 'failed', outcome_code: 'SYSTEM_SLEPT', message: expect.stringMatching(/sonno del computer/) });
    // poi la posta si ferma davvero, dopo il sonno e senza un altro: alla presa in carico dopo, INTERNAL
    minutes(5);
    expect(await setup.mail.importer.closeSleptRuns()).toBe(0);
    expect(await setup.mail.importer.closeAbandoned(org)).toBe(1);
    expect((await outcome('mail_runs', mailRun))?.outcome_code).toBe('INTERNAL');
    expect(await alerts()).toEqual(['INTERNAL']);
  });
});

describe('pianificazioni di prima', () => {
  it('tolte con le loro code e i lavori rimasti; ripetibile', async () => {
    const boss = new PgBoss({ connectionString: bench.testDb.url, supervise: false, schedule: false, migrate: true });
    await boss.start();
    try {
      for (const name of RETIRED_SCHEDULE_QUEUES) {
        await boss.createQueue(name);
        await boss.schedule(name, '0 6 * * *', null, { tz: 'Europe/Rome' });
        await boss.send(name, {});
      }
      for (let i = 0; i < 2; i++) {
        await retireOldSchedules(boss);
        const [left] = await bench.db.execute<{ n: number }>(sql`select (select count(*) from pgboss.schedule)::int
          + (select count(*) from pgboss.queue where name like '%-daily')::int + (select count(*) from pgboss.job where name like '%-daily')::int as n`);
        expect(left?.n).toBe(0);
      }
    } finally {
      await boss.stop({ graceful: false });
    }
  });
});

it('turno e lettura vanno insieme: se il lavoro non si accoda, la riga non resta', async () => {
  await grantFicReads(bench, org, user);
  const input = { read: { service: 'fatture_in_cloud' } as const, organizationId: org, turnStartsAt: new Date('2026-11-13T05:00:00Z'), now: bench.clock.now() };
  await expect(enqueueDueRead(bench.db, input, async () => Promise.reject(new Error('coda spenta')))).rejects.toThrow('coda spenta');
  expect(await scheduledRuns('import_runs')).toBe(0);
});
