// Dati dimostrativi della conservazione (anteprima dello stile, solo in sviluppo): impostazioni mai salvate con il valore
// proposto detto tale e «Pulisci adesso» spento col motivo; scelta salvata con le pulizie riuscite (una col tetto di righe
// raggiunto); ultima pulizia non riuscita. Nessun dato vero.
import type {
  RetentionPreviewResponse,
  RetentionRunResponse,
  RetentionSettingsResponse,
  RetentionSettingsVersionResponse,
  RetentionSummaryResponse,
} from '@iconweave/contracts';

const USER = '00000000-0000-4000-8000-000000000001';
const LIMITS = { min: 1, max: 365 };
const PROPOSED = { domainEventsDays: 30 };

const NO_SETTINGS: RetentionSettingsResponse = { version: 0, current: null, proposed: PROPOSED, limits: LIMITS };
const SETTINGS: RetentionSettingsResponse = {
  version: 2,
  current: { id: '00000000-0000-4000-8000-0000000000b2', domainEventsDays: 30, reason: 'Un mese basta per le pagine aperte.', createdBy: USER, createdAt: '2026-11-30T09:12:00.000Z' },
  proposed: PROPOSED,
  limits: LIMITS,
};

function run(id: string, fields: Partial<RetentionRunResponse>): RetentionRunResponse {
  return {
    id: `00000000-0000-4000-8000-${id.padStart(12, '0')}`,
    scope: 'organization',
    origin: 'scheduled',
    status: 'completed',
    scheduledFor: null,
    queuedAt: '2026-12-01T02:30:00.000Z',
    startedAt: '2026-12-01T02:30:02.000Z',
    finishedAt: '2026-12-01T02:30:05.000Z',
    durationMs: 3000,
    cutoffAt: '2026-11-01T02:30:02.000Z',
    settingsVersion: 2,
    domainEventsDeleted: 0,
    workerInstancesDeleted: 0,
    moreRemaining: false,
    errorCode: null,
    ...fields,
  };
}

export const DEMO_RETENTION_RUNS: readonly RetentionRunResponse[] = [
  run('c1', { scheduledFor: '2026-12-01', domainEventsDeleted: 1_284 }),
  run('c2', {
    origin: 'manual',
    queuedAt: '2026-11-30T09:15:00.000Z',
    startedAt: '2026-11-30T09:15:01.000Z',
    finishedAt: '2026-11-30T09:16:40.000Z',
    durationMs: 99_000,
    cutoffAt: '2026-10-31T09:15:01.000Z',
    domainEventsDeleted: 200_000,
    moreRemaining: true,
  }),
  run('c3', {
    scheduledFor: '2026-11-29',
    status: 'failed',
    queuedAt: '2026-11-29T02:30:00.000Z',
    startedAt: '2026-11-29T02:30:01.000Z',
    finishedAt: '2026-11-29T02:35:30.000Z',
    durationMs: null,
    cutoffAt: '2026-10-30T02:30:01.000Z',
    settingsVersion: 1,
    domainEventsDeleted: 15_000,
    moreRemaining: null,
    errorCode: 'WORKER_STOPPED',
  }),
];

const SYSTEM_RUN = run('c4', { scope: 'system', scheduledFor: '2026-12-01', cutoffAt: '2026-09-02T02:30:02.000Z', settingsVersion: null, workerInstancesDeleted: 3 });

export const DEMO_RETENTION_VERSIONS: readonly RetentionSettingsVersionResponse[] = [
  { id: '00000000-0000-4000-8000-0000000000b2', version: 2, domainEventsDays: 30, reason: 'Un mese basta per le pagine aperte.', createdBy: USER, createdAt: '2026-11-30T09:12:00.000Z' },
  { id: '00000000-0000-4000-8000-0000000000b1', version: 1, domainEventsDays: 90, reason: null, createdBy: USER, createdAt: '2026-11-20T18:40:00.000Z' },
];

const BASE: Omit<RetentionSummaryResponse, 'settings' | 'domainEvents' | 'lastRun' | 'lastFailed' | 'active' | 'lastSystemRun' | 'nextRunAt' | 'runAllowed' | 'runBlockedBy'> = {
  workerInstances: { count: 48, deletableNow: 0, retentionDays: 90 },
  dailyTime: '03:30',
  now: '2026-12-01T10:00:00.000Z',
};

export const DEMO_RETENTION_NO_SETTINGS: RetentionSummaryResponse = {
  ...BASE,
  settings: NO_SETTINGS,
  domainEvents: { count: 412_356, oldestAt: '2026-08-14T07:02:00.000Z', tableBytes: 96_468_992, wouldDeleteNow: null, cutoffAt: null },
  lastRun: null,
  lastFailed: null,
  active: null,
  lastSystemRun: SYSTEM_RUN,
  nextRunAt: null,
  runAllowed: false,
  runBlockedBy: 'SETTINGS_MISSING',
};

export const DEMO_RETENTION_GOOD: RetentionSummaryResponse = {
  ...BASE,
  settings: SETTINGS,
  domainEvents: { count: 18_402, oldestAt: '2026-11-01T03:00:00.000Z', tableBytes: 5_242_880, wouldDeleteNow: 214, cutoffAt: '2026-11-01T10:00:00.000Z' },
  lastRun: DEMO_RETENTION_RUNS[0]!,
  lastFailed: null,
  active: null,
  lastSystemRun: SYSTEM_RUN,
  nextRunAt: '2026-12-02T02:30:00.000Z',
  runAllowed: true,
  runBlockedBy: null,
};

export const DEMO_RETENTION_FAILED: RetentionSummaryResponse = {
  ...DEMO_RETENTION_GOOD,
  lastRun: DEMO_RETENTION_RUNS[2]!,
  lastFailed: DEMO_RETENTION_RUNS[2]!,
};

/** Anteprima di 7 giorni sulla scelta salvata (secondo passo del modulo). */
export const DEMO_RETENTION_PREVIEW: RetentionPreviewResponse = { days: 7, cutoffAt: '2026-11-24T10:00:00.000Z', wouldDelete: 12_930, total: 18_402 };

export const DEMO_RETENTION_SETTINGS = { none: NO_SETTINGS, saved: SETTINGS };
