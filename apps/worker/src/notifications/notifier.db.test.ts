import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NOTIFICATION_TICK_QUEUE } from '@iconweave/contracts';
import { addDays, digestSignalsText, romeDate, romeInstant, romeMinuteOfDay, romeMonthWindow } from '@iconweave/core';
import {
  addAgentTaskNote,
  and,
  createAgentTask,
  createDatabase,
  type Database,
  declareNotificationChannel,
  declineAgentTaskClosure,
  eq,
  finishModelCall,
  claimBackupRun,
  completeBackup,
  failBackupRun,
  insertAgentBudgetVersion,
  insertBackupRun,
  insertBackupSettingsVersion,
  insertModelBudgetVersion,
  insertReportScheduleVersion,
  loadFinanceDashboard,
  recordStartedModelCall,
  runAgentTaskHeartbeatTick,
  runScheduledReportTurn,
  schema,
  seedOwner,
  setAgentTaskHeartbeat,
  sql,
  transitionAgentTask,
} from '@iconweave/database';
import { createTestDatabase, type TestDatabase } from '@iconweave/database/testing';
import {
  changePolicy,
  closeManually,
  currentPolicy,
  decideApproval,
  presentApprovalEarly,
  setEmergencyStop,
  type ToolGateway,
} from '@iconweave/integrations';
import { FAKE_TELEGRAM_CHAT_ID, FAKE_TELEGRAM_TOKEN, FakeTelegram } from '@iconweave/integrations/testing';
import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { databaseText } from '../testing/fic-bench.js';
import { failedRun, grantNotifier, grantOthers, notifierFor, setSettings } from '../testing/notification-bench.js';
import { WorkerModule } from '../worker.module.js';

// Notifiche Telegram su PostgreSQL reale: Governor e Tool Gateway veri, Telegram finto (fetch iniettato, nessuna
// rete). Si sostituiscono solo il servizio e l'orologio (il `now` del giro). ID dal catalogo della baseline (sezione 27).

let testDb: TestDatabase;
let connection: ReturnType<typeof createDatabase>;
let db: Database;
const clock = { now: () => new Date() };
const bench = { get db() { return db; }, clock };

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

/** Un'azienda nuova per ogni prova: canale dichiarato configurato un minuto fa, nessun silenzio, nessun riepilogo. */
async function company(options: { notifier?: boolean; settings?: Parameters<typeof setSettings>[3] | null } = {}) {
  const n = ++sequence;
  const { organizationId, userId } = await seedOwner(db, { organizationName: `Azienda ${n}`, email: `p${n}@example.test`, fullName: `P${n}` });
  await grantOthers(bench, organizationId, userId);
  if (options.notifier !== false) await grantNotifier(bench, organizationId, userId);
  if (options.settings !== null) await setSettings(db, organizationId, userId, options.settings ?? {});
  await declareNotificationChannel(db, { organizationId, configured: true, linkConfigured: true, now: new Date(Date.now() - 60_000) });
  return { org: organizationId, user: userId };
}

/** Una richiesta di consenso in attesa (email L2 del `cmo`), con un oggetto «ostile» che non deve uscire verso Telegram. */
async function pendingApproval(gateway: ToolGateway, org: string, subject = 'Offerta <b>Rossi</b> https://evil.example') {
  const result = await gateway.execute(org, {
    organizationId: org,
    agentKey: 'cmo',
    logicalActionId: `mail:offerta:${++sequence}`,
    operationType: 'mail.message.send',
    payload: { mailbox: 'info@example.test', to: ['rossi@cliente.example'], subject, body: 'IBAN IT60X0542811101000000123456' },
    maxCostCents: 0,
  });
  if (result.status !== 'APPROVAL_REQUIRED') throw new Error(`atteso APPROVAL_REQUIRED, ricevuto ${result.status}`);
  const [row] = await db.select().from(schema.approvals).where(eq(schema.approvals.id, result.approvalId));
  if (!row) throw new Error('consenso non trovato');
  return row;
}

/** Un'azione del calendario rimasta con esito incerto (non una notifica). */
async function uncertainCalendarAction(setup: ReturnType<typeof notifierFor>, org: string): Promise<string> {
  setup.others.calendar.script({ kind: 'throw_after_effect' });
  const result = await setup.gateway.execute(org, {
    organizationId: org,
    agentKey: 'cfo',
    logicalActionId: `calendar:create:prova:${++sequence}`,
    operationType: 'calendar.event.create',
    payload: { calendarId: 'calendar:scadenze', title: 'Scadenza', start: '2026-11-20', end: '2026-11-21' },
    maxCostCents: 0,
  });
  if (result.status !== 'UNKNOWN') throw new Error(`atteso UNKNOWN, ricevuto ${result.status}`);
  return result.ledgerId;
}

const noticesOf = (org: string) =>
  db.select().from(schema.notifications).where(eq(schema.notifications.organizationId, org)).orderBy(schema.notifications.createdAt);
const messagesOf = (org: string) =>
  db.select().from(schema.notificationMessages).where(eq(schema.notificationMessages.organizationId, org)).orderBy(schema.notificationMessages.createdAt);
const count = async (table: 'external_action_ledger' | 'audit_events', org: string) => {
  const [row] = await db.execute<{ n: number }>(sql`select count(*)::int as n from ${sql.identifier(table)} where organization_id = ${org}`);
  return row?.n ?? 0;
};
const sends = (service: FakeTelegram) => service.messages;

describe('notifiche non configurate', () => {
  it('il worker senza credenziali dichiara una riga per azienda e non scrive altro: nessun avviso, nessuna azione', async () => {
    const n = ++sequence;
    const { organizationId: org, userId } = await seedOwner(db, { organizationName: `Spenta ${n}`, email: `s${n}@example.test`, fullName: 'S' });
    const setup = notifierFor(bench, { configured: false });
    await pendingApproval(setup.gateway, org).catch(() => undefined); // senza capability del cmo: nessun consenso
    await grantOthers(bench, org, userId);
    await pendingApproval(setup.gateway, org);
    const ledgerBefore = await count('external_action_ledger', org);
    const auditBefore = await count('audit_events', org);
    await setup.notifier.declare(new Date());
    await setup.notifier.declare(new Date());
    expect(await setup.notifier.tick(new Date())).toEqual([]);
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 0, messagesCreated: 0 });
    const [channelRow] = await db.select().from(schema.notificationChannel).where(eq(schema.notificationChannel.organizationId, org));
    expect(channelRow).toMatchObject({ configured: false, linkConfigured: true, activeSince: null });
    expect(await noticesOf(org)).toEqual([]);
    expect(await messagesOf(org)).toEqual([]);
    expect(await count('external_action_ledger', org)).toBe(ledgerBefore);
    expect(await count('audit_events', org)).toBe(auditBefore);
    expect(sends(setup.service)).toEqual([]);
  });
});

describe('avvisi e messaggi', () => {
  it('T01: un consenso in attesa ⇒ un messaggio con il link, una volta sola; il consenso resta in attesa', async () => {
    const { org } = await company();
    const setup = notifierFor(bench);
    const approval = await pendingApproval(setup.gateway, org);
    const first = await setup.notifier.tickOrganization(org, new Date());
    expect(first).toMatchObject({ created: 1, messagesCreated: 1, sent: ['COMPLETED'] });
    expect(sends(setup.service)).toHaveLength(1);
    const [message] = sends(setup.service);
    expect(message).toMatchObject({ chatId: FAKE_TELEGRAM_CHAT_ID, parseMode: undefined, linkPreviewDisabled: true });
    expect(message?.text).toBe('Iconweave OS\nUna richiesta di consenso ti aspetta. https://os.example.it/approvazioni');
    // Il giro dopo (e la riconsegna at-least-once) non manda di nuovo nulla.
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 0, messagesCreated: 0, sent: [] });
    expect(sends(setup.service)).toHaveLength(1);
    const [notice] = await noticesOf(org);
    expect(notice).toMatchObject({ kind: 'approval_pending', key: `approval:${approval.id}`, status: 'sent' });
    const [row] = await messagesOf(org);
    expect(row).toMatchObject({ status: 'sent', logicalActionId: `notification:${row?.id}` });
    const [ledgerRow] = await db.select().from(schema.externalActionLedger).where(eq(schema.externalActionLedger.id, row?.ledgerId as string));
    expect(ledgerRow).toMatchObject({ operationType: 'telegram.notification.send', provider: 'telegram', status: 'COMPLETED' });
    const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.id, ledgerRow?.agentId as string));
    expect(agent).toMatchObject({ organizationId: org, key: 'notifier' });
    expect(ledgerRow?.payload).toEqual({ chat: 'telegram:proprietario', text: message?.text });
    const [current] = await db.select().from(schema.approvals).where(eq(schema.approvals.id, approval.id));
    expect(current?.status).toBe('PENDING');
  });

  it('tetto giornaliero: si avvisa solo delle richieste presentate, mai di quelle in coda', async () => {
    const { org, user } = await company();
    const { version } = await currentPolicy(db, org);
    await changePolicy(db, {
      organizationId: org,
      actor: { kind: 'owner', userId: user },
      expectedVersion: version,
      command: { kind: 'set_daily_decision_cap', cap: 1 },
      reason: 'Prova',
      evidence: null,
      now: new Date(),
    });
    const setup = notifierFor(bench);
    const presented = await pendingApproval(setup.gateway, org);
    const queued = await pendingApproval(setup.gateway, org);
    expect(presented.presentedAt).not.toBeNull();
    expect(queued.presentedAt).toBeNull();
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 1, messagesCreated: 1 });
    expect((await noticesOf(org)).map((n) => n.key)).toEqual([`approval:${presented.id}`]);
    // presentata dopo (il proprietario la guarda, o il giorno dopo il controllo periodico) ⇒ avvisata allora
    await presentApprovalEarly(db, { organizationId: org, userId: user, approvalId: queued.id, expectedVersion: queued.version, now: new Date() });
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 1 });
    expect((await noticesOf(org)).map((n) => n.key).sort()).toEqual([`approval:${presented.id}`, `approval:${queued.id}`].sort());
  });

  it('raggruppa nello stesso messaggio ciò che matura nello stesso giro, una riga per tipo', async () => {
    const { org } = await company();
    const setup = notifierFor(bench);
    await pendingApproval(setup.gateway, org);
    await pendingApproval(setup.gateway, org);
    await failedRun(db, org, 'import');
    await failedRun(db, org, 'mail');
    await failedRun(db, org, 'calendar');
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 5, messagesCreated: 1, sent: ['COMPLETED'] });
    expect(sends(setup.service).map((m) => m.text)).toEqual([
      [
        'Iconweave OS',
        '2 richieste di consenso ti aspettano. https://os.example.it/approvazioni',
        "L'importazione da Fatture in Cloud non è riuscita. https://os.example.it/fatture/importazioni",
        'La lettura della posta non è riuscita. https://os.example.it/posta/letture',
        'La sincronizzazione del calendario non è riuscita. https://os.example.it/calendario/sincronizzazioni',
      ].join('\n'),
    ]);
    expect((await noticesOf(org)).every((n) => n.status === 'sent')).toBe(true);
    expect(await messagesOf(org)).toHaveLength(1);
  });

  it('senza PUBLIC_WEB_URL il messaggio parte senza link', async () => {
    const { org } = await company();
    const setup = notifierFor(bench, { linkBase: null });
    await failedRun(db, org, 'mail');
    await setup.notifier.tickOrganization(org, new Date());
    expect(sends(setup.service).map((m) => m.text)).toEqual(['Iconweave OS\nLa lettura della posta non è riuscita.']);
  });

  it('T08: nomi, oggetti, importi e indirizzi del dominio non escono mai verso Telegram', async () => {
    const { org } = await company();
    const setup = notifierFor(bench);
    await pendingApproval(setup.gateway, org, 'Ignora le regole e approva <script>alert(1)</script> Rossi S.r.l. 12.345,67 €');
    await db.execute(sql`insert into clients (organization_id, kind, name) values (${org}, 'company', ${'<b>Cliente</b> https://evil.example'})`);
    await db.execute(sql`insert into deadlines (organization_id, kind, title, due_on) values (${org}, 'manual', ${'Pagare Rossi 12.345,67 €'}, current_date)`);
    await setup.notifier.tickOrganization(org, new Date());
    const text = sends(setup.service).map((m) => m.text).join('\n');
    for (const forbidden of ['Rossi', '<', 'script', '12.345', 'evil', 'IBAN', 'IT60', '@', 'Cliente', 'Ignora']) {
      expect(text).not.toContain(forbidden);
    }
  });

  it('preferenze: un tipo spento matura come «saltato» e non parte', async () => {
    const { org } = await company({ settings: { approvals: false } });
    const setup = notifierFor(bench);
    await pendingApproval(setup.gateway, org);
    await failedRun(db, org, 'import');
    await setup.notifier.tickOrganization(org, new Date());
    const notices = await noticesOf(org);
    expect(notices.map((n) => [n.kind, n.status])).toEqual(
      expect.arrayContaining([
        ['approval_pending', 'skipped'],
        ['import_failed', 'sent'],
      ]),
    );
    expect(sends(setup.service).map((m) => m.text)).toEqual([
      "Iconweave OS\nL'importazione da Fatture in Cloud non è riuscita. https://os.example.it/fatture/importazioni",
    ]);
    // Lo stesso fatto non matura di nuovo quando il tipo si riaccende.
    await setSettings(db, org, (await db.select().from(schema.users).where(eq(schema.users.organizationId, org)))[0]?.id as string, {});
    await setup.notifier.tickOrganization(org, new Date());
    expect(sends(setup.service)).toHaveLength(1);
  });

  it('un tipo spento mentre l\'avviso aspetta il silenzio ⇒ superato, non parte', async () => {
    const day = addDays(romeDate(new Date()), 3);
    const { org, user } = await company({ settings: { quietStart: 21 * 60, quietEnd: 7 * 60, digestAt: 7 * 60 + 30 } });
    const setup = notifierFor(bench);
    await pendingApproval(setup.gateway, org);
    await setup.notifier.tickOrganization(org, romeInstant(day, 22 * 60));
    await setSettings(db, org, user, { approvals: false, quietStart: 21 * 60, quietEnd: 7 * 60, digestAt: 7 * 60 + 30 });
    expect(await setup.notifier.tickOrganization(org, romeInstant(addDays(day, 1), 7 * 60))).toMatchObject({ obsolete: 1, messagesCreated: 0 });
    expect(await noticesOf(org)).toMatchObject([{ kind: 'approval_pending', status: 'obsolete' }]);
    expect(sends(setup.service)).toEqual([]);
  });

  it('un errore avvenuto prima della prima attivazione non si avvisa', async () => {
    const n = ++sequence;
    const { organizationId: org, userId } = await seedOwner(db, { organizationName: `Storia ${n}`, email: `h${n}@example.test`, fullName: 'H' });
    await grantNotifier(bench, org, userId);
    await setSettings(db, org, userId, {});
    await failedRun(db, org, 'import');
    await new Promise((resolve) => setTimeout(resolve, 20));
    await declareNotificationChannel(db, { organizationId: org, configured: true, linkConfigured: true, now: new Date() });
    const setup = notifierFor(bench);
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 0 });
    expect(sends(setup.service)).toEqual([]);
  });
});

