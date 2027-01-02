import type { WorkerStatusResponse, WorkerStateValue } from '@iconweave/contracts';

// Stato del worker per l'anteprima dello stile (puntata 113): i quattro stati, con dati dimostrativi (il caso vero del
// 2/1/2027: fermo in modo ordinato l'1/1 alle 01:46, con qualche richiesta rimasta in coda).

const empty = { queued: 0, running: 0 };
const base = {
  lostAfterSeconds: 60,
  checkedAt: '2027-01-02T09:00:00.000Z',
  waiting: { imports: empty, mail: empty, calendar: empty, reports: empty, backups: empty, retention: empty, approvedNotStarted: 0 },
};

export const DEMO_WORKER_STATUSES: Readonly<Record<WorkerStateValue, WorkerStatusResponse>> = {
  running: { ...base, state: 'running', since: '2027-01-02T07:10:00.000Z', lastSeenAt: '2027-01-02T08:59:50.000Z', codeVersion: '0087_worker_fermo', startsLast24h: 1 },
  stopped: {
    ...base,
    state: 'stopped',
    since: '2027-01-01T00:46:00.000Z',
    lastSeenAt: '2027-01-01T00:46:00.000Z',
    codeVersion: '0086_richiesta_mai_partita',
    startsLast24h: 0,
    waiting: { ...base.waiting, imports: { queued: 1, running: 0 }, mail: { queued: 2, running: 0 }, backups: { queued: 1, running: 0 }, approvedNotStarted: 1 },
  },
  silent: {
    ...base,
    state: 'silent',
    since: '2027-01-02T01:12:30.000Z',
    lastSeenAt: '2027-01-02T01:12:30.000Z',
    codeVersion: '0087_worker_fermo',
    startsLast24h: 2,
    waiting: { ...base.waiting, reports: { queued: 0, running: 1 } },
  },
  never: { ...base, state: 'never', since: null, lastSeenAt: null, codeVersion: null, startsLast24h: 0 },
};
