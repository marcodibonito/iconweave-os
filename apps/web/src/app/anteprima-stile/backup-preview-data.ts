// Dati dimostrativi dei backup (anteprima dello stile, solo in sviluppo): backup non configurati; copie buone con una
// prova recente riuscita; una prova fallita su una copia manomessa; una copia recuperata al risveglio, un turno dovuto e una
// copia vecchia a pianificazione spenta. Nessuna chiamata all'API, nessun file vero.
import type { BackupRunDetailResponse, BackupRunResponse, BackupSettingsVersionResponse, BackupSummaryResponse } from '@iconweave/contracts';
import { BACKUP_RESTORE_CHECK_VALUES } from '@iconweave/contracts';

const NOW = '2026-11-30T09:00:00.000Z';
const PROPOSED = { dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7 };

const run = (overrides: Partial<BackupRunResponse> & Pick<BackupRunResponse, 'id'>): BackupRunResponse => ({
  kind: 'backup',
  origin: 'scheduled',
  status: 'completed',
  scheduledFor: '2026-11-30',
  recoveredTurn: null,
  queuedAt: '2026-11-30T02:00:00.000Z',
  startedAt: '2026-11-30T02:00:02.000Z',
  finishedAt: '2026-11-30T02:01:14.000Z',
  durationMs: 72_000,
  errorCode: null,
  fileName: 'iconweave-20261130-030002-5f1c2a90.iwbk',
  sizeBytes: 18_734_112,
  fileSha256: '3b7e0c1f9a2d4e8b6c5a7f0e1d2c3b4a5968778695a4b3c2d1e0f9e8d7c6b5a4',
  keyFingerprint: '9c41e07ab35d2f68',
  migrationsCount: 63,
  tablesCount: 88,
  fileRemovedAt: null,
  sourceBackupId: null,
  checks: null,
  passed: null,
  ...overrides,
});

const passedChecks = BACKUP_RESTORE_CHECK_VALUES.map((code) => ({
  code,
  ok: true,
  expected: code === 'MIGRATIONS' ? 63 : code === 'TABLES' ? 88 : code === 'RTO' ? 28_800 : null,
  found: code === 'MIGRATIONS' ? 63 : code === 'TABLES' ? 88 : code === 'RTO' ? 96 : null,
}));

export const DEMO_BACKUP_GOOD = run({ id: '5f1c2a90-0000-4000-8000-000000000001' });
export const DEMO_BACKUP_OLDER = run({
  id: '5f1c2a90-0000-4000-8000-000000000002',
  scheduledFor: '2026-11-29',
  queuedAt: '2026-11-29T02:00:00.000Z',
  startedAt: '2026-11-29T02:00:01.000Z',
  finishedAt: '2026-11-29T02:01:09.000Z',
  durationMs: 68_000,
  fileName: 'iconweave-20261129-030001-8a2b11c4.iwbk',
  sizeBytes: 18_612_480,
});
export const DEMO_RESTORE_PASSED = run({
  id: '5f1c2a90-0000-4000-8000-000000000003',
  kind: 'restore_test',
  queuedAt: '2026-11-30T02:02:00.000Z',
  startedAt: '2026-11-30T02:02:01.000Z',
  finishedAt: '2026-11-30T02:03:37.000Z',
  durationMs: 96_000,
  fileName: null,
  sizeBytes: null,
  fileSha256: null,
  keyFingerprint: null,
  migrationsCount: null,
  tablesCount: null,
  sourceBackupId: DEMO_BACKUP_GOOD.id,
  checks: passedChecks,
  passed: true,
});
export const DEMO_RESTORE_TAMPERED = run({
  ...DEMO_RESTORE_PASSED,
  id: '5f1c2a90-0000-4000-8000-000000000004',
  origin: 'manual',
  scheduledFor: null,
  status: 'failed',
  durationMs: 1_200,
  errorCode: 'FILE_TAMPERED',
  sourceBackupId: DEMO_BACKUP_OLDER.id,
  checks: null,
  passed: false,
});

export const DEMO_BACKUP_VERSIONS: BackupSettingsVersionResponse[] = [
  { id: 'v2', version: 2, enabled: true, dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7, reason: 'Valori proposti, approvati', createdBy: 'u', createdAt: '2026-11-20T10:00:00.000Z' },
  { id: 'v1', version: 1, enabled: false, dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7, reason: null, createdBy: 'u', createdAt: '2026-11-19T10:00:00.000Z' },
];

const settingsOn = {
  version: 2,
  current: { ...DEMO_BACKUP_VERSIONS[0]!, enabled: true },
  proposed: PROPOSED,
};

/** Backup non configurati: chiave e comandi mancanti, nessuna impostazione salvata. */
export const DEMO_SUMMARY_NOT_CONFIGURED: BackupSummaryResponse = {
  connection: { configured: false, issues: ['KEY_MISSING', 'DUMP_COMMAND_MISSING', 'RESTORE_COMMAND_MISSING'], keyFingerprint: null, declaredAt: NOW },
  external: false,
  rpoHours: 24,
  rtoHours: 8,
  lastBackup: null,
  lastRestoreTest: null,
  lastRestorePassed: null,
  lastFailed: null,
  active: null,
  settings: { version: 0, current: null, proposed: PROPOSED },
  nextBackupAt: null,
  lastTurn: null,
  attention: ['NOT_CONFIGURED', 'NO_BACKUP', 'RESTORE_TEST_NOT_RECENT'],
  backupAllowed: false,
  backupBlockedBy: 'NOT_CONFIGURED',
  now: NOW,
};