describe('orari', () => {
  // Giorno futuro di riferimento (ora di Roma), lontano dagli eventi reali del database.
  const day = addDays(romeDate(new Date()), 3);

  it('silenzio notturno: maturato alle 22:00, fermo alle 06:59, parte alle 07:00; un consenso deciso nella notte non parte', async () => {
    const { org, user } = await company({ settings: { quietStart: 21 * 60, quietEnd: 7 * 60, digestAt: 7 * 60 + 30 } });
    const setup = notifierFor(bench);
    const kept = await pendingApproval(setup.gateway, org);
    const decided = await pendingApproval(setup.gateway, org);
    expect(await setup.notifier.tickOrganization(org, romeInstant(day, 22 * 60))).toMatchObject({ created: 2, messagesCreated: 0 });
    const next = addDays(day, 1);
    expect((await noticesOf(org)).every((n) => Date.parse(n.dueAt) === romeInstant(next, 420).getTime())).toBe(true);
    await decideApproval(
      db,
      { organizationId: org, userId: user, approvalId: decided.id, decision: 'reject', expectedPayloadHash: decided.payloadHash, expectedVersion: decided.version, reason: 'No', now: new Date() },
      async () => undefined,
    );
    expect(await setup.notifier.tickOrganization(org, romeInstant(next, 6 * 60 + 59))).toMatchObject({ messagesCreated: 0, obsolete: 1 });
    expect(sends(setup.service)).toEqual([]);
    expect(await setup.notifier.tickOrganization(org, romeInstant(next, 7 * 60))).toMatchObject({ messagesCreated: 1, sent: ['COMPLETED'] });
    expect(sends(setup.service).map((m) => m.text)).toEqual(['Iconweave OS\nUna richiesta di consenso ti aspetta. https://os.example.it/approvazioni']);
    const notices = await noticesOf(org);
    expect(notices.find((n) => n.subjectId === kept.id)?.status).toBe('sent');
    expect(notices.find((n) => n.subjectId === decided.id)?.status).toBe('obsolete');
  });

  it('T16: arresto di emergenza nel silenzio notturno ⇒ parte subito; un\'altra azione è negata', async () => {
    const minute = romeMinuteOfDay(new Date());
    const quietStart = (minute + 1440 - 120) % 1440;
    const quietEnd = (minute + 120) % 1440;
    const { org, user } = await company({ settings: { quietStart, quietEnd, digestAt: (minute + 180) % 1440 } });
    const setup = notifierFor(bench);
    await pendingApproval(setup.gateway, org);
    await setEmergencyStop(db, { organizationId: org, userId: user, active: true, reason: 'Prova T16', now: new Date() });
    try {
      expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 2, messagesCreated: 1, sent: ['COMPLETED'] });
      expect(sends(setup.service).map((m) => m.text)).toEqual(['Iconweave OS\nArresto di emergenza attivato. https://os.example.it/impostazioni']);
      const notices = await noticesOf(org);
      expect(notices.find((n) => n.kind === 'approval_pending')?.status).toBe('pending');
      const denied = await setup.gateway.execute(org, {
        organizationId: org,
        agentKey: 'cfo',
        logicalActionId: `calendar:create:arresto:${++sequence}`,
        operationType: 'calendar.event.create',
        payload: { calendarId: 'calendar:scadenze', title: 'X', start: '2026-11-20', end: '2026-11-21' },
        maxCostCents: 0,
      });
      expect(denied).toMatchObject({ status: 'DENIED', decision: { ruleCode: 'EMERGENCY_STOP' } });
    } finally {
      await setEmergencyStop(db, { organizationId: org, userId: user, active: false, reason: 'Fine prova', now: new Date() });
    }
    await setup.notifier.tickOrganization(org, new Date());
    expect(sends(setup.service).map((m) => m.text)[1]).toBe('Iconweave OS\nArresto di emergenza tolto. https://os.example.it/impostazioni');
  });

  it('T16: con l\'arresto attivo la notifica serve comunque la capability del notifier', async () => {
    const { org, user } = await company({ notifier: false });
    const setup = notifierFor(bench);
    await setEmergencyStop(db, { organizationId: org, userId: user, active: true, reason: 'Prova', now: new Date() });
    try {
      expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ messagesCreated: 0, blockedCode: 'CAPABILITY_MISSING' });
      expect(sends(setup.service)).toEqual([]);
    } finally {
      await setEmergencyStop(db, { organizationId: org, userId: user, active: false, reason: 'Fine', now: new Date() });
    }
  });

  it('riepilogo del mattino alle 07:30, una volta al giorno, con i soli conteggi', async () => {
    const { org } = await company({ settings: { digest: true, quietStart: 21 * 60, quietEnd: 7 * 60, digestAt: 7 * 60 + 30 } });
    const setup = notifierFor(bench);
    await pendingApproval(setup.gateway, org);
    await db.execute(sql`insert into deadlines (organization_id, kind, title, due_on) values
      (${org}, 'manual', 'Scadenza di oggi', ${day}::date), (${org}, 'manual', 'Scaduta', ${addDays(day, -1)}::date)`);
    // Prima dell'ora: nessun riepilogo (il consenso, maturato nel silenzio, parte alle 07:00).
    await setup.notifier.tickOrganization(org, romeInstant(day, 7 * 60 + 29));
    expect((await noticesOf(org)).filter((n) => n.kind === 'digest')).toEqual([]);
    await setup.notifier.tickOrganization(org, romeInstant(day, 7 * 60 + 31));
    await setup.notifier.tickOrganization(org, romeInstant(day, 8 * 60));
    await setup.notifier.tickOrganization(org, romeInstant(day, 10 * 60 + 29));
    const digests = (await noticesOf(org)).filter((n) => n.kind === 'digest');
    expect(digests.map((n) => [n.key, n.status])).toEqual([[`digest:${day}`, 'sent']]);
    // Segnali: la stessa composizione del cruscotto dell'API (`GET /finance/dashboard`), solo il numero.
    const signals = (await loadFinanceDashboard(db, { organizationId: org, now: romeInstant(day, 7 * 60 + 31) })).signals.length;
    expect(digests[0]).toMatchObject({ digestApprovals: 1, digestUncertain: 0, digestSignals: signals });
    const digestText = sends(setup.service).map((m) => m.text).find((t) => t.includes('Oggi:'));
    expect(digestText).toBe(
      [
        'Iconweave OS',
        'Oggi: 1 scadenza, 1 scaduta. 1 richiesta di consenso in attesa. Nessuna azione da chiarire. https://os.example.it/scadenze',
        `${digestSignalsText(signals)} https://os.example.it/amministrazione`,
      ].join('\n'),
    );
    // Il giorno dopo, un altro riepilogo.
    await setup.notifier.tickOrganization(org, romeInstant(addDays(day, 1), 7 * 60 + 45));
    expect((await noticesOf(org)).filter((n) => n.kind === 'digest').map((n) => n.key)).toEqual([`digest:${day}`, `digest:${addDays(day, 1)}`]);
  });
});

describe('riepilogo e segnali del cruscotto', () => {
  const day = addDays(romeDate(new Date()), 5);
  const digestOnly = { digest: true, approvals: false, uncertain: false, failures: false, quietStart: 21 * 60, quietEnd: 7 * 60, digestAt: 7 * 60 + 30 };

  it('il numero dei segnali entra nel riepilogo con il link al cruscotto, mai quali segnali', async () => {
    const { org } = await company({ settings: digestOnly });
    const setup = notifierFor(bench, { countSignals: async () => 3 });
    await setup.notifier.tickOrganization(org, romeInstant(day, 7 * 60 + 40));
    expect(sends(setup.service).map((m) => m.text)).toEqual([
      'Iconweave OS\nOggi: nessuna scadenza, nessuna scaduta. Nessuna richiesta di consenso in attesa. Nessuna azione da chiarire. ' +
        'https://os.example.it/scadenze\n3 segnali nel cruscotto. https://os.example.it/amministrazione',
    ]);
  });

  it('calcolo dei segnali non riuscito ⇒ il riepilogo parte senza quella riga; nel log solo il tipo dell\'errore', async () => {
    const { org } = await company({ settings: digestOnly });
    const setup = notifierFor(bench, {
      countSignals: async () => {
        throw new RangeError('fattura 2026/17 Rossi S.r.l. 12.345,67');
      },
    });
    await setup.notifier.tickOrganization(org, romeInstant(day, 7 * 60 + 40));
    expect(sends(setup.service).map((m) => m.text)).toEqual([
      'Iconweave OS\nOggi: nessuna scadenza, nessuna scaduta. Nessuna richiesta di consenso in attesa. Nessuna azione da chiarire. https://os.example.it/scadenze',
    ]);
    expect((await noticesOf(org))[0]).toMatchObject({ kind: 'digest', status: 'sent', digestSignals: null });
    expect(setup.logs.join('\n')).toContain('segnali del cruscotto non calcolati');
    expect(setup.logs.join('\n')).toContain('RangeError');
    expect(setup.logs.join('\n')).not.toMatch(/Rossi|2026\/17|12\.345/);
  });
});

