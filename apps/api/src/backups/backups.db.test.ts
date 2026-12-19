import {
  BACKUP_RUN_QUEUE,
  type BackupRunDetailResponse,
  type BackupRunListResponse,
  type BackupRunResponse,
  type BackupSettingsResponse,
  type BackupSettingsVersionListResponse,
  type BackupSummaryResponse,
  type ErrorResponse,
} from '@iconweave/contracts';
import { BACKUP_RESTORE_CHECK_CODES } from '@iconweave/core';
import {
  and,
  claimBackupRun,
  completeBackup,
  declareBackupStatus,
  eq,
  failBackupRun,
  finishRestoreTest,
  insertBackupRun,
  latestBackupSettings,
  markBackupFilesRemoved,
  registerWorkerInstance,
  schema,
  sql,
} from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, NOW, missingId, startHarness } from '../testing/crm-harness.js';

// T12 · Backup cifrati e prova di ripristino via HTTP su PostgreSQL reale (migrazione 0062): stato dichiarato dal
// worker, «Copia adesso» e «Prova il ripristino» con la riga e il lavoro pg-boss nella stessa transazione (202), una sola
// esecuzione alla volta (409 `BACKUP_RUN_PENDING`), non configurato ⇒ 409 `BACKUP_NOT_CONFIGURED`, copia non provabile ⇒
// 409 `BACKUP_NOT_RESTORABLE`, impostazioni a versioni con compare-and-set e audit, riepilogo con RPO e RTO e la copia
// detta non esterna, isolamento tra aziende (404), 401 senza sessione.

let h: Harness;
let api: Api;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

type Reply<T> = T & ErrorResponse;
const now = () => new Date(NOW);
const FINGERPRINT = '0123456789abcdef';

async function configure(organizationId: string, issues: Array<'KEY_MISSING' | 'DIR_MISSING'> = []) {
  await declareBackupStatus(h.db, { organizationId, issues, keyFingerprint: issues.length ? null : FINGERPRINT, now: now() });
}

async function jobs() {
  // la tabella di pg-boss nasce al primo invio
  const [exists] = await h.db.execute<{ present: boolean }>(sql`select to_regclass('pgboss.job') is not null as present`);
  if (!exists?.present) return [];
  return h.db.execute<{ data: { organizationId: string; runId: string } }>(sql`select data from pgboss.job where name = ${BACKUP_RUN_QUEUE}`);
}

/** Porta a termine una copia (come farebbe il worker) con un nome di file valido. */
async function completeRun(organizationId: string, runId: string, minutes = 5) {
  const start = now();
  expect(await claimBackupRun(h.db, { organizationId, runId, now: start })).toBeTruthy();
  const end = new Date(start.getTime() + minutes * 60_000);
  expect(
    await completeBackup(h.db, {
      organizationId,
      runId,
      now: end,
      fileName: `iconweave-20261113-080000-${runId.slice(0, 8)}.iwbk`,
      sizeBytes: 123_456,
      fileSha256: 'a'.repeat(64),
      keyFingerprint: FINGERPRINT,
      migrationsCount: 63,
      tablesCount: 88,
    }),
  ).toBe(true);
}


