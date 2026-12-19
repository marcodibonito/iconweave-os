import { addDays, romeDate, romeInstant } from '@iconweave/core';
import { createDatabase, type Database, declareNotificationChannel, eq, schema, seedOwner } from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { completedRun, failedRun, grantNotifier, notifierFor, setSettings } from '../testing/notification-bench.js';

// Collegamenti da rinnovare (puntata 97) nel giro delle notifiche, su PostgreSQL reale: Governor e Tool Gateway veri,
// Telegram finto. Un avviso per serie di rifiuti, non uno per tentativo; uno al ritorno, solo se il primo era partito.

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
const bench = { get db() { return db; }, clock: { now: () => new Date() } };
const REFUSED = 'Iconweave OS\nUn servizio collegato ha rifiutato le credenziali: resta fermo finché non le rinnovi. https://os.example.it/impostazioni#collegamenti';
const RESTORED = 'Iconweave OS\nUn servizio collegato ha ripreso a funzionare. https://os.example.it/impostazioni#collegamenti';
const NETWORK = 'Iconweave OS\nLa sincronizzazione del calendario non è riuscita. https://os.example.it/calendario/sincronizzazioni';

beforeAll(async () => {
  testDb = await createTestDatabase();
  connection = createDatabase(testDb.url, { max: 8 });
  db = connection.db;
});
afterAll(async () => {
  await connection?.close();
  await testDb?.drop();
});

let sequence = 0;
async function company(settings: Parameters<typeof setSettings>[3] = {}, options: { declare?: boolean } = {}) {
  const n = ++sequence;
  const { organizationId: org, userId: user } = await seedOwner(db, { organizationName: `Collegamenti ${n}`, email: `c${n}@example.test`, fullName: `C${n}` });
  await grantNotifier(bench, org, user);
  await setSettings(db, org, user, settings);
  if (options.declare !== false) await declare(org, new Date(Date.now() - 60_000));
  return { org, user };
}
const declare = (organizationId: string, now: Date) => declareNotificationChannel(db, { organizationId, configured: true, linkConfigured: true, now });
const notices = async (org: string) =>
  (await db.select().from(schema.notifications).where(eq(schema.notifications.organizationId, org)).orderBy(schema.notifications.createdAt)).map((row) => `${row.kind}:${row.status}`);
/** Gli istanti delle esecuzioni sono al microsecondo, la regola al millesimo: tra un esito e l'altro passa qualche millesimo. */
const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
const texts = (setup: ReturnType<typeof notifierFor>) => setup.service.messages.map((message) => message.text);