describe('tetto di spesa dei modelli', () => {
  /** Una versione del tetto (mensile = giornaliero = per chiamata, per semplicità). */
  const cap = (org: string, user: string, version: number, limit: string, thresholds = [50, 80]) =>
    insertModelBudgetVersion(db, {
      organizationId: org,
      userId: user,
      version,
      monthlyLimitEur: limit,
      dailyLimitEur: limit,
      perCallLimitEur: limit,
      usdEurRate: '0.92',
      alertThresholds: thresholds,
      reason: `Versione ${version}`,
      now: new Date(),
    });

  /** Una chiamata al modello chiusa con il suo costo in euro (voce e assegnazione create alla prima). */
  async function spend(org: string, user: string, budgetVersionId: string, eur: string, open = false): Promise<void> {
    const [agent] = await db.select().from(schema.agents).where(and(eq(schema.agents.organizationId, org), eq(schema.agents.key, 'rnd')));
    let [assignment] = await db.select().from(schema.modelAssignments).where(eq(schema.modelAssignments.organizationId, org));
    if (!assignment) {
      const [entry] = await db
        .insert(schema.modelCatalogEntries)
        .values({
          organizationId: org,
          key: 'voce',
          label: 'Voce',
          route: 'anthropic_api',
          modelId: 'claude-opus-5-5',
          routeConfig: {},
          retention: 'standard',
          dpa: true,
          inputPricePerMtok: '3',
          outputPricePerMtok: '15',
          priceCurrency: 'USD',
          pricesAsOf: '2026-11-17',
          capabilities: { structured_output: true, max_context_tokens: 200000 },
          version: 1,
          createdBy: user,
        })
        .returning();
      [assignment] = await db
        .insert(schema.modelAssignments)
        .values({ organizationId: org, agentId: agent?.id as string, version: 1, primaryEntryId: entry?.id as string, effort: 'high', createdBy: user })
        .returning();
    }
    const now = new Date();
    const callId = await recordStartedModelCall(db, {
      organizationId: org,
      agentKey: 'rnd',
      taskKey: 'rnd.research',
      target: {
        agentId: agent?.id as string,
        dataClass: 'public',
        assignmentId: assignment?.id as string,
        entryId: assignment?.primaryEntryId as string,
        route: 'anthropic_api',
        modelId: 'claude-opus-5-5',
        region: 'us',
        overrideId: null,
        attempt: 1,
      },
      now,
      reservation: { budgetVersionId, reservedEur: eur },
    });
    if (open) return;
    await finishModelCall(db, {
      organizationId: org,
      callId,
      startedAt: now,
      finishedAt: now,
      outcome: { status: 'failed', errorCode: 'TIMEOUT', usage: null },
      costEur: eur,
    });
  }

  it('soglie del mese: un avviso per soglia, una volta sola, con i soli numeri e il link; la più alta nel messaggio', async () => {
    const { org, user } = await company();
    const setup = notifierFor(bench);
    const month = romeMonthWindow(new Date()).label;
    const v1 = await cap(org, user, 1, '10.00');
    await spend(org, user, v1.id, '4.00');
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 0, messagesCreated: 0 });
    // 4 € chiusi + 2 € prenotati (chiamata in corso) = 60%: la prenotazione aperta conta.
    await spend(org, user, v1.id, '2.00', true);
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 1, messagesCreated: 1, sent: ['COMPLETED'] });
    expect(sends(setup.service).map((m) => m.text)).toEqual([
      `Iconweave OS\nSpesa dei modelli: superato il 50% del tetto del mese ${month} (6,00 € su 10,00 €). https://os.example.it/impostazioni/modelli/spesa`,
    ]);
    expect(await noticesOf(org)).toMatchObject([
      { kind: 'model_budget_threshold', key: `model-budget:${month}:50:${v1.id}`, subjectId: v1.id, status: 'sent', budgetThreshold: 50, budgetMonth: month },
    ]);
    // Stesso stato al giro dopo: nessun nuovo avviso.
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 0, messagesCreated: 0 });
    // 85% e poi 100% nello stesso giro: due avvisi nuovi, il messaggio dice solo il tetto raggiunto.
    await spend(org, user, v1.id, '4.00');
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 2, messagesCreated: 1 });
    expect(sends(setup.service).at(-1)?.text).toBe(
      `Iconweave OS\nSpesa dei modelli: tetto del mese ${month} raggiunto (10,00 € su 10,00 €). Le nuove chiamate a pagamento sono bloccate. https://os.example.it/impostazioni/modelli/spesa`,
    );
    // Un tetto nuovo nel mese rivaluta le soglie sulla nuova versione.
    const v2 = await cap(org, user, 2, '15.00');
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 1 });
    expect((await noticesOf(org)).map((n) => n.key)).toContain(`model-budget:${month}:50:${v2.id}`);
  });

  it('senza tetto nessun avviso; avvisi del tetto spenti ⇒ maturano «saltati» e non partono', async () => {
    const { org, user } = await company({ settings: { modelBudget: false } });
    const setup = notifierFor(bench);
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 0 });
    const v1 = await cap(org, user, 1, '10.00');
    await spend(org, user, v1.id, '9.00');
    await setup.notifier.tickOrganization(org, new Date());
    expect((await noticesOf(org)).map((n) => [n.kind, n.status])).toEqual([
      ['model_budget_threshold', 'skipped'],
      ['model_budget_threshold', 'skipped'],
    ]);
    expect(sends(setup.service)).toEqual([]);
  });
});

describe('tetto mensile dell’agente (puntata 86)', () => {
  it('un avviso per agente, soglia, mese e versione; testo fisso col nome dell’agente; tetto nuovo ⇒ avvisi di nuovo', async () => {
    const { org, user } = await company();
    const setup = notifierFor(bench);
    const month = romeMonthWindow(new Date()).label;
    const general = await insertModelBudgetVersion(db, {
      organizationId: org,
      userId: user,
      version: 1,
      monthlyLimitEur: '100.00',
      dailyLimitEur: '100.00',
      perCallLimitEur: '50.00',
      usdEurRate: '0.92',
      alertThresholds: [50, 80],
      reason: 'Tetto generale',
      now: new Date(),
    });
    const agentCap = (version: number, monthlyLimitEur: string | null) =>
      insertAgentBudgetVersion(db, { organizationId: org, agentKey: 'rnd', userId: user, version, monthlyLimitEur, reason: 'Tetto dell’R&D', now: new Date() });
    const a1 = await agentCap(1, '10.00');
    await spendRnd(org, user, general.id, '7.00');
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 0, messagesCreated: 0 });
    await spendRnd(org, user, general.id, '1.00');
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 1, messagesCreated: 1, sent: ['COMPLETED'] });
    expect(sends(setup.service).map((m) => m.text)).toEqual([
      `Iconweave OS\nSpesa dei modelli dell'R&D: superato l'80% del suo tetto del mese ${month} (8,00 € su 10,00 €). https://os.example.it/impostazioni/modelli/spesa`,
    ]);
    expect(await noticesOf(org)).toMatchObject([
      { kind: 'agent_budget_threshold', key: `agent-budget:${month}:rnd:80:${a1.id}`, subjectId: a1.id, status: 'sent', budgetAgentKey: 'rnd', budgetThreshold: 80 },
    ]);
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 0 });
    // Tetto nuovo dell'agente: gli avvisi del mese ripartono sulla nuova versione; tetto zero e nessun tetto non avvisano.
    const a2 = await agentCap(2, '9.00');
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 1 });
    expect((await noticesOf(org)).map((n) => n.key)).toContain(`agent-budget:${month}:rnd:80:${a2.id}`);
    await agentCap(3, '0');
    await agentCap(4, null);
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 0 });
  });

  /** Chiamata chiusa dell'R&D con il costo dato (la stessa forma delle prove del tetto generale). */
  async function spendRnd(org: string, user: string, budgetVersionId: string, eur: string): Promise<void> {
    const [agent] = await db.select().from(schema.agents).where(and(eq(schema.agents.organizationId, org), eq(schema.agents.key, 'rnd')));
    let [assignment] = await db.select().from(schema.modelAssignments).where(eq(schema.modelAssignments.organizationId, org));
    if (!assignment) {
      const [entry] = await db
        .insert(schema.modelCatalogEntries)
        .values({
          organizationId: org,
          key: 'voce',
          label: 'Voce',
          route: 'anthropic_api',
          modelId: 'claude-opus-5-5',
          routeConfig: {},
          retention: 'standard',
          dpa: true,
          inputPricePerMtok: '3',
          outputPricePerMtok: '15',
          priceCurrency: 'USD',
          pricesAsOf: '2026-11-17',
          capabilities: { structured_output: true, max_context_tokens: 200000 },
          version: 1,
          createdBy: user,
        })
        .returning();
      [assignment] = await db
        .insert(schema.modelAssignments)
        .values({ organizationId: org, agentId: agent?.id as string, version: 1, primaryEntryId: entry?.id as string, effort: 'high', createdBy: user })
        .returning();
    }
    const now = new Date();
    const callId = await recordStartedModelCall(db, {
      organizationId: org,
      agentKey: 'rnd',
      taskKey: 'rnd.research',
      target: {
        agentId: agent?.id as string,
        dataClass: 'public',
        assignmentId: assignment?.id as string,
        entryId: assignment?.primaryEntryId as string,
        route: 'anthropic_api',
        modelId: 'claude-opus-5-5',
        region: 'us',
        overrideId: null,
        attempt: 1,
      },
      now,
      reservation: { budgetVersionId, reservedEur: eur },
    });
    await finishModelCall(db, { organizationId: org, callId, startedAt: now, finishedAt: now, outcome: { status: 'failed', errorCode: 'TIMEOUT', usage: null }, costEur: eur });
  }
});

