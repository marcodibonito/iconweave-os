import { randomUUID } from 'node:crypto';
import type {
  ListResponse,
  NotificationConnectionResponse,
  NotificationResponse,
  NotificationSettingsResponse,
  NotificationSummaryResponse,
} from '@iconweave/contracts';
import { NOTIFICATION_TICK_QUEUE } from '@iconweave/contracts';
import { declareNotificationChannel, eq, schema, sql } from '@iconweave/database';
import { changePolicy, currentPolicy, setEmergencyStop } from '@iconweave/integrations';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Notifiche Telegram via HTTP, su PostgreSQL reale: stato del collegamento dichiarato dal worker e permesso dal Governor,
// preferenze con la versione, avvisi con la situazione di consegna, riepilogo, prova accodata. L'API non conosce token né
// conversazione e non chiama Telegram: anche se l'ambiente li avesse, non compaiono in nessuna risposta.

const FAKE = { TELEGRAM_BOT_TOKEN: '123456789:AAFakeTokenForTestsOnly_abcdefghijklmn', TELEGRAM_CHAT_ID: '424242' };

let h: Harness;
let api: Api;
const saved = Object.fromEntries(Object.keys(FAKE).map((k) => [k, process.env[k]]));
const replies: string[] = [];

beforeAll(async () => {
  Object.assign(process.env, FAKE);
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function call<T>(path: string, options: Parameters<Api>[1] = {}) {
  const reply = await api<T>(path, options);
  replies.push(JSON.stringify(reply.body));
  return reply;
}

async function grantNotifier(organizationId: string, userId: string) {
  const { version } = await currentPolicy(h.db, organizationId);
  await changePolicy(h.db, {
    organizationId,
    actor: { kind: 'owner', userId },
    expectedVersion: version,
    command: {
      kind: 'grant',
      capability: {
        agentKey: 'notifier',
        operationType: 'telegram.notification.send',
        maxLevel: 'L0',
        allowedResources: ['telegram:proprietario'],
        allowedRecipients: null,
        maxCostCentsPerAction: 0,
        expiresAt: null,
      },
    },
    reason: 'Prova',
    evidence: 'Banco di prova',
    now: new Date(NOW),
  });
}

/** Avviso come lo crea il worker (in attesa). */
async function notice(organizationId: string, fields: Partial<typeof schema.notifications.$inferInsert> = {}) {
  const subject = randomUUID();
  const [row] = await h.db
    .insert(schema.notifications)
    .values({
      organizationId,
      kind: 'approval_pending',
      key: `approval:${subject}`,
      subjectId: subject,
      status: 'pending',
      maturedAt: NOW,
      dueAt: NOW,
      ...fields,
    })
    .returning();
  if (!row) throw new Error('inserimento fallito');
  return row;
}

const settingsBody = (fields: Record<string, unknown> = {}) => ({
  expectedVersion: 0,
  approvalsEnabled: true,
  uncertainEnabled: true,
  failuresEnabled: true,
  digestEnabled: true,
  quietStart: '21:00',
  quietEnd: '07:00',
  digestAt: '07:30',
  ...fields,
});

describe('sessione', () => {
  it('senza sessione ⇒ 401 su ogni indirizzo', async () => {
    for (const [path, method] of [
      ['/notifications/connection', 'GET'],
      ['/notifications/settings', 'GET'],
      ['/notifications/settings', 'PUT'],
      ['/notifications/summary', 'GET'],
      ['/notifications/test', 'POST'],
      ['/notifications', 'GET'],
      [`/notifications/${missingId()}`, 'GET'],
    ] as const) {
      expect((await api(path, { method, session: null })).status, `${method} ${path}`).toBe(401);
    }
  });
});

describe('collegamento', () => {
  it('non dichiarato ⇒ unknown; dichiarato dal worker ⇒ yes; permesso dal Governor, ammesso anche con l\'arresto', async () => {
    const before = await call<NotificationConnectionResponse>('/notifications/connection');
    expect(before.body).toEqual({
      resource: 'telegram:proprietario',
      agentKey: 'notifier',
      configured: 'unknown',
      linkConfigured: null,
      declaredAt: null,
      activeSince: null,
      permission: { operationType: 'telegram.notification.send', allowed: false, ruleCode: 'CAPABILITY_MISSING', reason: expect.any(String) },
      reconfigureRequired: false,
      reconfigureCode: null,
      reconfigureAt: null,
      lastSentAt: null,
      emergencyStopActive: false,
    });
    await declareNotificationChannel(h.db, { organizationId: h.organizationA, configured: false, linkConfigured: false, now: new Date(NOW) });
    expect((await call<NotificationConnectionResponse>('/notifications/connection')).body).toMatchObject({ configured: 'no', linkConfigured: false, activeSince: null });
    await declareNotificationChannel(h.db, { organizationId: h.organizationA, configured: true, linkConfigured: true, now: new Date(NOW) });
    await grantNotifier(h.organizationA, h.userA);
    await setEmergencyStop(h.db, { organizationId: h.organizationA, userId: h.userA, active: true, reason: 'Prova', now: new Date(NOW) });
    try {
      const after = await call<NotificationConnectionResponse>('/notifications/connection');
      expect(after.body).toMatchObject({
        configured: 'yes',
        linkConfigured: true,
        declaredAt: NOW,
        activeSince: NOW,
        permission: { allowed: true },
        emergencyStopActive: true,
      });
    } finally {
      await setEmergencyStop(h.db, { organizationId: h.organizationA, userId: h.userA, active: false, reason: 'Fine', now: new Date(NOW) });
    }
    expect((await call<NotificationConnectionResponse>('/notifications/connection')).body.permission).toMatchObject({ allowed: true });
    // L'altra azienda non vede la dichiarazione della prima.
    expect((await call<NotificationConnectionResponse>('/notifications/connection', { session: h.sessionB })).body).toMatchObject({ configured: 'unknown' });
  });
});

describe('preferenze', () => {
  it('valori predefiniti (versione 0), salvataggio con la versione, conflitto 409, riepilogo nel silenzio 422 accanto al campo', async () => {
    const initial = await call<NotificationSettingsResponse>('/notifications/settings', { session: h.sessionB });
    expect(initial.body).toEqual({
      version: 0,
      isDefault: true,
      approvalsEnabled: true,
      uncertainEnabled: true,
      failuresEnabled: true,
      digestEnabled: true,
      modelBudgetEnabled: true,
      agentReportsEnabled: true,
      modelOverridesEnabled: true,
      backupsEnabled: true,
      agentTasksEnabled: true,
      quietStart: '21:00',
      quietEnd: '07:00',
      digestAt: '07:30',
      timeZone: 'Europe/Rome',
      updatedAt: null,
    });
    const saved = await call<NotificationSettingsResponse>('/notifications/settings', {
      method: 'PUT',
      session: h.sessionB,
      body: settingsBody({ failuresEnabled: false, quietStart: '22:30' }),
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ version: 1, isDefault: false, failuresEnabled: false, quietStart: '22:30', updatedAt: NOW });
    const stale = await call('/notifications/settings', { method: 'PUT', session: h.sessionB, body: settingsBody() });
    expect(stale).toMatchObject({ status: 409, body: { code: 'NOTIFICATION_SETTINGS_VERSION_CONFLICT', field: 'expectedVersion' } });
    const quiet = await call('/notifications/settings', { method: 'PUT', session: h.sessionB, body: settingsBody({ expectedVersion: 1, digestAt: '06:30' }) });
    expect(quiet).toMatchObject({ status: 422, body: { code: 'DATA_INVALID', field: 'digestAt' } });
    for (const body of [settingsBody({ expectedVersion: 1, quietStart: '24:00' }), settingsBody({ expectedVersion: 1, chatId: '1' }), { expectedVersion: 1 }]) {
      expect((await api('/notifications/settings', { method: 'PUT', session: h.sessionB, body })).status).toBe(400);
    }
    expect((await call<NotificationSettingsResponse>('/notifications/settings', { session: h.sessionB })).body.version).toBe(1);
    // Avvisi del tetto di spesa: si spengono col campo; un corpo che non lo porta lascia il valore salvato.
    const off = await call<NotificationSettingsResponse>('/notifications/settings', {
      method: 'PUT',
      session: h.sessionB,
      body: settingsBody({ expectedVersion: 1, failuresEnabled: false, quietStart: '22:30', modelBudgetEnabled: false }),
    });
    expect(off.body).toMatchObject({ version: 2, modelBudgetEnabled: false });
    const kept = await call<NotificationSettingsResponse>('/notifications/settings', {
      method: 'PUT',
      session: h.sessionB,
      body: settingsBody({ expectedVersion: 2, failuresEnabled: false, quietStart: '22:30' }),
    });
    expect(kept.body).toMatchObject({ version: 3, modelBudgetEnabled: false });
    expect((await api('/notifications/settings', { method: 'PUT', session: h.sessionB, body: settingsBody({ expectedVersion: 3, modelBudgetEnabled: 'no' }) })).status).toBe(400);
    // Avvisi dei rapporti pianificati: stessa regola, indipendente dal tetto.
    const reportsOff = await call<NotificationSettingsResponse>('/notifications/settings', {
      method: 'PUT',
      session: h.sessionB,
      body: settingsBody({ expectedVersion: 3, failuresEnabled: false, quietStart: '22:30', agentReportsEnabled: false }),
    });
    expect(reportsOff.body).toMatchObject({ version: 4, agentReportsEnabled: false, modelBudgetEnabled: false });
    const reportsKept = await call<NotificationSettingsResponse>('/notifications/settings', {
      method: 'PUT',
      session: h.sessionB,
      body: settingsBody({ expectedVersion: 4, failuresEnabled: false, quietStart: '22:30', modelBudgetEnabled: true }),
    });
    expect(reportsKept.body).toMatchObject({ version: 5, agentReportsEnabled: false, modelBudgetEnabled: true });
    // Avvisi delle forzature dei modelli in scadenza: stessa regola, indipendente dagli altri due.
    const overridesOff = await call<NotificationSettingsResponse>('/notifications/settings', {
      method: 'PUT',
      session: h.sessionB,
      body: settingsBody({ expectedVersion: 5, failuresEnabled: false, quietStart: '22:30', modelOverridesEnabled: false }),
    });
    expect(overridesOff.body).toMatchObject({ version: 6, modelOverridesEnabled: false, agentReportsEnabled: false, modelBudgetEnabled: true });
    const overridesKept = await call<NotificationSettingsResponse>('/notifications/settings', {
      method: 'PUT',
      session: h.sessionB,
      body: settingsBody({ expectedVersion: 6, failuresEnabled: false, quietStart: '22:30', agentReportsEnabled: true }),
    });
    expect(overridesKept.body).toMatchObject({ version: 7, modelOverridesEnabled: false, agentReportsEnabled: true });
    expect(
      (await api('/notifications/settings', { method: 'PUT', session: h.sessionB, body: settingsBody({ expectedVersion: 7, modelOverridesEnabled: 'no' }) })).status,
    ).toBe(400);
    const stale6 = await call('/notifications/settings', {
      method: 'PUT',
      session: h.sessionB,
      body: settingsBody({ expectedVersion: 6, modelOverridesEnabled: true }),
    });
    expect(stale6).toMatchObject({ status: 409, body: { code: 'NOTIFICATION_SETTINGS_VERSION_CONFLICT', field: 'expectedVersion' } });
    // T12 · Avvisi dei backup (migrazione 0062): stessa regola, indipendente dagli altri.
    const backupsOff = await call<NotificationSettingsResponse>('/notifications/settings', {
      method: 'PUT',
      session: h.sessionB,
      body: settingsBody({ expectedVersion: 7, failuresEnabled: false, quietStart: '22:30', backupsEnabled: false }),
    });
    expect(backupsOff.body).toMatchObject({ version: 8, backupsEnabled: false, modelOverridesEnabled: false });
    const backupsKept = await call<NotificationSettingsResponse>('/notifications/settings', {
      method: 'PUT',
      session: h.sessionB,
      body: settingsBody({ expectedVersion: 8, failuresEnabled: false, quietStart: '22:30', modelOverridesEnabled: true }),
    });
    expect(backupsKept.body).toMatchObject({ version: 9, backupsEnabled: false, modelOverridesEnabled: true });
    // Avvisi dei compiti degli agenti (migrazione 0075): stessa regola, indipendente dagli altri.
    const tasksOff = await call<NotificationSettingsResponse>('/notifications/settings', {
      method: 'PUT',
      session: h.sessionB,
      body: settingsBody({ expectedVersion: 9, failuresEnabled: false, quietStart: '22:30', agentTasksEnabled: false }),
    });
    expect(tasksOff.body).toMatchObject({ version: 10, agentTasksEnabled: false, backupsEnabled: false, modelOverridesEnabled: true });
    const tasksKept = await call<NotificationSettingsResponse>('/notifications/settings', {
      method: 'PUT',
      session: h.sessionB,
      body: settingsBody({ expectedVersion: 10, failuresEnabled: false, quietStart: '22:30', backupsEnabled: true }),
    });
    expect(tasksKept.body).toMatchObject({ version: 11, agentTasksEnabled: false, backupsEnabled: true });
    expect((await api('/notifications/settings', { method: 'PUT', session: h.sessionB, body: settingsBody({ expectedVersion: 11, agentTasksEnabled: 'no' }) })).status).toBe(400);
    for (const kind of ['task_proposal_pending', 'task_closure_pending', 'task_questions_open', 'task_heartbeat_stopped', 'agent_report_skipped', 'connection_refused', 'connection_restored']) {
      expect((await api(`/notifications?kind=${kind}`)).status, kind).toBe(200);
    }
    // L'altra azienda resta ai valori predefiniti.
    expect((await call<NotificationSettingsResponse>('/notifications/settings')).body).toMatchObject({ version: 0, isDefault: true });
  });

  it('il nuovo silenzio sposta quando sono dovuti gli avvisi in attesa', async () => {
    // Maturato alle 22:00 di Roma ⇒ dovuto alle 07:00; con il silenzio che finisce alle 06:00 diventa dovuto alle 06:00.
    const maturedAt = '2026-11-13T21:00:00.000Z';
    const waiting = await notice(h.organizationA, { maturedAt, dueAt: '2026-11-14T06:00:00.000Z' });
    const current = await call<NotificationSettingsResponse>('/notifications/settings');
    const reply = await call<NotificationSettingsResponse>('/notifications/settings', {
      method: 'PUT',
      body: settingsBody({ expectedVersion: current.body.version, quietEnd: '06:00' }),
    });
    expect(reply.status).toBe(200);
    const [row] = await h.db.select().from(schema.notifications).where(eq(schema.notifications.id, waiting.id));
    expect(new Date(row?.dueAt as string).toISOString()).toBe('2026-11-14T05:00:00.000Z');
    await call('/notifications/settings', { method: 'PUT', body: settingsBody({ expectedVersion: reply.body.version }) });
  });
});

describe('avvisi', () => {
  it('elenco con filtri e situazione di consegna calcolata; scheda; isolamento', async () => {
    const due = await notice(h.organizationA);
    const later = await notice(h.organizationA, { dueAt: '2026-11-13T09:00:00.000Z' });
    const run = randomUUID();
    const retry = await notice(h.organizationA, { kind: 'import_failed', key: `import-failed:${run}`, subjectId: run, dueAt: '2026-11-13T08:01:00.000Z' });
    // Come dopo un 429: un tentativo fallito, prossimo tentativo fra un minuto.
    await h.db.update(schema.notifications).set({ attempts: 1, lastErrorCode: 'RATE_LIMITED' }).where(eq(schema.notifications.id, retry.id));
    const skipped = await notice(h.organizationA, { status: 'skipped', finishedAt: NOW });
    const list = await call<ListResponse<NotificationResponse>>('/notifications?limit=100');
    const byId = new Map(list.body.items.map((item) => [item.id, item]));
    expect(byId.get(due.id)).toMatchObject({
      kind: 'approval_pending',
      group: 'approvals',
      status: 'pending',
      delivery: 'due',
      linkPath: '/approvazioni',
      maturedAt: NOW,
      dueAt: NOW,
      attempts: 0,
      blockedCode: null,
      digest: null,
      message: null,
    });
    expect(byId.get(later.id)?.delivery).toBe('scheduled');
    expect(byId.get(retry.id)).toMatchObject({ delivery: 'waiting_retry', group: 'failures', linkPath: '/fatture/importazioni', lastErrorCode: 'RATE_LIMITED' });
    expect(byId.get(skipped.id)).toMatchObject({ status: 'skipped', delivery: 'skipped' });

    const filtered = await call<ListResponse<NotificationResponse>>('/notifications?status=skipped');
    expect(filtered.body.items.map((item) => item.id)).toEqual([skipped.id]);
    expect((await call<ListResponse<NotificationResponse>>('/notifications?kind=import_failed')).body.total).toBe(1);
    // Il tipo nuovo delle forzature in scadenza è un filtro ammesso (nessun avviso di questo tipo qui).
    expect(await call<ListResponse<NotificationResponse>>('/notifications?kind=model_override_expiring')).toMatchObject({ status: 200, body: { total: 0 } });
    for (const query of ['kind=altro', 'status=letto', 'limit=1001', 'chatId=1']) {
      expect((await api(`/notifications?${query}`)).status, query).toBe(400);
    }

    // Di notte (22:00 a Roma) l'avviso dovuto aspetta il silenzio.
    await h.setNow('2026-11-13T21:00:00.000Z');
    try {
      expect((await call<NotificationResponse>(`/notifications/${due.id}`)).body.delivery).toBe('quiet_hours');
    } finally {
      await h.resetNow();
    }
    expect((await call<NotificationResponse>(`/notifications/${due.id}`)).body.delivery).toBe('due');

    const other = await notice(h.organizationB);
    expect((await call<ListResponse<NotificationResponse>>('/notifications?limit=100')).body.items.map((i) => i.id)).not.toContain(other.id);
    for (const id of [other.id, missingId(), 'abc']) expect((await api(`/notifications/${id}`)).status).toBe(404);
    // Per l'azienda B (canale mai dichiarato) l'avviso è «non configurato».
    expect((await call<NotificationResponse>(`/notifications/${other.id}`, { session: h.sessionB })).body.delivery).toBe('not_configured');
  });

  it('permesso tolto o bot da riconfigurare ⇒ gli avvisi in attesa risultano fermi, con il riepilogo che li conta', async () => {
    const summary = await call<NotificationSummaryResponse>('/notifications/summary');
    expect(summary.body).toMatchObject({ blocked: 0, uncertain: 0, failedRecent: 0, reconfigureRequired: false, lastSentAt: null });
    const waiting = summary.body.waiting;
    expect(waiting).toBeGreaterThan(0);

    await h.db.update(schema.notificationChannel).set({ reconfigureCode: 'BOT_BLOCKED', reconfigureAt: NOW }).where(eq(schema.notificationChannel.organizationId, h.organizationA));
    const blocked = await call<NotificationSummaryResponse>('/notifications/summary');
    expect(blocked.body).toMatchObject({ waiting, reconfigureRequired: true });
    expect(blocked.body.blocked).toBe(waiting);
    const items = (await call<ListResponse<NotificationResponse>>('/notifications?status=pending&limit=100')).body.items;
    expect(items.every((item) => item.delivery === 'reconfigure')).toBe(true);
    expect((await call<NotificationConnectionResponse>('/notifications/connection')).body).toMatchObject({ reconfigureRequired: true, reconfigureCode: 'BOT_BLOCKED', reconfigureAt: NOW });
    await declareNotificationChannel(h.db, { organizationId: h.organizationA, configured: true, linkConfigured: true, now: new Date(NOW) });

    const { version } = await currentPolicy(h.db, h.organizationA);
    await changePolicy(h.db, {
      organizationId: h.organizationA,
      actor: { kind: 'owner', userId: h.userA },
      expectedVersion: version,
      command: { kind: 'revoke', agentKey: 'notifier', operationType: 'telegram.notification.send' },
      reason: 'Prova',
      evidence: 'Banco di prova',
      now: new Date(NOW),
    });
    const denied = (await call<ListResponse<NotificationResponse>>('/notifications?status=pending&limit=100')).body.items;
    expect(denied.every((item) => item.delivery === 'permission_missing')).toBe(true);
    expect((await call<NotificationSummaryResponse>('/notifications/summary')).body.blocked).toBe(waiting);
    await grantNotifier(h.organizationA, h.userA);
    expect((await call<NotificationSummaryResponse>('/notifications/summary')).body.blocked).toBe(0);
  });
});

describe('avviso di prova', () => {
  it('non configurato ⇒ 409; configurato ⇒ 202 con il giro accodato nella stessa transazione; una seconda prova in attesa ⇒ 409', async () => {
    const refused = await call('/notifications/test', { method: 'POST', session: h.sessionB });
    expect(refused).toMatchObject({ status: 409, body: { code: 'NOTIFICATIONS_NOT_CONFIGURED' } });
    expect((await api('/notifications/test', { method: 'POST', body: { text: 'ciao' } })).status).toBe(400);

    await h.setNow('2026-11-13T22:30:00.000Z'); // 23:30 a Roma: la prova parte lo stesso
    try {
      const created = await call<NotificationResponse>('/notifications/test', { method: 'POST' });
      expect(created.status).toBe(202);
      expect(created.body).toMatchObject({
        kind: 'test',
        group: null,
        status: 'pending',
        delivery: 'due',
        linkPath: '/impostazioni',
        requestedBy: h.userA,
        maturedAt: '2026-11-13T22:30:00.000Z',
      });
      const jobs = await h.db.execute<{ data: unknown }>(sql`select data from pgboss.job where name = ${NOTIFICATION_TICK_QUEUE}`);
      expect(jobs.map((job) => job.data)).toEqual([{}]);
      const again = await call('/notifications/test', { method: 'POST', body: {} });
      expect(again).toMatchObject({ status: 409, body: { code: 'NOTIFICATION_TEST_PENDING' } });
    } finally {
      await h.resetNow();
    }
  });
});

describe('segreti', () => {
  it('token e conversazione dell\'ambiente non compaiono in nessuna risposta', () => {
    const all = replies.join('\n');
    expect(all).not.toContain(FAKE.TELEGRAM_BOT_TOKEN);
    expect(all).not.toContain(FAKE.TELEGRAM_BOT_TOKEN.split(':')[1] as string);
    expect(all).not.toMatch(/(^|[^0-9a-f])424242([^0-9a-f]|$)/);
  });
});