describe('T12 · backup: accesso e stato', () => {
  it('senza sessione ⇒ 401 su ogni rotta', async () => {
    for (const [path, method] of [
      ['/backups', 'GET'],
      ['/backups/summary', 'GET'],
      ['/backups/settings', 'GET'],
      ['/backups/settings/versions', 'GET'],
      ['/backups', 'POST'],
      [`/backups/${missingId()}`, 'GET'],
      [`/backups/${missingId()}/restore-test`, 'POST'],
    ] as const) {
      expect((await api(path, { method, session: null, ...(method === 'POST' ? { body: {} } : {}) })).status).toBe(401);
    }
    expect((await api('/backups/settings', { method: 'PUT', body: {}, session: null })).status).toBe(401);
  });

  it('prima della dichiarazione del worker: stato «non ancora noto», copia spenta, nessuna impostazione applicata', async () => {
    const summary = await api<Reply<BackupSummaryResponse>>('/backups/summary');
    expect(summary.status).toBe(200);
    expect(summary.body).toMatchObject({
      connection: { configured: null, issues: [], keyFingerprint: null, declaredAt: null },
      external: false,
      rpoHours: 24,
      rtoHours: 8,
      lastBackup: null,
      lastRestoreTest: null,
      lastRestorePassed: null,
      active: null,
      nextBackupAt: null,
      backupAllowed: false,
      backupBlockedBy: 'NOT_CONFIGURED',
      settings: { version: 0, current: null, proposed: { dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7 } },
    });
    expect(summary.body.attention).toEqual(['NOT_CONFIGURED', 'NO_BACKUP', 'RESTORE_TEST_NOT_RECENT']);
    const create = await api<Reply<BackupRunResponse>>('/backups', { method: 'POST', body: {} });
    expect(create.status).toBe(409);
    expect(create.body).toMatchObject({ code: 'BACKUP_NOT_CONFIGURED' });
    expect(await jobs()).toHaveLength(0);
  });

  it('configurazione incompleta dichiarata ⇒ 409 BACKUP_NOT_CONFIGURED con i problemi (solo codici)', async () => {
    await configure(h.organizationA, ['KEY_MISSING', 'DIR_MISSING']);
    const summary = await api<Reply<BackupSummaryResponse>>('/backups/summary');
    expect(summary.body.connection).toMatchObject({ configured: false, issues: ['KEY_MISSING', 'DIR_MISSING'] });
    const create = await api<Reply<BackupRunResponse & { issues: string[] }>>('/backups', { method: 'POST', body: {} });
    expect(create.status).toBe(409);
    expect(create.body).toMatchObject({ code: 'BACKUP_NOT_CONFIGURED', issues: ['KEY_MISSING', 'DIR_MISSING'] });
  });
});