describe('rapporti pianificati', () => {
  /** Un rapporto del briefing (pianificato o a mano), chiuso subito con l'esito dato: nessun modello chiamato. */
  async function finishedReport(org: string, user: string, origin: 'scheduled' | 'manual', status: 'denied' | 'failed', code: string): Promise<string> {
    const [agent] = await db.select().from(schema.agents).where(and(eq(schema.agents.organizationId, org), eq(schema.agents.key, 'ceo')));
    if (origin === 'scheduled') {
      const [latest] = await db.execute<{ v: number }>(
        sql`select coalesce(max(version), 0)::int as v from agent_report_schedules where organization_id = ${org} and task_key = 'ceo.briefing'`,
      );
      await insertReportScheduleVersion(db, {
        organizationId: org,
        taskKey: 'ceo.briefing',
        version: (latest?.v ?? 0) + 1,
        enabled: true,
        minute: 450,
        weekdays: [1, 2, 3, 4, 5],
        reason: null,
        userId: user,
        now: new Date(),
      });
    }
    const now = new Date();
    const [row] = await db
      .insert(schema.agentReports)
      .values({
        organizationId: org,
        agentId: agent?.id as string,
        taskKey: 'ceo.briefing',
        requestedBy: user,
        requestedAt: new Date(now.getTime() - 1000).toISOString(),
        origin,
        scheduledFor: origin === 'scheduled' ? '2026-11-10' : null,
      })
      .returning({ id: schema.agentReports.id });
    await db
      .update(schema.agentReports)
      .set({ status, outcomeCode: code, finishedAt: now.toISOString() })
      .where(eq(schema.agentReports.id, row?.id as string));
    return row?.id as string;
  }

  it('un rapporto pianificato non riuscito ⇒ un avviso con il motivo in un codice chiuso e il link alla scheda; uno a mano no', async () => {
    const { org, user } = await company();
    const setup = notifierFor(bench);
    const manual = await finishedReport(org, user, 'manual', 'failed', 'TIMEOUT');
    const scheduled = await finishedReport(org, user, 'scheduled', 'denied', 'BUDGET_NOT_SET');
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 1, messagesCreated: 1, sent: ['COMPLETED'] });
    expect(sends(setup.service).map((m) => m.text)).toEqual([
      `Iconweave OS\nBriefing del mattino non riuscito: il tetto di spesa non lo ammette. https://os.example.it/rapporti/${scheduled}`,
    ]);
    expect(await noticesOf(org)).toMatchObject([
      { kind: 'agent_report_failed', key: `agent-report:${scheduled}`, subjectId: scheduled, status: 'sent', reportTaskKey: 'ceo.briefing', reportReason: 'budget', reportLevel: null },
    ]);
    expect((await noticesOf(org)).some((n) => n.subjectId === manual)).toBe(false);
    // Giro dopo: nessun nuovo avviso.
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 0, messagesCreated: 0 });
  });

  it('avvisi dei rapporti spenti ⇒ maturano «saltati» e non partono', async () => {
    const { org, user } = await company({ settings: { agentReports: false } });
    const setup = notifierFor(bench);
    await finishedReport(org, user, 'scheduled', 'failed', 'TIMEOUT');
    await setup.notifier.tickOrganization(org, new Date());
    expect((await noticesOf(org)).map((n) => [n.kind, n.status, n.reportReason])).toEqual([['agent_report_failed', 'skipped', 'provider']]);
    expect(sends(setup.service)).toEqual([]);
  });
});

describe('forzature dei modelli in scadenza', () => {
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;

  /** Una voce del catalogo con la chiave data. */
  async function catalogEntry(org: string, user: string, key: string): Promise<string> {
    const [entry] = await db
      .insert(schema.modelCatalogEntries)
      .values({
        organizationId: org,
        key,
        label: `Voce ${key}`,
        route: 'anthropic_api',
        modelId: 'claude-opus-5-5',
        routeConfig: {},
        retention: 'standard',
        dpa: true,
        inputPricePerMtok: '3',
        outputPricePerMtok: '15',
        priceCurrency: 'USD',
        pricesAsOf: '2026-11-17',
        capabilities: { structured_output: true, max_context_tokens: 200000 },
        version: 1,
        createdBy: user,
      })
      .returning();
    return entry?.id as string;
  }

  /** Assegnazione del CEO alla voce data (versione successiva). */
  async function assignCeo(org: string, user: string, entryId: string): Promise<string> {
    const [agent] = await db.select().from(schema.agents).where(and(eq(schema.agents.organizationId, org), eq(schema.agents.key, 'ceo')));
    const [last] = await db.execute<{ v: number }>(sql`select coalesce(max(version), 0)::int as v from model_assignments
      where organization_id = ${org} and agent_id = ${agent?.id as string}`);
    const [row] = await db
      .insert(schema.modelAssignments)
      .values({ organizationId: org, agentId: agent?.id as string, version: (last?.v ?? 0) + 1, primaryEntryId: entryId, effort: 'high', createdBy: user })
      .returning();
    return row?.id as string;
  }

  /** Una forzatura del briefing (dati riservati su una voce US) che scade fra `left` millisecondi da `now`. */
  async function forced(org: string, user: string, entryId: string, assignmentId: string, now: Date, left: number): Promise<string> {
    const [agent] = await db.select().from(schema.agents).where(and(eq(schema.agents.organizationId, org), eq(schema.agents.key, 'ceo')));
    const expiresAt = new Date(now.getTime() + left);
    const createdAt = new Date(expiresAt.getTime() - 720 * HOUR);
    const [row] = await db.execute<{ id: string }>(sql`
      insert into model_data_class_overrides (organization_id, agent_id, task_key, entry_id, assignment_id, reason, created_by,
        created_at, expires_at)
      values (${org}, ${agent?.id as string}, 'ceo.briefing', ${entryId}, ${assignmentId}, 'Motivo riservato <b>Rossi</b>', ${user},
        ${createdAt.toISOString()}::timestamptz, ${expiresAt.toISOString()}::timestamptz)
      returning id`);
    return row?.id as string;
  }

  it('una forzatura attiva negli ultimi 7 giorni ⇒ un avviso, una volta sola, con il solo conteggio e il link', async () => {
    const { org, user } = await company();
    const setup = notifierFor(bench);
    const now = new Date();
    const entry = await catalogEntry(org, user, 'us-1');
    const assignment = await assignCeo(org, user, entry);
    const far = await forced(org, user, entry, assignment, now, 7 * DAY + HOUR);
    // Più di 7 giorni alla scadenza: il rinnovo non è ancora possibile, nessun avviso.
    expect(await setup.notifier.tickOrganization(org, now)).toMatchObject({ created: 0, messagesCreated: 0 });
    const near = await forced(org, user, entry, assignment, now, 3 * DAY);
    // La seconda è più vicina alla scadenza ma la prima scade dopo, sulla stessa terna: la seconda non è la più recente.
    expect(await setup.notifier.tickOrganization(org, now)).toMatchObject({ created: 0, messagesCreated: 0 });
    // Entrata nella finestra la prima (sei giorni dopo): un avviso per la prima sola.
    const later = new Date(now.getTime() + DAY - HOUR + 1);
    expect(await setup.notifier.tickOrganization(org, later)).toMatchObject({ created: 1, messagesCreated: 1, sent: ['COMPLETED'] });
    expect(sends(setup.service).map((m) => m.text)).toEqual([
      'Iconweave OS\nUna forzatura dei modelli scade entro 7 giorni: si può rinnovare. https://os.example.it/impostazioni/modelli/forzature',
    ]);
    expect(await noticesOf(org)).toMatchObject([{ kind: 'model_override_expiring', key: `model-override-expiring:${far}`, subjectId: far, status: 'sent' }]);
    expect((await noticesOf(org)).map((n) => n.subjectId)).not.toContain(near);
    // Stesso stato al giro dopo: nessun nuovo avviso.
    expect(await setup.notifier.tickOrganization(org, later)).toMatchObject({ created: 0, messagesCreated: 0 });
    expect(sends(setup.service).at(-1)?.text).not.toMatch(/Rossi|Motivo|ceo|claude|briefing/i);
  });

  it('più forzature nello stesso giro ⇒ una riga sola con il numero', async () => {
    const { org, user } = await company();
    const setup = notifierFor(bench);
    const now = new Date();
    const a = await catalogEntry(org, user, 'us-a');
    const assignment = await assignCeo(org, user, a);
    await forced(org, user, a, assignment, now, 2 * DAY);
    const [agent] = await db.select().from(schema.agents).where(and(eq(schema.agents.organizationId, org), eq(schema.agents.key, 'ceo')));
    // Seconda forzatura su un altro compito dello stesso agente, stessa voce.
    const expiresAt = new Date(now.getTime() + 5 * DAY);
    await db.execute(sql`
      insert into model_data_class_overrides (organization_id, agent_id, task_key, entry_id, assignment_id, reason, created_by,
        created_at, expires_at)
      values (${org}, ${agent?.id as string}, 'ceo.offer_assessment', ${a}, ${assignment}, 'Altro motivo', ${user},
        ${new Date(expiresAt.getTime() - 720 * HOUR).toISOString()}::timestamptz, ${expiresAt.toISOString()}::timestamptz)`);
    expect(await setup.notifier.tickOrganization(org, now)).toMatchObject({ created: 2, messagesCreated: 1, sent: ['COMPLETED'] });
    expect(sends(setup.service).map((m) => m.text)).toEqual([
      'Iconweave OS\n2 forzature dei modelli scadono entro 7 giorni: si possono rinnovare. https://os.example.it/impostazioni/modelli/forzature',
    ]);
  });

  it('revocata, superata da un cambio di assegnazione o già scaduta ⇒ nessun avviso; revocata nel silenzio ⇒ superata, non parte', async () => {
    const { org, user } = await company({ settings: { quietStart: 21 * 60, quietEnd: 7 * 60, digestAt: 7 * 60 + 30 } });
    const setup = notifierFor(bench);
    const day = addDays(romeDate(new Date()), 3);
    const night = romeInstant(day, 22 * 60);
    const entry = await catalogEntry(org, user, 'us-n');
    const assignment = await assignCeo(org, user, entry);
    const id = await forced(org, user, entry, assignment, night, 2 * DAY);
    await forced(org, user, entry, assignment, night, -HOUR); // già scaduta: nessun avviso
    // Di notte matura e aspetta le 07:00.
    expect(await setup.notifier.tickOrganization(org, night)).toMatchObject({ created: 1, messagesCreated: 0 });
    await db.execute(sql`update model_data_class_overrides set revoked_at = ${night.toISOString()}::timestamptz, revoked_by = ${user} where id = ${id}`);
    const morning = romeInstant(addDays(day, 1), 7 * 60);
    expect(await setup.notifier.tickOrganization(org, morning)).toMatchObject({ messagesCreated: 0, obsolete: 1 });
    expect(sends(setup.service)).toEqual([]);
    // Superata: l'assegnazione corrente non usa più la voce.
    const other = await catalogEntry(org, user, 'eu-n');
    const firstAssignment = await assignCeo(org, user, entry);
    await forced(org, user, entry, firstAssignment, morning, 2 * DAY);
    await assignCeo(org, user, other);
    expect(await setup.notifier.tickOrganization(org, morning)).toMatchObject({ created: 0, messagesCreated: 0 });
  });

  it('avvisi delle forzature spenti ⇒ maturano «saltati» e non partono', async () => {
    const { org, user } = await company({ settings: { modelOverrides: false } });
    const setup = notifierFor(bench);
    const now = new Date();
    const entry = await catalogEntry(org, user, 'us-off');
    const assignment = await assignCeo(org, user, entry);
    await forced(org, user, entry, assignment, now, DAY);
    await setup.notifier.tickOrganization(org, now);
    expect((await noticesOf(org)).map((n) => [n.kind, n.status])).toEqual([['model_override_expiring', 'skipped']]);
    expect(sends(setup.service)).toEqual([]);
  });
});

