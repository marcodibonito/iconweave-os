// Notifiche Telegram con dati dimostrativi (anteprima dello stile, solo in sviluppo): i quattro avvisi dei compiti degli
// agenti (puntata 92) in situazioni diverse, quello di un rapporto pianificato che non parte (puntata 95) e le preferenze con il gruppo «Compiti degli agenti». Nessun dato vero.
import type { NotificationResponse, NotificationSettingsResponse } from '@iconweave/contracts';

const sentMessage = (id: string, finishedAt: string): NotificationResponse['message'] => ({
  id, status: 'sent', ledgerId: null, errorCode: null, ruleCode: null, noticeCount: 1, createdAt: finishedAt, finishedAt,
});

export const DEMO_NOTICES_NOW = new Date('2026-12-15T09:30:00.000Z');

const base: NotificationResponse = {
  id: '00000000-0000-4000-8000-0000000a9201',
  kind: 'task_proposal_pending',
  group: 'agent_tasks',
  status: 'sent',
  delivery: 'sent',
  linkPath: '/compiti',
  maturedAt: '2026-12-15T08:02:00.000Z',
  dueAt: '2026-12-15T08:02:00.000Z',
  finishedAt: '2026-12-15T08:02:04.000Z',
  attempts: 0,
  blockedCode: null,
  lastErrorCode: null,
  requestedBy: null,
  digest: null,
  budget: null,
  report: null,
  message: sentMessage('00000000-0000-4000-8000-0000000a9211', '2026-12-15T08:02:04.000Z'),
};

export const DEMO_TASK_NOTICES: NotificationResponse[] = [
  base,
  {
    ...base,
    id: '00000000-0000-4000-8000-0000000a9202',
    kind: 'task_closure_pending',
    status: 'pending',
    delivery: 'quiet_hours',
    linkPath: '/compiti?chiusura=true',
    maturedAt: '2026-12-14T21:40:00.000Z',
    dueAt: '2026-12-15T06:00:00.000Z',
    finishedAt: null,
    message: null,
  },
  {
    ...base,
    id: '00000000-0000-4000-8000-0000000a9203',
    kind: 'task_questions_open',
    status: 'obsolete',
    delivery: 'obsolete',
    linkPath: '/compiti?domande=true',
    maturedAt: '2026-12-14T20:15:00.000Z',
    finishedAt: '2026-12-14T20:40:00.000Z',
    message: null,
  },
  {
    ...base,
    id: '00000000-0000-4000-8000-0000000a9204',
    kind: 'task_heartbeat_stopped',
    linkPath: '/impostazioni/battito',
    maturedAt: '2026-12-14T16:00:00.000Z',
    finishedAt: '2026-12-14T16:00:03.000Z',
    message: sentMessage('00000000-0000-4000-8000-0000000a9212', '2026-12-14T16:00:03.000Z'),
  },
];

/** Rapporti pianificati (puntata 95): un turno che non parte avvisa una volta per serie. */
export const DEMO_REPORT_NOTICES: NotificationResponse[] = [
  {
    ...base,
    id: '00000000-0000-4000-8000-0000000a9501',
    kind: 'agent_report_skipped',
    group: 'agent_reports',
    linkPath: '/rapporti',
    maturedAt: '2026-12-15T06:31:00.000Z',
    dueAt: '2026-12-15T06:31:00.000Z',
    finishedAt: '2026-12-15T06:31:03.000Z',
    message: sentMessage('00000000-0000-4000-8000-0000000a9511', '2026-12-15T06:31:03.000Z'),
  },
];

/** Collegamenti (puntata 97): uno quando il servizio rifiuta le credenziali, uno quando torna a funzionare. */
export const DEMO_CONNECTION_NOTICES: NotificationResponse[] = [
  {
    ...base,
    id: '00000000-0000-4000-8000-0000000a9702',
    kind: 'connection_restored',
    group: 'failures',
    linkPath: '/impostazioni#collegamenti',
    maturedAt: '2026-12-15T09:20:00.000Z',
    dueAt: '2026-12-15T09:20:00.000Z',
    finishedAt: '2026-12-15T09:20:03.000Z',
    message: sentMessage('00000000-0000-4000-8000-0000000a9712', '2026-12-15T09:20:03.000Z'),
  },
  {
    ...base,
    id: '00000000-0000-4000-8000-0000000a9701',
    kind: 'connection_refused',
    group: 'failures',
    linkPath: '/impostazioni#collegamenti',
    maturedAt: '2026-12-14T06:16:00.000Z',
    dueAt: '2026-12-14T06:16:00.000Z',
    finishedAt: '2026-12-14T06:16:03.000Z',
    message: sentMessage('00000000-0000-4000-8000-0000000a9711', '2026-12-14T06:16:03.000Z'),
  },
];

export const DEMO_NOTIFICATION_SETTINGS: NotificationSettingsResponse = {
  version: 2,
  isDefault: false,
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
  updatedAt: '2026-12-14T10:00:00.000Z',
};