describe('collegamenti da rinnovare', () => {
  it('dieci rifiuti ⇒ un avviso solo, mai «sincronizzazione non riuscita»; il ritorno ⇒ un avviso', async () => {
    const { org } = await company();
    const setup = notifierFor(bench);
    for (let i = 0; i < 10; i++) {
      await failedRun(db, org, 'calendar', 'UNAUTHORIZED');
      await pause();
      await setup.notifier.tickOrganization(org, new Date());
    }
    expect(texts(setup)).toEqual([REFUSED]);
    expect(await notices(org)).toEqual(['connection_refused:sent']);
    await completedRun(db, org, 'calendar');
    for (let i = 0; i < 3; i++) await setup.notifier.tickOrganization(org, new Date());
    expect(texts(setup)).toEqual([REFUSED, RESTORED]);
    expect(await notices(org)).toEqual(['connection_refused:sent', 'connection_restored:sent']);
    // seconda rottura ⇒ una serie nuova, un avviso nuovo
    await pause();
    await failedRun(db, org, 'calendar', 'FORBIDDEN');
    await setup.notifier.tickOrganization(org, new Date());
    expect(texts(setup)).toEqual([REFUSED, RESTORED, REFUSED]);
  });

  it('un errore di rete avvisa come sempre, anche in mezzo a una serie di rifiuti', async () => {
    const { org } = await company();
    const setup = notifierFor(bench);
    await failedRun(db, org, 'calendar', 'NETWORK');
    await setup.notifier.tickOrganization(org, new Date());
    expect(texts(setup)).toEqual([NETWORK]);
    await failedRun(db, org, 'calendar', 'UNAUTHORIZED');
    await setup.notifier.tickOrganization(org, new Date());
    await failedRun(db, org, 'calendar', 'NETWORK');
    await setup.notifier.tickOrganization(org, new Date());
    expect(texts(setup)).toEqual([NETWORK, REFUSED, NETWORK]);
  });

  it('più collegamenti nello stesso giro ⇒ una riga con il numero, mai quali', async () => {
    const { org } = await company();
    const setup = notifierFor(bench);
    for (const kind of ['calendar', 'mail', 'import'] as const) await failedRun(db, org, kind, 'UNAUTHORIZED');
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 3, messagesCreated: 1 });
    expect(texts(setup)[0]).toContain('3 servizi collegati hanno rifiutato le credenziali');
  });

  it('una serie cominciata prima dell’attivazione del canale avvisa: è uno stato di adesso', async () => {
    const { org } = await company({}, { declare: false });
    await failedRun(db, org, 'mail', 'UNAUTHORIZED');
    await failedRun(db, org, 'import', 'NETWORK');
    await new Promise((resolve) => setTimeout(resolve, 20));
    await declare(org, new Date());
    const setup = notifierFor(bench);
    await setup.notifier.tickOrganization(org, new Date());
    expect(texts(setup)).toEqual([REFUSED]);
  });

  it('tornato nel silenzio notturno prima dell’invio ⇒ nessuno dei due avvisi', async () => {
    const { org } = await company({ quietStart: 21 * 60, quietEnd: 7 * 60, digestAt: 7 * 60 + 30 });
    const setup = notifierFor(bench);
    const night = addDays(romeDate(new Date()), 3);
    await failedRun(db, org, 'calendar', 'UNAUTHORIZED');
    expect(await setup.notifier.tickOrganization(org, romeInstant(night, 22 * 60))).toMatchObject({ created: 1, messagesCreated: 0 });
    await pause();
    await completedRun(db, org, 'calendar');
    expect(await setup.notifier.tickOrganization(org, romeInstant(night, 23 * 60))).toMatchObject({ created: 0, obsolete: 1 });
    await setup.notifier.tickOrganization(org, romeInstant(addDays(night, 1), 7 * 60));
    expect(texts(setup)).toEqual([]);
    expect(await notices(org)).toEqual(['connection_refused:obsolete']);
  });

  it('un ritorno vecchio di oltre 24 ore non avvisa più', async () => {
    const { org } = await company();
    const setup = notifierFor(bench);
    await failedRun(db, org, 'calendar', 'UNAUTHORIZED');
    await setup.notifier.tickOrganization(org, new Date());
    await pause();
    await completedRun(db, org, 'calendar');
    await setup.notifier.tickOrganization(org, new Date(Date.now() + 25 * 3_600_000));
    expect(texts(setup)).toEqual([REFUSED]);
  });

  it('gruppo spento ⇒ «saltato», e nemmeno il ritorno avvisa; riacceso non avvisa del passato', async () => {
    const { org, user } = await company({ failures: false });
    const setup = notifierFor(bench);
    await failedRun(db, org, 'calendar', 'UNAUTHORIZED');
    await setup.notifier.tickOrganization(org, new Date());
    await setSettings(db, org, user, {});
    await setup.notifier.tickOrganization(org, new Date());
    await pause();
    await completedRun(db, org, 'calendar');
    await setup.notifier.tickOrganization(org, new Date());
    expect(texts(setup)).toEqual([]);
    expect(await notices(org)).toEqual(['connection_refused:skipped']);
  });

  it('riepilogo del mattino: il numero solo se c’è qualcosa da rinnovare', async () => {
    const day = addDays(romeDate(new Date()), 3);
    const { org } = await company({ digest: true, digestAt: 450 });
    const setup = notifierFor(bench);
    await failedRun(db, org, 'calendar', 'UNAUTHORIZED');
    await failedRun(db, org, 'mail', 'UNAUTHORIZED');
    await setup.notifier.tickOrganization(org, new Date());
    await setup.notifier.tickOrganization(org, romeInstant(day, 450));
    expect(texts(setup).at(-1)?.split('\n').at(-1)).toBe('2 collegamenti da rinnovare. https://os.example.it/impostazioni#collegamenti');
    const quiet = await company({ digest: true, digestAt: 450 });
    const other = notifierFor(bench);
    await other.notifier.tickOrganization(quiet.org, romeInstant(day, 450));
    expect(texts(other)).toHaveLength(1);
    expect(texts(other)[0]).not.toContain('collegament');
  });

  it('lettura non riuscita ⇒ gli altri avvisi e il riepilogo partono, quelli in attesa non si perdono', async () => {
    const day = addDays(romeDate(new Date()), 3);
    const { org } = await company({ digest: true, digestAt: 450, quietStart: 21 * 60, quietEnd: 7 * 60 });
    const good = notifierFor(bench);
    await failedRun(db, org, 'calendar', 'UNAUTHORIZED');
    await good.notifier.tickOrganization(org, romeInstant(day, 6 * 60));
    // un errore SQL vero dentro la lettura: il savepoint tiene in piedi la transazione del giro
    const broken = notifierFor(bench, { service: good.service, readConnections: async (tx) => { await tx.execute('select 1 / 0'); throw new Error('mai'); } });
    await broken.notifier.tickOrganization(org, romeInstant(day, 450));
    const sent = texts(broken)[0] ?? '';
    expect(sent).toContain('Un servizio collegato ha rifiutato le credenziali');
    expect(sent).toContain('Oggi: nessuna scadenza');
    expect(sent).not.toContain('da rinnovare');
    expect(broken.logs.join()).toMatch(/stato dei collegamenti non letto \(SQLSTATE 22012\)/);
    const digest = (await db.select().from(schema.notifications).where(eq(schema.notifications.organizationId, org))).find((row) => row.key === `digest:${day}`);
    expect(digest).toBeDefined();
    expect(digest?.digestConnections).toBeNull();
  });
});

describe('letture pianificate che riprovano da sole (puntata 101)', () => {
  it('tre errori di rete nello stesso turno ⇒ un avviso solo, al terzo; una a mano avvisa subito', async () => {
    const { org } = await company();
    const setup = notifierFor(bench);
    for (let attempt = 1; attempt <= 3; attempt++) {
      await failedRun(db, org, 'calendar', 'NETWORK', 'schedule');
      await pause();
      await setup.notifier.tickOrganization(org, new Date());
      expect(await notices(org)).toEqual(attempt < 3 ? [] : ['calendar_failed:sent']);
    }
    expect(texts(setup)).toEqual([NETWORK]);
    await failedRun(db, org, 'import', 'NETWORK', 'manual');
    await setup.notifier.tickOrganization(org, new Date());
    expect((await notices(org)).sort()).toEqual(['calendar_failed:sent', 'import_failed:sent']);
  });
});