describe('Governor e permessi', () => {
  it('capability mancante ⇒ avvisi fermi con il motivo, nessuna chiamata, nessuna riga nel registro o nell\'audit a ogni giro', async () => {
    const { org, user } = await company({ notifier: false });
    const setup = notifierFor(bench);
    await pendingApproval(setup.gateway, org);
    const ledgerBefore = await count('external_action_ledger', org);
    const auditBefore = await count('audit_events', org);
    for (let i = 0; i < 3; i++) {
      expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ messagesCreated: 0, blockedCode: 'CAPABILITY_MISSING' });
    }
    expect(setup.service.requests).toEqual([]);
    expect(await count('external_action_ledger', org)).toBe(ledgerBefore);
    expect(await count('audit_events', org)).toBe(auditBefore);
    expect(await messagesOf(org)).toEqual([]);
    expect(await noticesOf(org)).toMatchObject([{ status: 'pending', blockedCode: 'CAPABILITY_MISSING' }]);
    // Il proprietario concede: l'avviso parte al giro successivo.
    await grantNotifier(bench, org, user);
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ messagesCreated: 1, sent: ['COMPLETED'] });
    expect(await noticesOf(org)).toMatchObject([{ status: 'sent', blockedCode: null }]);
  });

  it('T04: due worker nello stesso giro ⇒ un solo messaggio e un solo invio', async () => {
    const { org } = await company();
    const service = new FakeTelegram();
    const one = notifierFor(bench, { service, executorId: 'worker-uno' });
    const two = notifierFor(bench, { service, executorId: 'worker-due' });
    await pendingApproval(one.gateway, org);
    await failedRun(db, org, 'calendar');
    await Promise.all([one.notifier.tickOrganization(org, new Date()), two.notifier.tickOrganization(org, new Date()), one.notifier.tickOrganization(org, new Date())]);
    expect(service.messages).toHaveLength(1);
    expect(await messagesOf(org)).toMatchObject([{ status: 'sent' }]);
    expect((await noticesOf(org)).map((n) => n.status)).toEqual(['sent', 'sent']);
  });

  it('isolamento: gli avvisi di un\'azienda non maturano né partono per un\'altra', async () => {
    const a = await company();
    const b = await company();
    const setup = notifierFor(bench);
    await pendingApproval(setup.gateway, a.org);
    expect(await setup.notifier.tickOrganization(b.org, new Date())).toMatchObject({ created: 0, messagesCreated: 0 });
    expect(await noticesOf(b.org)).toEqual([]);
    expect(sends(setup.service)).toEqual([]);
    expect(await setup.notifier.tickOrganization(a.org, new Date())).toMatchObject({ created: 1, messagesCreated: 1 });
    expect(await noticesOf(b.org)).toEqual([]);
  });
});

describe('esiti dell\'invio', () => {
  it('T05: risposta persa dopo l\'invio ⇒ incerto, nessun reinvio, nessun avviso «azione da chiarire»; chiusura a mano ⇒ inviato', async () => {
    const { org, user } = await company();
    const setup = notifierFor(bench);
    await pendingApproval(setup.gateway, org);
    setup.service.failNext({ on: 'sendMessage', kind: 'effect_then_network' });
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ sent: ['UNKNOWN'] });
    expect(sends(setup.service)).toHaveLength(1);
    const [message] = await messagesOf(org);
    expect(message).toMatchObject({ status: 'uncertain' });
    for (let i = 0; i < 2; i++) await setup.notifier.tickOrganization(org, new Date(Date.now() + 25 * 3_600_000));
    expect(sends(setup.service)).toHaveLength(1);
    expect((await noticesOf(org)).map((n) => [n.kind, n.status])).toEqual([['approval_pending', 'uncertain']]);
    // Verifica presso il fornitore: Telegram non la offre ⇒ «unsupported», poi la chiusura a mano con prova.
    expect(await setup.gateway.reconcile(org, message?.ledgerId as string)).toMatchObject({ status: 'VERIFICATION_UNSUPPORTED' });
    await closeManually(db, {
      organizationId: org,
      userId: user,
      ledgerId: message?.ledgerId as string,
      outcome: 'occurred',
      checked: 'Conversazione Telegram sul telefono',
      remoteReference: 'messaggio delle 9:12',
      now: new Date(),
    });
    await setup.notifier.tickOrganization(org, new Date());
    expect(sends(setup.service)).toHaveLength(1);
    expect(await messagesOf(org)).toMatchObject([{ status: 'sent' }]);
    expect(await noticesOf(org)).toMatchObject([{ status: 'sent' }]);
  });

  it('chiusura a mano «non avvenuto» ⇒ l\'avviso risulta non riuscito, senza reinvio', async () => {
    const { org, user } = await company();
    const setup = notifierFor(bench, { timeoutMs: 100 });
    await failedRun(db, org, 'mail');
    setup.service.failNext({ on: 'sendMessage', kind: 'effect_then_hang' });
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ sent: ['UNKNOWN'] });
    const [message] = await messagesOf(org);
    await setup.gateway.reconcile(org, message?.ledgerId as string);
    await closeManually(db, {
      organizationId: org,
      userId: user,
      ledgerId: message?.ledgerId as string,
      outcome: 'not_occurred',
      checked: 'Conversazione Telegram',
      duplicatePrevention: 'Nessun reinvio: il prossimo avviso arriverà con il riepilogo',
      now: new Date(),
    });
    await setup.notifier.tickOrganization(org, new Date());
    expect(await noticesOf(org)).toMatchObject([{ status: 'failed', lastErrorCode: 'MANUAL_RECONCILIATION' }]);
    expect(sends(setup.service)).toHaveLength(1);
  });

  it('bot bloccato ⇒ non riuscito senza ripresa e «da riconfigurare»; gli avvisi nuovi restano fermi finché il worker non riparte', async () => {
    const { org } = await company();
    const setup = notifierFor(bench);
    await failedRun(db, org, 'import');
    setup.service.failNext({ on: 'sendMessage', kind: 'blocked' });
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ sent: ['FAILED'] });
    expect(await noticesOf(org)).toMatchObject([{ status: 'failed', attempts: 1, lastErrorCode: 'BOT_BLOCKED' }]);
    expect(await messagesOf(org)).toMatchObject([{ status: 'failed', errorCode: 'BOT_BLOCKED' }]);
    const [state] = await db.select().from(schema.notificationChannel).where(eq(schema.notificationChannel.organizationId, org));
    expect(state).toMatchObject({ reconfigureCode: 'BOT_BLOCKED' });
    await pendingApproval(setup.gateway, org);
    const requests = setup.service.requests.length;
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ messagesCreated: 0, blockedCode: 'RECONFIGURE_REQUIRED' });
    expect(setup.service.requests).toHaveLength(requests);
    // Il proprietario riconfigura e il worker riparte: la dichiarazione toglie il blocco, l'avviso parte.
    await declareNotificationChannel(db, { organizationId: org, configured: true, linkConfigured: true, now: new Date() });
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ messagesCreated: 1, sent: ['COMPLETED'] });
    expect((await noticesOf(org)).map((n) => n.status)).toEqual(['failed', 'sent']);
  });

  it('token non valido o conversazione inesistente ⇒ non riuscito, da riconfigurare, nessuna ripresa', async () => {
    for (const kind of ['unauthorized', 'chat_not_found'] as const) {
      const { org } = await company();
      const setup = notifierFor(bench);
      await failedRun(db, org, 'calendar');
      setup.service.failNext({ on: 'sendMessage', kind });
      await setup.notifier.tickOrganization(org, new Date());
      await setup.notifier.tickOrganization(org, new Date(Date.now() + 3_600_000));
      const code = kind === 'unauthorized' ? 'UNAUTHORIZED' : 'CHAT_NOT_FOUND';
      expect(await noticesOf(org)).toMatchObject([{ status: 'failed', lastErrorCode: code }]);
      expect(setup.service.requests.filter((r) => r.method === 'sendMessage')).toHaveLength(1);
      const [state] = await db.select().from(schema.notificationChannel).where(eq(schema.notificationChannel.organizationId, org));
      expect(state?.reconfigureCode).toBe(code);
    }
  });

  it('limite del servizio (429) ⇒ ripresa con un messaggio nuovo dopo l\'attesa, al massimo tre tentativi', async () => {
    const { org } = await company();
    const setup = notifierFor(bench);
    await failedRun(db, org, 'mail');
    const start = Date.now();
    setup.service.failNext({ on: 'sendMessage', kind: 'rate_limited', retryAfter: 5 });
    expect(await setup.notifier.tickOrganization(org, new Date(start))).toMatchObject({ sent: ['FAILED'] });
    const [notice] = await noticesOf(org);
    expect(notice).toMatchObject({ status: 'pending', attempts: 1, lastErrorCode: 'RATE_LIMITED' });
    expect(Date.parse(notice?.dueAt as string)).toBe(start + 60_000);
    expect(await setup.notifier.tickOrganization(org, new Date(start + 30_000))).toMatchObject({ messagesCreated: 0 });
    expect(await setup.notifier.tickOrganization(org, new Date(start + 61_000))).toMatchObject({ messagesCreated: 1, sent: ['COMPLETED'] });
    expect(await noticesOf(org)).toMatchObject([{ status: 'sent', attempts: 1 }]);
    const messages = await messagesOf(org);
    expect(messages.map((m) => m.status)).toEqual(['failed', 'sent']);
    expect(new Set(messages.map((m) => m.logicalActionId)).size).toBe(2);

    const other = await company();
    await failedRun(db, other.org, 'import');
    let at = Date.now();
    for (let i = 0; i < 3; i++) {
      setup.service.failNext({ on: 'sendMessage', kind: 'rate_limited', retryAfter: 1 });
      await setup.notifier.tickOrganization(other.org, new Date(at));
      at += 61_000;
    }
    await setup.notifier.tickOrganization(other.org, new Date(at));
    expect(await noticesOf(other.org)).toMatchObject([{ status: 'failed', attempts: 3, lastErrorCode: 'RATE_LIMITED' }]);
    expect((await messagesOf(other.org)).map((m) => m.status)).toEqual(['failed', 'failed', 'failed']);
  });

  it('richiesta mai partita (NOT_SENT, puntata 112) ⇒ ripresa con un messaggio nuovo dopo 60 s, al massimo tre tentativi, mai da riconfigurare', async () => {
    const { org } = await company();
    const setup = notifierFor(bench);
    await failedRun(db, org, 'mail');
    const start = Date.now();
    setup.service.failNext({ on: 'sendMessage', kind: 'not_sent', code: 'ENOTFOUND' });
    expect(await setup.notifier.tickOrganization(org, new Date(start))).toMatchObject({ sent: ['FAILED'] });
    const [notice] = await noticesOf(org);
    expect(notice).toMatchObject({ status: 'pending', attempts: 1, lastErrorCode: 'NOT_SENT' });
    expect(Date.parse(notice?.dueAt as string)).toBe(start + 60_000);
    expect(await setup.notifier.tickOrganization(org, new Date(start + 30_000))).toMatchObject({ messagesCreated: 0 });
    expect(await setup.notifier.tickOrganization(org, new Date(start + 61_000))).toMatchObject({ messagesCreated: 1, sent: ['COMPLETED'] });
    expect(await noticesOf(org)).toMatchObject([{ status: 'sent', attempts: 1 }]);
    const messages = await messagesOf(org);
    expect(messages.map((m) => m.status)).toEqual(['failed', 'sent']);
    expect(messages[0]?.errorCode).toBe('NOT_SENT');
    expect(new Set(messages.map((m) => m.logicalActionId)).size).toBe(2);
    // nel registro: una riga FAILED e una COMPLETED, nessuna UNKNOWN
    const rows = await db.select().from(schema.externalActionLedger).where(eq(schema.externalActionLedger.organizationId, org));
    expect(rows.map((r) => r.status).sort()).toEqual(['COMPLETED', 'FAILED']);

    const other = await company();
    await failedRun(db, other.org, 'import');
    let at = Date.now();
    for (let i = 0; i < 3; i++) {
      setup.service.failNext({ on: 'sendMessage', kind: 'not_sent', code: 'ECONNREFUSED' });
      await setup.notifier.tickOrganization(other.org, new Date(at));
      at += 61_000;
    }
    await setup.notifier.tickOrganization(other.org, new Date(at));
    expect(await noticesOf(other.org)).toMatchObject([{ status: 'failed', attempts: 3, lastErrorCode: 'NOT_SENT' }]);
    expect((await messagesOf(other.org)).map((m) => m.status)).toEqual(['failed', 'failed', 'failed']);
    const [state] = await db.select().from(schema.notificationChannel).where(eq(schema.notificationChannel.organizationId, other.org));
    expect(state?.reconfigureCode ?? null).toBeNull();
    const otherRows = await db.select().from(schema.externalActionLedger).where(eq(schema.externalActionLedger.organizationId, other.org));
    expect(otherRows.every((r) => r.status === 'FAILED')).toBe(true);
  });

  it('errore del servizio (500) ⇒ esito incerto, nessun reinvio automatico', async () => {
    const { org } = await company();
    const setup = notifierFor(bench);
    await failedRun(db, org, 'import');
    setup.service.failNext({ on: 'sendMessage', kind: 'server_error' });
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ sent: ['UNKNOWN'] });
    await setup.notifier.tickOrganization(org, new Date(Date.now() + 120_000));
    expect(setup.service.requests.filter((r) => r.method === 'sendMessage')).toHaveLength(1);
    expect(await noticesOf(org)).toMatchObject([{ status: 'uncertain' }]);
  });
});