describe('T12 · backup: copia adesso e prova del ripristino', () => {
  let backupId = '';

  it('«Copia adesso»: 202, riga in coda e lavoro nella stessa transazione; una seconda ⇒ 409 BACKUP_RUN_PENDING', async () => {
    await configure(h.organizationA);
    const corpo = await api('/backups', { method: 'POST', body: { extra: true } });
    expect(corpo.status).toBe(400);
    const create = await api<Reply<BackupRunResponse>>('/backups', { method: 'POST', body: {} });
    expect(create.status).toBe(202);
    expect(create.body).toMatchObject({ kind: 'backup', origin: 'manual', status: 'queued', queuedAt: NOW, fileName: null, passed: null });
    backupId = create.body.id;
    const queued = await jobs();
    expect(queued.map((j) => j.data)).toContainEqual({ organizationId: h.organizationA, runId: backupId });
    const again = await api<Reply<BackupRunResponse & { runId: string }>>('/backups', { method: 'POST', body: {} });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'BACKUP_RUN_PENDING', runId: backupId });
    const summary = await api<Reply<BackupSummaryResponse>>('/backups/summary');
    expect(summary.body).toMatchObject({ backupAllowed: false, backupBlockedBy: 'RUN_PENDING', active: { id: backupId } });
  });

  it('una sola esecuzione per tutto il database: B è bloccata, ma non vede la riga di A', async () => {
    await configure(h.organizationB);
    const reply = await api<Reply<BackupRunResponse>>('/backups', { method: 'POST', body: {}, session: h.sessionB });
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'BACKUP_RUN_PENDING' });
    expect((reply.body as { runId?: string }).runId).toBe(backupId);
    const summary = await api<Reply<BackupSummaryResponse>>('/backups/summary', { session: h.sessionB });
    expect(summary.body).toMatchObject({ active: null, backupBlockedBy: 'RUN_PENDING' });
    expect((await api(`/backups/${backupId}`, { session: h.sessionB })).status).toBe(404);
    expect((await api(`/backups/${backupId}/restore-test`, { method: 'POST', body: {}, session: h.sessionB })).status).toBe(404);
  });

  it('copia non ancora riuscita ⇒ 409 BACKUP_NOT_RESTORABLE; id non valido o inesistente ⇒ 404', async () => {
    const reply = await api<Reply<BackupRunResponse & { reason: string }>>(`/backups/${backupId}/restore-test`, { method: 'POST', body: {} });
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'BACKUP_NOT_RESTORABLE', reason: 'NOT_COMPLETED' });
    expect((await api('/backups/non-un-id')).status).toBe(404);
    expect((await api(`/backups/${missingId()}`)).status).toBe(404);
    expect((await api('/backups/non-un-id/restore-test', { method: 'POST', body: {} })).status).toBe(404);
  });

  it('copia riuscita: scheda con il file e «Prova il ripristino» ammessa; 202 con la sorgente e il lavoro', async () => {
    await completeRun(h.organizationA, backupId);
    const detail = await api<Reply<BackupRunDetailResponse>>(`/backups/${backupId}`);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      status: 'completed',
      durationMs: 300_000,
      sizeBytes: 123_456,
      fileSha256: 'a'.repeat(64),
      keyFingerprint: FINGERPRINT,
      migrationsCount: 63,
      tablesCount: 88,
      restoreTests: [],
      restoreTestAllowed: true,
      restoreTestBlockedBy: null,
    });
    const test = await api<Reply<BackupRunResponse>>(`/backups/${backupId}/restore-test`, { method: 'POST', body: {} });
    expect(test.status).toBe(202);
    expect(test.body).toMatchObject({ kind: 'restore_test', origin: 'manual', status: 'queued', sourceBackupId: backupId });
    expect((await jobs()).map((j) => j.data)).toContainEqual({ organizationId: h.organizationA, runId: test.body.id });
    const blocked = await api<Reply<BackupRunDetailResponse>>(`/backups/${backupId}`);
    expect(blocked.body).toMatchObject({ restoreTestAllowed: false, restoreTestBlockedBy: 'RUN_PENDING' });
    // la prova finisce con tutti i controlli superati
    expect(await claimBackupRun(h.db, { organizationId: h.organizationA, runId: test.body.id, now: new Date('2026-11-13T08:10:00.000Z') })).toBeTruthy();
    const checks = BACKUP_RESTORE_CHECK_CODES.map((code) => ({ code, ok: true, expected: null, found: null }));
    expect(await finishRestoreTest(h.db, { organizationId: h.organizationA, runId: test.body.id, now: new Date('2026-11-13T08:20:00.000Z'), checks })).toBe(true);
    const tested = await api<Reply<BackupRunDetailResponse>>(`/backups/${test.body.id}`);
    expect(tested.body).toMatchObject({ status: 'completed', passed: true, sourceBackup: { id: backupId }, restoreTestAllowed: false, restoreTestBlockedBy: 'NOT_A_BACKUP' });
    expect((await api<Reply<BackupRunDetailResponse>>(`/backups/${backupId}`)).body.restoreTests.map((r) => r.id)).toEqual([test.body.id]);
    const summary = await api<Reply<BackupSummaryResponse>>('/backups/summary');
    expect(summary.body).toMatchObject({
      connection: { configured: true, keyFingerprint: FINGERPRINT },
      external: false,
      lastBackup: { id: backupId, ageHours: 0, withinRpo: true },
      lastRestoreTest: { id: test.body.id, withinRto: true },
      lastRestorePassed: { id: test.body.id, ageDays: 0 },
      lastFailed: null,
      backupAllowed: true,
      attention: [],
    });
  });

  it('file tolto dalla rotazione ⇒ 409 BACKUP_NOT_RESTORABLE FILE_REMOVED; prova fallita ⇒ ultima fallita nel riepilogo', async () => {
    const second = await api<Reply<BackupRunResponse>>('/backups', { method: 'POST', body: {} });
    expect(second.status).toBe(202);
    await claimBackupRun(h.db, { organizationId: h.organizationA, runId: second.body.id, now: now() });
    await failBackupRun(h.db, { organizationId: h.organizationA, runId: second.body.id, now: new Date('2026-11-13T08:30:00.000Z'), errorCode: 'DUMP_FAILED' });
    const summary = await api<Reply<BackupSummaryResponse>>('/backups/summary');
    expect(summary.body.lastFailed).toMatchObject({ id: second.body.id, errorCode: 'DUMP_FAILED' });
    expect(summary.body.attention).toContain('LAST_RUN_FAILED');
    const failed = await api<Reply<BackupRunResponse & { reason: string }>>(`/backups/${second.body.id}/restore-test`, { method: 'POST', body: {} });
    expect(failed.body).toMatchObject({ code: 'BACKUP_NOT_RESTORABLE', reason: 'NOT_COMPLETED' });
    const [row] = await h.db.select().from(schema.backupRuns).where(eq(schema.backupRuns.id, backupId));
    await markBackupFilesRemoved(h.db, { fileNames: [row?.fileName as string], now: now() });
    const removed = await api<Reply<BackupRunResponse & { reason: string }>>(`/backups/${backupId}/restore-test`, { method: 'POST', body: {} });
    expect(removed.status).toBe(409);
    expect(removed.body).toMatchObject({ code: 'BACKUP_NOT_RESTORABLE', reason: 'FILE_REMOVED' });
    expect((await api<Reply<BackupRunDetailResponse>>(`/backups/${backupId}`)).body).toMatchObject({ restoreTestBlockedBy: 'FILE_REMOVED' });
  });

  it('elenco a pagine con i filtri per tipo e stato; filtro non valido ⇒ 400', async () => {
    const all = await api<Reply<BackupRunListResponse>>('/backups');
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(3);
    expect((await api<Reply<BackupRunListResponse>>('/backups?kind=restore_test')).body.items.map((r) => r.kind)).toEqual(['restore_test']);
    expect((await api<Reply<BackupRunListResponse>>('/backups?status=failed')).body.total).toBe(1);
    expect((await api<Reply<BackupRunListResponse>>('/backups?limit=1&offset=1')).body.items).toHaveLength(1);
    expect((await api('/backups?kind=altro')).status).toBe(400);
    expect((await api<Reply<BackupRunListResponse>>('/backups', { session: h.sessionB })).body.total).toBe(0);
  });
});

