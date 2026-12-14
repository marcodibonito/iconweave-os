// Dati dimostrativi dei sotto-compiti (puntata 88, anteprima dello stile, solo in sviluppo): un compito del CEO con tre
// sotto-compiti in stati diversi (uno aperto da una delega), la spesa della famiglia, un sotto-compito con il rimando al
// padre, un aggiornamento del CEO con le proposte create, aperte da una delega e scartate col motivo. Nessun dato vero.
import type { AgentTaskChildResponse, AgentTaskDetailResponse, AgentTaskTimelineUpdate, TaskProposalResponse } from '@iconweave/contracts';
import { DEMO_TASK_DETAIL } from './tasks-preview-data';

const ID = (n: number) => `00000000-0000-4000-8000-0000000088${String(n).padStart(2, '0')}`;
const PARENT_ID = ID(1);
const UPDATE_ID = ID(20);

const spending = (chargedEur: string, reservedEur = '0.0000') => ({ maxCostEur: null, chargedEur, reservedEur, reached: false });

export const DEMO_SUBTASK_CHILDREN: AgentTaskChildResponse[] = [
  {
    id: ID(2),
    origin: 'owner',
    agentKey: 'cfo',
    title: 'Stimare i costi del lancio (demo)',
    status: 'in_progress',
    createdAt: '2026-12-10T09:00:00.000Z',
    spending: spending('0.0820'),
    lastUpdate: { id: ID(30), status: 'completed', origin: 'heartbeat', requestedAt: '2026-12-12T08:00:00.000Z', finishedAt: '2026-12-12T08:00:30.000Z' },
    openedByDelegation: false,
  },
  {
    id: ID(3),
    origin: 'ceo',
    agentKey: 'cmo',
    title: 'Preparare il messaggio del lancio (demo)',
    status: 'open',
    createdAt: '2026-12-11T09:00:40.000Z',
    spending: spending('0.0000', '0.0450'),
    lastUpdate: null,
    openedByDelegation: true,
  },
  {
    id: ID(4),
    origin: 'ceo',
    agentKey: 'cto',
    title: 'Controllare l’ambiente di prova (demo)',
    status: 'done',
    createdAt: '2026-12-09T09:00:40.000Z',
    spending: spending('0.0310'),
    lastUpdate: null,
    openedByDelegation: false,
  },
];

/** Compito principale del CEO con tre sotto-compiti: due aperti, uno fatto. */
export const DEMO_SUBTASK_PARENT: AgentTaskDetailResponse = {
  ...DEMO_TASK_DETAIL,
  id: PARENT_ID,
  agentKey: 'ceo',
  title: 'Coordinare il lancio del servizio (demo)',
  updateTaskKey: 'ceo.task_update',
  spending: { maxCostEur: null, chargedEur: '0.0500', reservedEur: '0.0000', reached: false },
  parentTaskId: null,
  parent: null,
  children: DEMO_SUBTASK_CHILDREN,
  childCounts: { total: 3, open: 2, byStatus: { proposed: 0, open: 1, in_progress: 1, blocked: 0, done: 1, rejected: 0, cancelled: 0 } },
  familySpending: { chargedEur: '0.1630', reservedEur: '0.0450', children: 3 },
  canHaveChildren: true,
};

/** Un sotto-compito: rimando al padre, nessun figlio. */
export const DEMO_SUBTASK_CHILD: AgentTaskDetailResponse = {
  ...DEMO_TASK_DETAIL,
  id: ID(2),
  title: 'Stimare i costi del lancio (demo)',
  parentTaskId: PARENT_ID,
  parent: { id: PARENT_ID, title: 'Coordinare il lancio del servizio (demo)', agentKey: 'ceo', status: 'in_progress' },
  children: [],
  childCounts: { total: 0, open: 0, byStatus: { proposed: 0, open: 0, in_progress: 0, blocked: 0, done: 0, rejected: 0, cancelled: 0 } },
  canHaveChildren: false,
};

const proposal = (n: number, overrides: Partial<TaskProposalResponse> & Pick<TaskProposalResponse, 'agentKey' | 'title' | 'outcome'>): TaskProposalResponse => ({
  id: ID(40 + n),
  position: n,
  description: 'Testo dimostrativo della proposta (demo).',
  reason: 'Serve al lancio (demo).',
  linkRef: null,
  link: null,
  discardReason: null,
  agentTaskId: null,
  createdAt: '2026-12-11T09:00:40.000Z',
  parentTaskId: PARENT_ID,
  openedByDelegation: null,
  ...overrides,
});

/** Proposte di due aggiornamenti del CEO: aperta con una delega, creata da accettare, scartate col motivo. */
export const DEMO_SUBTASK_PROPOSALS: TaskProposalResponse[] = [
  proposal(1, { agentKey: 'cmo', title: 'Preparare il messaggio del lancio (demo)', outcome: 'created', agentTaskId: ID(3), openedByDelegation: true }),
  proposal(2, { agentKey: 'rnd', title: 'Guardare tre alternative al servizio (demo)', outcome: 'created', agentTaskId: ID(5), openedByDelegation: false }),
  proposal(3, { agentKey: 'ceo', title: 'Seguire io il lancio (demo)', outcome: 'discarded', discardReason: 'AGENT_NOT_ALLOWED' }),
  proposal(4, { agentKey: 'cfo', title: 'Stimare di nuovo i costi (demo)', outcome: 'discarded', discardReason: 'DUPLICATE' }),
  proposal(5, { agentKey: 'cto', title: 'Rifare l’ambiente (demo)', outcome: 'discarded', discardReason: 'CAP_REACHED' }),
];

/** Aggiornamento del CEO nella conversazione del padre, con le proposte e l'esito. */
export const DEMO_SUBTASK_UPDATE: AgentTaskTimelineUpdate = {
  id: UPDATE_ID,
  status: 'completed',
  origin: 'manual',
  requestedAt: '2026-12-11T09:00:00.000Z',
  finishedAt: '2026-12-11T09:00:40.000Z',
  summary: 'Testo dimostrativo, non scritto da un modello. Il lancio va diviso tra i reparti (demo).',
  questions: [],
  replies: [],
  checksPassed: true,
  outcomeCode: null,
  subtaskProposals: DEMO_SUBTASK_PROPOSALS,
};