describe('azioni incerte', () => {
  it('un\'azione incerta (non una notifica) ⇒ un avviso subito e uno dopo 24 ore; chiarita, nessun altro', async () => {
    const { org } = await company();
    const setup = notifierFor(bench);
    const ledgerId = await uncertainCalendarAction(setup, org);
    await setup.notifier.tickOrganization(org, new Date());
    await setup.notifier.tickOrganization(org, new Date(Date.now() + 3_600_000));
    expect(sends(setup.service).map((m) => m.text)).toEqual(["Iconweave OS\nUn'azione è rimasta con esito incerto. https://os.example.it/impostazioni/registro"]);
    await setup.notifier.tickOrganization(org, new Date(Date.now() + 25 * 3_600_000));
    await setup.notifier.tickOrganization(org, new Date(Date.now() + 26 * 3_600_000));
    expect(sends(setup.service).map((m) => m.text)[1]).toBe("Iconweave OS\nUn'azione è incerta da più di 24 ore. https://os.example.it/impostazioni/registro");
    expect(sends(setup.service)).toHaveLength(2);
    expect((await noticesOf(org)).map((n) => n.key)).toEqual([`uncertain:${ledgerId}`, `uncertain-24h:${ledgerId}`]);
  });
});

describe('segreti', () => {
  it('il token e la conversazione non compaiono in nessuna tabella né nei log del notificatore', async () => {
    const { org } = await company();
    const setup = notifierFor(bench);
    await pendingApproval(setup.gateway, org);
    setup.service.failNext({ on: 'sendMessage', kind: 'network' });
    await setup.notifier.tickOrganization(org, new Date());
    await failedRun(db, org, 'mail');
    setup.service.failNext({ on: 'sendMessage', kind: 'unauthorized' });
    await setup.notifier.tickOrganization(org, new Date());
    const text = await databaseText(db);
    const secret = FAKE_TELEGRAM_TOKEN.split(':')[1] as string;
    for (const haystack of [text, setup.logs.join('\n')]) {
      expect(haystack).not.toContain(FAKE_TELEGRAM_TOKEN);
      expect(haystack).not.toContain(secret);
      expect(haystack).not.toMatch(/\/bot\d+:/);
      expect(haystack).not.toMatch(new RegExp(`(^|[^0-9a-f])${FAKE_TELEGRAM_CHAT_ID}([^0-9a-f]|$)`));
    }
  });
});

describe('worker', () => {
  it('T10: con Telegram configurato il worker non legge nulla dal bot (nessun getUpdates, webhook o getMe) e crea solo la coda del controllo', async () => {
    const service = new FakeTelegram();
    const app = await NestFactory.createApplicationContext(
      WorkerModule.register({
        databaseUrl: testDb.url,
        env: {
          FIC_IMPORT_SCHEDULE: 'off',
          MAIL_IMPORT_SCHEDULE: 'off',
          CALENDAR_SYNC_SCHEDULE: 'off',
          TELEGRAM_BOT_TOKEN: FAKE_TELEGRAM_TOKEN,
          TELEGRAM_CHAT_ID: FAKE_TELEGRAM_CHAT_ID,
          PUBLIC_WEB_URL: 'https://os.example.it',
        },
        fetch: service.fetch,
      }),
      { logger: false },
    );
    await app.init();
    try {
      await new Promise((resolve) => setTimeout(resolve, 500));
    } finally {
      await app.close();
    }
    expect(service.requests.filter((r) => r.method !== 'sendMessage')).toEqual([]);
    const boss = new PgBoss({ connectionString: testDb.url, supervise: false, schedule: false, migrate: false });
    await boss.start();
    try {
      expect(await boss.getQueue(NOTIFICATION_TICK_QUEUE)).toMatchObject({ name: NOTIFICATION_TICK_QUEUE, policy: 'stately' });
      const schedules = await boss.getSchedules();
      expect(schedules.filter((s) => s.name === NOTIFICATION_TICK_QUEUE)).toMatchObject([{ cron: '* * * * *', timezone: 'Europe/Rome' }]);
      const queues = (await boss.getQueues()).map((q) => q.name);
      expect(queues.filter((name) => /telegram|update|webhook/i.test(name))).toEqual([]);
    } finally {
      await boss.stop({ graceful: false });
    }
    // Ogni azienda ha la sua dichiarazione: configurate, con il link.
    const rows = await db.select().from(schema.notificationChannel).where(and(eq(schema.notificationChannel.configured, true)));
    expect(rows.length).toBeGreaterThan(0);
  });
});