describe('T12 · backup: impostazioni a versioni', () => {
  const put = (body: unknown, session?: string) =>
    api<Reply<BackupSettingsResponse>>('/backups/settings', { method: 'PUT', body, ...(session ? { session } : {}) });
  const audits = () =>
    h.db
      .select()
      .from(schema.auditEvents)
      .where(and(eq(schema.auditEvents.organizationId, h.organizationA), eq(schema.auditEvents.kind, 'backup_settings_changed')));
  const base = { expectedVersion: 0, enabled: true, dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7, reason: 'Valori proposti, approvati' };

  it('nessun valore applicato da solo: versione 0 con i valori proposti a parte', async () => {
    const reply = await api<Reply<BackupSettingsResponse>>('/backups/settings');
    expect(reply.body).toEqual({ version: 0, current: null, proposed: { dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7 } });
  });

  it('forma ⇒ 400 col campo; coerenza ⇒ 422 BACKUP_SETTINGS_INVALID col campo; nulla cambia', async () => {
    expect((await put({ ...base, dailyTime: '3:00' })).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'dailyTime' });
    expect((await put({ ...base, keepCount: 0 })).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'keepCount' });
    expect((await put({ ...base, restoreTestEveryDays: 91 })).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'restoreTestEveryDays' });
    expect((await put({ ...base, extra: 1 })).status).toBe(400);
    const late = await put({ ...base, dailyTime: '24:00' });
    expect([400, 422]).toContain(late.status);
    expect(late.body.field).toBe('dailyTime');
    expect((await api<Reply<BackupSettingsResponse>>('/backups/settings')).body.version).toBe(0);
    expect(await audits()).toHaveLength(0);
  });

  it('prima versione con audit del proprietario; versione sbagliata ⇒ 409; concorrenti ⇒ una sola vince', async () => {
    const first = await put(base);
    expect(first.status).toBe(200);
    expect(first.body.current).toMatchObject({ version: 1, enabled: true, dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7, createdBy: h.userA });
    const events = await audits();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actorKind: 'owner', actorUserId: h.userA, reason: 'Valori proposti, approvati' });
    expect(events[0]?.details).toMatchObject({ version: 1, before: null, after: { enabled: true, dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7 } });
    const stale = await put(base);
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: 'BACKUP_SETTINGS_VERSION_CONFLICT', field: 'expectedVersion' });
    const body = { ...base, expectedVersion: 1, keepCount: 30, reason: undefined };
    const replies = await Promise.all([put(body), put({ ...body, keepCount: 20 })]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    const versions = await api<Reply<BackupSettingsVersionListResponse>>('/backups/settings/versions');
    expect(versions.body.total).toBe(2);
    expect(versions.body.items.map((v) => v.version)).toEqual([2, 1]);
    expect(await audits()).toHaveLength(2);
    const summary = await api<Reply<BackupSummaryResponse>>('/backups/summary');
    expect(summary.body.settings.version).toBe(2);
    expect(summary.body.nextBackupAt).toBe('2026-11-14T02:00:00.000Z');
  });

  it("isolamento: B parte da zero e non vede le versioni di A", async () => {
    expect((await api<Reply<BackupSettingsResponse>>('/backups/settings', { session: h.sessionB })).body.version).toBe(0);
    expect((await api<Reply<BackupSettingsVersionListResponse>>('/backups/settings/versions', { session: h.sessionB })).body.total).toBe(0);
    expect((await put({ ...base, enabled: false }, h.sessionB)).status).toBe(200);
    expect((await api<Reply<BackupSettingsResponse>>('/backups/settings')).body.version).toBe(2);
  });
});