/** Copie buone e una prova recente riuscita. */
export const DEMO_SUMMARY_GOOD: BackupSummaryResponse = {
  connection: { configured: true, issues: [], keyFingerprint: '9c41e07ab35d2f68', declaredAt: '2026-11-30T07:30:00.000Z' },
  external: false,
  rpoHours: 24,
  rtoHours: 8,
  lastBackup: { ...DEMO_BACKUP_GOOD, ageHours: 6, withinRpo: true },
  lastRestoreTest: { ...DEMO_RESTORE_PASSED, withinRto: true },
  lastRestorePassed: { ...DEMO_RESTORE_PASSED, ageDays: 0 },
  lastFailed: null,
  active: null,
  settings: settingsOn,
  nextBackupAt: '2026-12-01T02:00:00.000Z',
  lastTurn: { date: '2026-11-30', startsAt: '2026-11-30T02:00:00.000Z', state: 'done', runId: DEMO_BACKUP_GOOD.id },
  attention: [],
  backupAllowed: true,
  backupBlockedBy: null,
  now: NOW,
};

/** Prova fallita su una copia manomessa: ultima esecuzione non riuscita. */
export const DEMO_SUMMARY_TAMPERED: BackupSummaryResponse = {
  ...DEMO_SUMMARY_GOOD,
  lastRestoreTest: { ...DEMO_RESTORE_TAMPERED, withinRto: true },
  lastFailed: DEMO_RESTORE_TAMPERED,
  attention: ['LAST_RUN_FAILED'],
};

/** Copia recuperata: turno delle 03:00, partita alle 08:41 al risveglio del computer. */
export const DEMO_BACKUP_RECOVERED = run({
  id: '5f1c2a90-0000-4000-8000-000000000005',
  recoveredTurn: { dailyTime: '03:00', startsAt: '2026-11-30T02:00:00.000Z' },
  queuedAt: '2026-11-30T07:41:00.000Z',
  startedAt: '2026-11-30T07:41:01.000Z',
  finishedAt: '2026-11-30T07:42:10.000Z',
  durationMs: 69_000,
  fileName: 'iconweave-20261130-074101-5f1c2a90.iwbk',
});

export const DEMO_SUMMARY_RECOVERED: BackupSummaryResponse = {
  ...DEMO_SUMMARY_GOOD,
  lastBackup: { ...DEMO_BACKUP_RECOVERED, ageHours: 1, withinRpo: true },
  lastTurn: { date: '2026-11-30', startsAt: '2026-11-30T02:00:00.000Z', state: 'done', runId: DEMO_BACKUP_RECOVERED.id },
};

/** Turno dovuto: il computer si è appena svegliato, la copia sta per partire. */
export const DEMO_SUMMARY_DUE: BackupSummaryResponse = {
  ...DEMO_SUMMARY_GOOD,
  lastBackup: { ...DEMO_BACKUP_OLDER, ageHours: 30, withinRpo: false },
  lastTurn: { date: '2026-11-30', startsAt: '2026-11-30T02:00:00.000Z', state: 'due', runId: null },
  attention: [],
};

/** Copia vecchia con la pianificazione spenta: nove giorni. */
export const DEMO_SUMMARY_STALE_UNSCHEDULED: BackupSummaryResponse = {
  ...DEMO_SUMMARY_GOOD,
  lastBackup: {
    ...run({
      id: '5f1c2a90-0000-4000-8000-000000000006',
      origin: 'manual',
      scheduledFor: null,
      queuedAt: '2026-11-21T09:00:00.000Z',
      startedAt: '2026-11-21T09:00:01.000Z',
      finishedAt: '2026-11-21T09:01:12.000Z',
      durationMs: 71_000,
      fileName: 'iconweave-20261121-090001-5f1c2a90.iwbk',
    }),
    ageHours: 215,
    withinRpo: false,
  },
  settings: { version: 1, current: DEMO_BACKUP_VERSIONS[1]!, proposed: PROPOSED },
  nextBackupAt: null,
  lastTurn: null,
  attention: ['BACKUP_STALE_UNSCHEDULED'],
};

export const DEMO_RECOVERED_DETAIL: BackupRunDetailResponse = {
  ...DEMO_BACKUP_RECOVERED,
  sourceBackup: null,
  restoreTests: [],
  restoreTestAllowed: true,
  restoreTestBlockedBy: null,
};

export const DEMO_BACKUP_RUNS: BackupRunResponse[] = [DEMO_BACKUP_RECOVERED, DEMO_RESTORE_TAMPERED, DEMO_RESTORE_PASSED, DEMO_BACKUP_GOOD, DEMO_BACKUP_OLDER];

export const DEMO_TAMPERED_DETAIL: BackupRunDetailResponse = {
  ...DEMO_RESTORE_TAMPERED,
  sourceBackup: DEMO_BACKUP_OLDER,
  restoreTests: [],
  restoreTestAllowed: false,
  restoreTestBlockedBy: 'NOT_A_BACKUP',
};

export const DEMO_GOOD_DETAIL: BackupRunDetailResponse = {
  ...DEMO_BACKUP_GOOD,
  sourceBackup: null,
  restoreTests: [DEMO_RESTORE_PASSED],
  restoreTestAllowed: true,
  restoreTestBlockedBy: null,
};