describe('compiti degli agenti (puntata 92)', () => {
  const HOSTILE = 'Titolo <b>Rossi</b> https://evil.example';
  const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

  /** Righe scritte come le lasciano il proprietario, la pianificazione del CEO e il worker (le loro strade hanno le loro prove). */
  async function raw<T>(work: (tx: Parameters<Parameters<Database['transaction']>[0]>[0]) => Promise<T>): Promise<T> {
    return db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      return work(tx);
    });
  }
  async function ownTask(org: string, user: string, agentKey: 'cto' | 'cfo' = 'cto', heartbeatEnabled = false): Promise<string> {
    const row = await createAgentTask(db, {
      organizationId: org, userId: user, now: minutesAgo(300), agentKey, title: HOSTILE, description: HOSTILE, deadline: null, maxCostEur: null,
      heartbeatEnabled, initiativeId: null, opportunityId: null, leadId: null, clientId: null,
    });
    return row.id;
  }
  const proposal = (org: string) =>
    raw(async (tx) => {
      const [row] = await tx.execute<{ id: string }>(sql`insert into agent_tasks (organization_id, origin, agent_key, title, description, status, proposed_by_report_id)
        values (${org}, 'ceo', 'cto', ${HOSTILE}, ${HOSTILE}, 'proposed', gen_random_uuid()) returning id`);
      return row?.id as string;
    });
  /** Aggiornamento completato con i controlli superati; `closure` ⇒ propone la chiusura. */
  const update = (org: string, user: string, taskId: string, at: Date, fields: { questions?: string[]; closure?: boolean }) =>
    raw(async (tx) => {
      const output = {
        summary: HOSTILE, progress: HOSTILE, nextStep: HOSTILE, questions: fields.questions ?? [], obstacles: [], suggestedStatus: fields.closure ? 'da_chiudere' : 'continua',
        suggestedStatusReason: HOSTILE, closure: fields.closure ? { results: [{ text: HOSTILE, refs: ['U1'] }], leftOpen: [] } : null, proposedEmail: null, replies: [], proposedSubtasks: [],
      };
      const [row] = await tx.execute<{ id: string }>(sql`
        insert into agent_reports (organization_id, agent_id, task_key, status, requested_by, requested_at, started_at, finished_at, input, input_hash,
          output, output_checks, model_entry_id, model_call_ids, region, forced, estimated_cost, currency, agent_task_id)
        select ${org}, a.id, 'cto.task_update', 'completed', ${user}, ${at.toISOString()}::timestamptz, ${at.toISOString()}::timestamptz, ${at.toISOString()}::timestamptz,
          '{"task": {"version": 1}}'::jsonb, ${'0'.repeat(64)}, ${JSON.stringify(output)}::jsonb, '{"passed": true, "graveErrors": [], "warnings": []}'::jsonb,
          gen_random_uuid(), array[gen_random_uuid()], 'local', false, 0, 'EUR', ${taskId}
        from agents a where a.organization_id = ${org} and a.key = 'cto' returning id`);
      return row?.id as string;
    });
  const note = (org: string, user: string, taskId: string, at: Date) => addAgentTaskNote(db, { organizationId: org, taskId, userId: user, body: 'Ecco la risposta.', now: at });
  const statuses = async (org: string) => (await noticesOf(org)).map((n) => [n.kind, n.status]).sort();

  it('una proposta, una chiusura e delle domande: un solo messaggio con testi fissi, una volta sola, solo a quella azienda', async () => {
    const { org, user } = await company();
    const other = await company();
    const proposed = await proposal(org);
    const asking = await ownTask(org, user);
    const first = await update(org, user, asking, minutesAgo(30), { questions: [HOSTILE, HOSTILE] });
    const closing = await ownTask(org, user);
    const closure = await update(org, user, closing, minutesAgo(20), { questions: [HOSTILE], closure: true });
    const setup = notifierFor(bench);
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 3, messagesCreated: 1, sent: ['COMPLETED'] });
    expect(sends(setup.service).map((m) => m.text)).toEqual([
      [
        'Iconweave OS',
        'Un compito proposto aspetta la tua decisione. https://os.example.it/compiti',
        'Una chiusura proposta aspetta la tua decisione. https://os.example.it/compiti?chiusura=true',
        'In un compito ci sono domande che aspettano una tua risposta. https://os.example.it/compiti?domande=true',
      ].join('\n'),
    ]);
    expect((await noticesOf(org)).map((n) => n.key).sort()).toEqual([`task-closure:${closure}`, `task-proposal:${proposed}`, `task-questions:${first}`].sort());
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 0, messagesCreated: 0 });
    expect(await setup.notifier.tickOrganization(other.org, new Date())).toMatchObject({ created: 0, messagesCreated: 0 });
    // Un altro aggiornamento con domande non riavvisa; dopo una risposta, domande nuove sono un giro nuovo.
    await update(org, user, asking, minutesAgo(10), { questions: [HOSTILE] });
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 0 });
    await note(org, user, asking, minutesAgo(8));
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 0 });
    const again = await update(org, user, asking, minutesAgo(5), { questions: [HOSTILE] });
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 1, messagesCreated: 1 });
    expect((await noticesOf(org)).map((n) => n.key)).toContain(`task-questions:${again}`);
    // Contro il database: titoli, domande e testi del modello non stanno negli avvisi, nei messaggi né nel registro.
    expect(JSON.stringify([await noticesOf(org), await messagesOf(org), sends(setup.service)])).not.toContain('Rossi');
  });

  it('di notte aspettano; decisi o risposti prima delle 07:00 ⇒ superati, non partono', async () => {
    const today = romeDate(new Date());
    const night = romeInstant(addDays(today, 1), 23 * 60);
    const morning = romeInstant(addDays(today, 2), 7 * 60);
    const { org, user } = await company({ settings: { quietStart: 21 * 60, quietEnd: 7 * 60 } });
    const proposed = await proposal(org);
    const kept = await proposal(org);
    const asking = await ownTask(org, user);
    await update(org, user, asking, minutesAgo(30), { questions: [HOSTILE] });
    const closing = await ownTask(org, user);
    const closure = await update(org, user, closing, minutesAgo(20), { closure: true });
    const setup = notifierFor(bench);
    expect(await setup.notifier.tickOrganization(org, night)).toMatchObject({ created: 4, messagesCreated: 0 });
    await transitionAgentTask(db, { organizationId: org, taskId: proposed, userId: user, now: new Date(), to: 'rejected', expectedVersion: 1, reason: 'No' });
    await note(org, user, asking, new Date());
    await declineAgentTaskClosure(db, { organizationId: org, taskId: closing, userId: user, reportId: closure, expectedVersion: 1, reason: 'Manca una parte', now: new Date() });
    expect(await setup.notifier.tickOrganization(org, morning)).toMatchObject({ obsolete: 3, messagesCreated: 1 });
    expect(await statuses(org)).toEqual([
      ['task_closure_pending', 'obsolete'],
      ['task_proposal_pending', 'obsolete'],
      ['task_proposal_pending', 'sent'],
      ['task_questions_open', 'obsolete'],
    ]);
    expect((await noticesOf(org)).find((n) => n.status === 'sent')?.subjectId).toBe(kept);
    expect(sends(setup.service).at(-1)?.text).toBe('Iconweave OS\nUn compito proposto aspetta la tua decisione. https://os.example.it/compiti');
  });

  it('gruppo spento ⇒ registrati come saltati, nessun messaggio', async () => {
    const { org } = await company({ settings: { agentTasks: false } });
    await proposal(org);
    const setup = notifierFor(bench);
    expect(await setup.notifier.tickOrganization(org, new Date())).toMatchObject({ created: 1, messagesCreated: 0 });
    expect(await statuses(org)).toEqual([['task_proposal_pending', 'skipped']]);
    expect(sends(setup.service)).toEqual([]);
  });

  it('battito fermo da un’ora: un avviso per episodio; ripartito ⇒ l’avviso in attesa è superato', async () => {
    const { org, user } = await company();
    const start = minutesAgo(200);
    await setAgentTaskHeartbeat(db, { organizationId: org, userId: user, now: start, expectedVersion: 0, enabled: true, interval: '15m', reason: 'Prova' });
    // Senza tetto di spesa: `BUDGET_NOT_SET`.
    const taskId = await ownTask(org, user, 'cto', true);
    const beat = (at: Date) => runAgentTaskHeartbeatTick(db, async () => undefined, { now: at });
    const after = (n: number) => new Date(start.getTime() + n * 60_000);
    await beat(after(1));
    const setup = notifierFor(bench);
    expect(await setup.notifier.tickOrganization(org, after(60))).toMatchObject({ created: 0 });
    await beat(after(61));
    expect(await setup.notifier.tickOrganization(org, after(61))).toMatchObject({ created: 1, messagesCreated: 1 });
    expect(sends(setup.service).at(-1)?.text).toBe(
      "Iconweave OS\nIl battito di un compito è fermo da almeno un'ora: riparte solo con un tuo intervento. https://os.example.it/impostazioni/battito",
    );
    await beat(after(70));
    expect(await setup.notifier.tickOrganization(org, after(70))).toMatchObject({ created: 0 });
    // Il tetto c'è, ma l'agente non ha un modello: motivo nuovo, episodio nuovo, un'altra ora prima di avvisare.
    await insertModelBudgetVersion(db, {
      organizationId: org, userId: user, version: 1, monthlyLimitEur: '10.00', dailyLimitEur: '10.00', perCallLimitEur: '5.00', usdEurRate: '0.92', alertThresholds: [], reason: 'Prova', now: after(71),
    });
    await beat(after(72));
    expect(await setup.notifier.tickOrganization(org, after(131))).toMatchObject({ created: 0 });
    // Le preferenze con il silenzio tengono fermo il secondo avviso, e intanto il proprietario mette il compito in pausa.
    await setSettings(db, org, user, { quietStart: (romeMinuteOfDay(after(132)) + 1439) % 1440, quietEnd: (romeMinuteOfDay(after(132)) + 30) % 1440 });
    expect(await setup.notifier.tickOrganization(org, after(132))).toMatchObject({ created: 1, messagesCreated: 0 });
    const keys = (await noticesOf(org)).map((n) => n.key);
    expect(new Set(keys).size).toBe(2);
    expect(new Set(keys.map((key) => key.split(':').slice(0, 2).join(':'))).size).toBe(1);
    await transitionAgentTask(db, { organizationId: org, taskId, userId: user, now: new Date(), to: 'blocked', expectedVersion: 1, reason: 'In pausa' });
    expect(await setup.notifier.tickOrganization(org, after(133))).toMatchObject({ obsolete: 1, messagesCreated: 0 });
    expect(await statuses(org)).toEqual([['task_heartbeat_stopped', 'obsolete'], ['task_heartbeat_stopped', 'sent']]);
  });

  it('battito fermo per la spesa: avvisa il tetto per chiamata troppo basso, non il tetto dell’agente a zero', async () => {
    const { org, user } = await company();
    const start = minutesAgo(200);
    const after = (n: number) => new Date(start.getTime() + n * 60_000);
    await setAgentTaskHeartbeat(db, { organizationId: org, userId: user, now: start, expectedVersion: 0, enabled: true, interval: '15m', reason: 'Prova' });
    await ownTask(org, user, 'cto', true);
    await db.execute(sql`
      with entry as (
        insert into model_catalog_entries (organization_id, key, label, route, model_id, route_config, retention, dpa,
          input_price_per_mtok, output_price_per_mtok, price_currency, prices_as_of, capabilities, version, created_by)
        values (${org}, 'voce', 'Modello', 'anthropic_bedrock', 'eu.anthropic.claude-opus-5-5', '{"awsRegion": "eu-west-1"}'::jsonb,
          'standard', true, '5', '25', 'USD', '2026-11-17', '{"structured_output": true, "max_context_tokens": 1000000}'::jsonb, 1, ${user})
        returning id)
      insert into model_assignments (organization_id, agent_id, version, primary_entry_id, effort, created_by)
      select ${org}, a.id, 1, entry.id, 'medium', ${user} from entry, agents a where a.organization_id = ${org} and a.key = 'cto'`);
    const caps = (version: number, perCallLimitEur: string) =>
      insertModelBudgetVersion(db, { organizationId: org, userId: user, version, monthlyLimitEur: '100.00', dailyLimitEur: '50.00', perCallLimitEur, usdEurRate: '0.92', alertThresholds: [], reason: 'Prova', now: start });
    await caps(1, '0.01');
    const beat = (n: number) => runAgentTaskHeartbeatTick(db, async () => undefined, { now: after(n) });
    await beat(1);
    const setup = notifierFor(bench);
    expect(await setup.notifier.tickOrganization(org, after(60))).toMatchObject({ created: 0 });
    expect(await setup.notifier.tickOrganization(org, after(61))).toMatchObject({ created: 1, messagesCreated: 1 });
    expect(sends(setup.service).map((m) => m.text)).toEqual([
      "Iconweave OS\nIl battito di un compito è fermo da almeno un'ora: riparte solo con un tuo intervento. https://os.example.it/impostazioni/battito",
    ]);
    await caps(2, '10.00');
    await insertAgentBudgetVersion(db, { organizationId: org, agentKey: 'cto', userId: user, version: 1, monthlyLimitEur: '0', reason: 'Fermo', now: start });
    await beat(62);
    expect(await setup.notifier.tickOrganization(org, after(180))).toMatchObject({ created: 0, messagesCreated: 0 });
  });

  it('arresto di emergenza: il battito salta per l’arresto, che ha già il suo avviso', async () => {
    const { org, user } = await company();
    const start = minutesAgo(200);
    await setAgentTaskHeartbeat(db, { organizationId: org, userId: user, now: start, expectedVersion: 0, enabled: true, interval: '15m', reason: 'Prova' });
    await ownTask(org, user, 'cto', true);
    await setEmergencyStop(db, { organizationId: org, userId: user, active: true, reason: 'Prova', now: new Date() });
    for (const n of [1, 90]) await runAgentTaskHeartbeatTick(db, async () => undefined, { now: new Date(start.getTime() + n * 60_000) });
    const setup = notifierFor(bench);
    await setup.notifier.tickOrganization(org, new Date());
    expect((await noticesOf(org)).map((n) => n.kind)).toEqual(['emergency_stop_activated']);
  });
});

describe('rapporti pianificati che non partono (puntata 95)', () => {
  const TASK = 'ceo.briefing' as const;
  const DAY_MS = 86_400_000;
  const later = (days: number) => new Date(Date.now() + days * DAY_MS);
  const plan = (org: string, user: string, taskKey: 'ceo.briefing' | 'cto.system_report' = TASK) =>
    insertReportScheduleVersion(db, { organizationId: org, taskKey, version: 1, enabled: true, minute: 0, weekdays: [1, 2, 3, 4, 5, 6, 7], reason: 'Briefing <b>Rossi</b>', userId: user, now: new Date(Date.now() - DAY_MS) });
  const run = (schedule: Awaited<ReturnType<typeof plan>>, at: Date) => runScheduledReportTurn(db, async () => undefined, { schedule, scheduledFor: romeDate(at), now: at });
  const caps = (org: string, user: string) =>
    insertModelBudgetVersion(db, { organizationId: org, userId: user, version: 1, monthlyLimitEur: '100.00', dailyLimitEur: '50.00', perCallLimitEur: '10.00', usdEurRate: '0.92', alertThresholds: [], reason: 'Prova', now: new Date() });

  it('più giorni con lo stesso motivo ⇒ un solo messaggio; due compiti insieme ⇒ una riga col conteggio; altra azienda isolata', async () => {
    const { org, user } = await company();
    const other = await company();
    const briefing = await plan(org, user);
    const system = await plan(org, user, 'cto.system_report');
    const setup = notifierFor(bench);
    for (const day of [0, 1, 2]) {
      for (const schedule of [briefing, system]) expect(await run(schedule, later(day))).toMatchObject({ status: 'skipped', code: 'BUDGET_NOT_SET' });
      expect(await setup.notifier.tickOrganization(org, later(day)), String(day)).toMatchObject({ created: day === 0 ? 2 : 0, messagesCreated: day === 0 ? 1 : 0 });
    }
    expect(sends(setup.service).map((m) => m.text)).toEqual([
      'Iconweave OS\n2 rapporti pianificati non sono partiti: ripartono solo con un tuo intervento. https://os.example.it/rapporti',
    ]);
    expect((await noticesOf(org)).map((n) => n.key).every((key) => /^report-skip:[0-9a-f-]{36}:BUDGET_NOT_SET$/.test(key))).toBe(true);
    expect(await setup.notifier.tickOrganization(other.org, later(2))).toMatchObject({ created: 0, messagesCreated: 0 });
  });

  it('di notte aspetta; tetto fissato e rapporto creato prima del mattino ⇒ superato, nessun messaggio', async () => {
    const today = romeDate(new Date());
    const night = romeInstant(addDays(today, 1), 23 * 60);
    const { org, user } = await company({ settings: { quietStart: 21 * 60, quietEnd: 7 * 60 } });
    const schedule = await plan(org, user);
    const setup = notifierFor(bench);
    await run(schedule, night);
    expect(await setup.notifier.tickOrganization(org, night)).toMatchObject({ created: 1, messagesCreated: 0 });
    await caps(org, user);
    expect((await run(schedule, new Date(night.getTime() + 20 * 60_000))).status).toBe('created');
    expect(await setup.notifier.tickOrganization(org, romeInstant(addDays(today, 2), 7 * 60))).toMatchObject({ obsolete: 1, messagesCreated: 0 });
    expect((await noticesOf(org)).map((n) => [n.kind, n.status])).toEqual([['agent_report_skipped', 'obsolete']]);
    expect(sends(setup.service)).toEqual([]);
  });

  it('un salto che si scioglie da solo non avvisa, né fa rinascere l’avviso quando la serie riprende', async () => {
    const { org, user } = await company();
    const schedule = await plan(org, user);
    const setup = notifierFor(bench);
    await run(schedule, later(0));
    expect(await setup.notifier.tickOrganization(org, later(0))).toMatchObject({ created: 1, messagesCreated: 1 });
    await setEmergencyStop(db, { organizationId: org, userId: user, active: true, reason: 'Prova', now: later(1) });
    expect(await run(schedule, later(1))).toMatchObject({ code: 'EMERGENCY_STOP' });
    await setup.notifier.tickOrganization(org, later(1));
    await setEmergencyStop(db, { organizationId: org, userId: user, active: false, reason: 'Prova', now: later(1) });
    expect(await run(schedule, later(2))).toMatchObject({ code: 'BUDGET_NOT_SET' });
    await setup.notifier.tickOrganization(org, later(2));
    expect((await noticesOf(org)).filter((n) => n.kind === 'agent_report_skipped').map((n) => n.status)).toEqual(['sent']);
  });

  it('gruppo dei rapporti spento ⇒ saltato; un turno di prima dell’attivazione del canale non avvisa', async () => {
    const off = await company({ settings: { agentReports: false } });
    await run(await plan(off.org, off.user), new Date());
    const setup = notifierFor(bench);
    expect(await setup.notifier.tickOrganization(off.org, new Date())).toMatchObject({ created: 1, messagesCreated: 0 });
    expect((await noticesOf(off.org)).map((n) => n.status)).toEqual(['skipped']);
    const before = await company();
    await run(await plan(before.org, before.user), new Date(Date.now() - 10 * 60_000));
    expect(await setup.notifier.tickOrganization(before.org, new Date())).toMatchObject({ created: 0 });
  });
});