describe('T12 · backup: ultimo turno, copia recuperata e copia vecchia', () => {
  // L'azienda B parte con la pianificazione spenta (versione 1) e nessuna copia: qui ha la sua storia.
  const at = (iso: string) => new Date(iso);
  const summaryB = async () => (await api<Reply<BackupSummaryResponse>>('/backups/summary', { session: h.sessionB })).body;

  async function oldCopy(finishedAt: Date): Promise<string> {
    const queued = new Date(finishedAt.getTime() - 60_000);
    const run = await insertBackupRun(h.db, { organizationId: h.organizationB, kind: 'backup', origin: 'manual', requestedBy: h.userB, now: queued });
    if ('conflict' in run) throw new Error('esecuzione già attiva');
    await finishCopy(run.row.id, queued, finishedAt);
    return run.row.id;
  }
  async function finishCopy(runId: string, startedAt: Date, finishedAt: Date) {
    await claimBackupRun(h.db, { organizationId: h.organizationB, runId, now: startedAt });
    await completeBackup(h.db, {
      organizationId: h.organizationB,
      runId,
      now: finishedAt,
      fileName: `iconweave-20261101-080000-${runId.slice(0, 8)}.iwbk`,
      sizeBytes: 10,
      fileSha256: 'c'.repeat(64),
      keyFingerprint: FINGERPRINT,
      migrationsCount: 80,
      tablesCount: 98,
    });
  }

  it('pianificazione spenta: oltre sette giorni ⇒ BACKUP_STALE_UNSCHEDULED, a sette giorni esatti no; nessun turno', async () => {
    const week = 7 * 86_400_000;
    await oldCopy(new Date(now().getTime() - week - 1));
    const stale = await summaryB();
    expect(stale.attention).toContain('BACKUP_STALE_UNSCHEDULED');
    expect(stale.attention).not.toContain('BACKUP_STALE');
    expect(stale.lastTurn).toBeNull();
    await oldCopy(new Date(now().getTime() - week));
    expect((await summaryB()).attention).not.toContain('BACKUP_STALE_UNSCHEDULED');
  });

  it('accesa con una copia vecchia: turno dovuto; col worker fermo la copia è vecchia, col worker in funzione sta per partire', async () => {
    const settings = { expectedVersion: 1, enabled: true, dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7 };
    expect((await api('/backups/settings', { method: 'PUT', body: settings, session: h.sessionB })).status).toBe(200);
    const still = await summaryB();
    expect(still.lastTurn).toEqual({ date: '2026-11-13', startsAt: '2026-11-13T02:00:00.000Z', state: 'due', runId: null });
    expect(still.attention).toContain('BACKUP_STALE');
    await registerWorkerInstance(h.db, { now: now(), codeVersion: null, hostHash: null });
    const waiting = await summaryB();
    expect(waiting.lastTurn?.state).toBe('due');
    expect(waiting.attention).not.toContain('BACKUP_STALE');
  });

  it('copia del turno partita ore dopo: in corso, poi fatta e «recuperata» con l’ora prevista, in elenco, scheda e riepilogo', async () => {
    const version = await latestBackupSettings(h.db, h.organizationB);
    const run = await insertBackupRun(h.db, {
      organizationId: h.organizationB,
      kind: 'backup',
      origin: 'scheduled',
      scheduledFor: '2026-11-13',
      settingsVersionId: version?.id ?? null,
      now: at('2026-11-13T07:50:00.000Z'),
    });
    if ('conflict' in run) throw new Error('esecuzione già attiva');
    const id = run.row.id;
    const running = await summaryB();
    expect(running.lastTurn).toMatchObject({ state: 'running', runId: id });
    expect(running.attention).not.toContain('BACKUP_STALE');
    await finishCopy(id, at('2026-11-13T07:50:01.000Z'), at('2026-11-13T07:51:00.000Z'));
    const recoveredTurn = { dailyTime: '03:00', startsAt: '2026-11-13T02:00:00.000Z' };
    const done = await summaryB();
    expect(done.lastTurn).toMatchObject({ state: 'done', runId: id });
    expect(done.lastBackup).toMatchObject({ id, recoveredTurn });
    expect((await api<Reply<BackupRunDetailResponse>>(`/backups/${id}`, { session: h.sessionB })).body.recoveredTurn).toEqual(recoveredTurn);
    const list = (await api<Reply<BackupRunListResponse>>('/backups', { session: h.sessionB })).body.items;
    expect(list.map((item) => [item.id === id, item.recoveredTurn])).toEqual([
      [true, recoveredTurn],
      [false, null],
      [false, null],
    ]);
    // l'ora prevista è quella della versione di quella riga: cambiarla dopo non riscrive la storia
    const later = { expectedVersion: 2, enabled: true, dailyTime: '08:00', keepCount: 14, restoreTestEveryDays: 7 };
    expect((await api('/backups/settings', { method: 'PUT', body: later, session: h.sessionB })).status).toBe(200);
    expect((await summaryB()).lastBackup?.recoveredTurn).toEqual(recoveredTurn);
  });

  it('ora spostata più avanti: l’ultimo turno è quello di ieri, coperto dalla copia di oggi; l’azienda A non vede nulla di B', async () => {
    // ora spostata alle 10:00 di Roma: l'ultimo turno è quello di ieri
    const settings = { expectedVersion: 3, enabled: true, dailyTime: '10:00', keepCount: 14, restoreTestEveryDays: 7 };
    expect((await api('/backups/settings', { method: 'PUT', body: settings, session: h.sessionB })).status).toBe(200);
    expect((await summaryB()).lastTurn).toMatchObject({ date: '2026-11-12', state: 'done' });
    const listA = (await api<Reply<BackupRunListResponse>>('/backups')).body.items;
    expect(listA.every((item) => item.recoveredTurn === null)).toBe(true);
  });
});