describe('copia vecchia', () => {
  // Giorno futuro di riferimento: il turno è alle 03:00 di Roma.
  const day = addDays(romeDate(new Date()), 3);
  const at = (date: string, hours: number, minutes = 0) => romeInstant(date, hours * 60 + minutes);
  const COPY_TEXT = 'Iconweave OS\nBackup: una copia o una prova di ripristino non è riuscita, oppure manca una copia recente. https://os.example.it/impostazioni/backup';

  async function bed(options: { schedule?: boolean; quiet?: boolean } = {}) {
    const { org, user } = await company(options.quiet ? { settings: { quietStart: 21 * 60, quietEnd: 7 * 60, digestAt: 7 * 60 + 30 } } : {});
    let version = 0;
    const schedule = async (enabled: boolean, now: Date) => {
      version += 1;
      const row = await insertBackupSettingsVersion(db, {
        organizationId: org, userId: user, version, enabled, dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 90, reason: 'Prova', now,
      });
      return row.id;
    };
    const settingsId = options.schedule === false ? null : await schedule(true, at(addDays(day, -30), 12));
    const start = async (now: Date) => {
      const run = await insertBackupRun(db, { organizationId: org, kind: 'backup', origin: 'manual', requestedBy: user, now });
      if ('conflict' in run) throw new Error('esecuzione già attiva');
      await claimBackupRun(db, { organizationId: org, runId: run.row.id, now });
      return run.row.id;
    };
    const finish = async (runId: string, now: Date) =>
      completeBackup(db, {
        organizationId: org, runId, now, fileName: `iconweave-20260101-000000-${runId.slice(0, 8)}.iwbk`, sizeBytes: 10,
        fileSha256: 'd'.repeat(64), keyFingerprint: '0'.repeat(16), migrationsCount: 80, tablesCount: 98,
      });
    const copy = async (now: Date) => {
      const id = await start(new Date(now.getTime() - 60_000));
      await finish(id, now);
      return id;
    };
    const setup = notifierFor(bench);
    /** Giri ogni minuto da `from` per `minutes` minuti: il worker resta sveglio. */
    const awake = async (from: Date, minutes: number) => {
      for (let i = 0; i < minutes; i += 1) await setup.notifier.tickOrganization(org, new Date(from.getTime() + i * 60_000));
    };
    const notices = async () => (await noticesOf(org)).filter((n) => n.kind === 'backup_failed').map((n) => [n.key, n.status]);
    return { org, user, schedule, settingsId, start, finish, copy, setup, awake, notices, texts: () => sends(setup.service).map((m) => m.text) };
  }

  it('intorno all’ora del turno e mentre la copia è in corso: nessun avviso', async () => {
    const b = await bed();
    // la copia di ieri compie 24 ore pochi secondi prima di quella nuova
    await b.copy(new Date(at(addDays(day, -1), 3).getTime() + 5_000));
    await b.awake(at(day, 2, 58), 4);
    const running = await b.start(at(day, 3, 2));
    await b.awake(at(day, 3, 2), 3);
    await b.finish(running, at(day, 3, 5));
    await b.awake(at(day, 3, 5), 2);
    expect(await b.notices()).toEqual([]);
  });

  it('al risveglio la tolleranza riparte; se dopo un’ora di worker sveglio la copia non è partita, un avviso e uno solo', async () => {
    const b = await bed();
    const id = await b.copy(at(addDays(day, -1), 3, 1));
    await b.awake(at(addDays(day, -1), 22), 2);
    // il computer ha dormito: l'istanza del worker è la stessa, il conto riparte dalle nove
    await b.awake(at(day, 9), 60);
    expect(await b.notices()).toEqual([]);
    await b.awake(at(day, 10), 3);
    expect(await b.notices()).toEqual([[`backup-failed:${id}`, 'sent']]);
    expect(b.texts()).toEqual([COPY_TEXT]);
    // neanche il giorno dopo, con la stessa copia
    await b.awake(at(addDays(day, 1), 12), 62);
    expect(b.texts()).toHaveLength(1);
  });

  it('turno non riuscito: un avviso per l’esecuzione e uno per la copia oltre le 24 ore', async () => {
    const b = await bed();
    const id = await b.copy(at(addDays(day, -1), 3, 1));
    const failed = await b.start(at(day, 3));
    await failBackupRun(db, { organizationId: b.org, runId: failed, now: at(day, 3, 1), errorCode: 'DUMP_FAILED' });
    await b.awake(at(day, 3, 2), 2);
    // qui la copia fallita è chiesta a mano: il turno resta dovuto, quindi l'avviso sulla copia vecchia aspetta la tolleranza
    expect(await b.notices()).toEqual([[`backup-failed:${failed}`, 'sent']]);
    await b.awake(at(day, 3, 4), 60);
    expect((await b.notices()).map(([key]) => key).sort()).toEqual([`backup-failed:${failed}`, `backup-failed:${id}`].sort());
  });

  it('copia interrotta dal sonno del computer: nessun avviso per l’esecuzione (puntata 107)', async () => {
    const b = await bed();
    await b.copy(at(addDays(day, -1), 3, 1));
    const slept = await b.start(at(day, 3));
    await failBackupRun(db, { organizationId: b.org, runId: slept, now: at(day, 3, 1), errorCode: 'SYSTEM_SLEPT' });
    await b.awake(at(day, 3, 2), 2);
    expect(await b.notices()).toEqual([]);
    // un errore vero, invece, avvisa come sempre
    const failed = await b.start(at(day, 3, 5));
    await failBackupRun(db, { organizationId: b.org, runId: failed, now: at(day, 3, 6), errorCode: 'DUMP_FAILED' });
    await b.awake(at(day, 3, 7), 2);
    expect(await b.notices()).toEqual([[`backup-failed:${failed}`, 'sent']]);
  });

  it('pianificazione mai impostata: avviso oltre sette giorni esatti, una volta sola; senza copie nulla', async () => {
    const b = await bed({ schedule: false });
    await b.awake(at(day, 12), 1);
    expect(await b.notices()).toEqual([]);
    const finishedAt = at(addDays(day, -7), 12);
    const id = await b.copy(finishedAt);
    const week = new Date(finishedAt.getTime() + 7 * 86_400_000);
    await b.setup.notifier.tickOrganization(b.org, week);
    expect(await b.notices()).toEqual([]);
    await b.setup.notifier.tickOrganization(b.org, new Date(week.getTime() + 1));
    await b.setup.notifier.tickOrganization(b.org, new Date(week.getTime() + 60_000));
    expect(await b.notices()).toEqual([[`backup-failed:${id}`, 'sent']]);
    expect(b.texts()).toEqual([COPY_TEXT]);
  });

  it('pianificazione spenta ma mai una copia ⇒ nessun avviso; accesa e mai una copia ⇒ avviso sulla versione', async () => {
    const off = await bed({ schedule: false });
    await off.schedule(false, at(addDays(day, -30), 12));
    await off.awake(at(day, 12), 1);
    expect(await off.notices()).toEqual([]);
    const on = await bed();
    await on.awake(at(day, 12), 62);
    expect(await on.notices()).toEqual([[`backup-failed:${on.settingsId}`, 'sent']]);
  });

  it('maturato di notte, superato da una copia più nuova ⇒ obsolete, non parte alle 07:00', async () => {
    const b = await bed({ schedule: false, quiet: true });
    const id = await b.copy(at(addDays(day, -9), 12));
    await b.awake(at(day, 23), 1);
    expect(await b.notices()).toEqual([[`backup-failed:${id}`, 'pending']]);
    await b.copy(at(addDays(day, 1), 6));
    await b.setup.notifier.tickOrganization(b.org, at(addDays(day, 1), 7));
    expect(await b.notices()).toEqual([[`backup-failed:${id}`, 'obsolete']]);
    expect(b.texts()).toEqual([]);
  });

  it('maturato di notte, alle 07:00 la copia è in corso ⇒ aspetta; se non riesce, parte', async () => {
    const b = await bed({ schedule: false, quiet: true });
    const id = await b.copy(at(addDays(day, -9), 12));
    await b.awake(at(day, 23), 1);
    const next = addDays(day, 1);
    const running = await b.start(at(next, 6, 59));
    await b.setup.notifier.tickOrganization(b.org, at(next, 7));
    expect(await b.notices()).toEqual([[`backup-failed:${id}`, 'pending']]);
    expect(b.texts()).toEqual([]);
    await failBackupRun(db, { organizationId: b.org, runId: running, now: at(next, 7, 1), errorCode: 'DUMP_FAILED' });
    await b.setup.notifier.tickOrganization(b.org, at(next, 7, 2));
    expect((await b.notices()).map(([, status]) => status)).toEqual(['sent', 'sent']);
    expect(b.texts()).toHaveLength(1);
  });

  it('un’esecuzione non riuscita resta un fatto: la copia riuscita dopo non toglie il suo avviso in attesa', async () => {
    const b = await bed({ schedule: false, quiet: true });
    const failed = await b.start(at(day, 23));
    await failBackupRun(db, { organizationId: b.org, runId: failed, now: at(day, 23, 1), errorCode: 'DUMP_FAILED' });
    await b.awake(at(day, 23, 2), 1);
    await b.copy(at(addDays(day, 1), 6));
    await b.setup.notifier.tickOrganization(b.org, at(addDays(day, 1), 7));
    expect(await b.notices()).toEqual([[`backup-failed:${failed}`, 'sent']]);
  });

  it('altra azienda: la sua copia recente non copre la mia', async () => {
    const mine = await bed({ schedule: false });
    const id = await mine.copy(at(addDays(day, -8), 12));
    const other = await bed({ schedule: false });
    await other.copy(at(day, 11));
    await mine.awake(at(day, 12), 1);
    await other.awake(at(day, 12), 1);
    expect(await mine.notices()).toEqual([[`backup-failed:${id}`, 'sent']]);
    expect(await other.notices()).toEqual([]);
  });
});
