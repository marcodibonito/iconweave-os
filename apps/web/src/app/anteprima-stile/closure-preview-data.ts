// Dati dimostrativi della chiusura proposta dall'agente (puntata 91, anteprima dello stile, solo in sviluppo). Nessun dato
// vero, nessuna chiamata all'API; il testo col markup serve a vedere che resta testo.
import type { AgentTaskChildResponse, AgentTaskClosureResponse, AgentTaskDetailResponse, AgentTaskNoteResponse, AgentTaskTransitionResponse } from '@iconweave/contracts';
import { DEMO_REPORT_USER_ID } from './reports-preview-data';
import { DEMO_TASK_DETAIL } from './tasks-preview-data';

const REPORT_ID = '00000000-0000-4000-8000-00000000f310';
const MESSAGE_ID = '00000000-0000-4000-8000-00000000f311';
const UPDATE_ID = '00000000-0000-4000-8000-00000000f312';
const CHILD_ID = '00000000-0000-4000-8000-00000000f313';

export const DEMO_CLOSURE_TASK: AgentTaskDetailResponse = { ...DEMO_TASK_DETAIL, id: '00000000-0000-4000-8000-00000000f300', closurePending: true };

const child: AgentTaskChildResponse = {
  id: CHILD_ID,
  agentKey: 'cmo',
  title: 'Raccogliere i preventivi dei fornitori (demo)',
  status: 'in_progress',
  origin: 'ceo',
  spending: { maxCostEur: null, chargedEur: '0.0310', reservedEur: '0.0000', reached: false },
  lastUpdate: null,
  openedByDelegation: false,
  createdAt: '2026-11-24T09:00:00.000Z',
};
export const DEMO_CLOSURE_TASK_PARENT: AgentTaskDetailResponse = { ...DEMO_CLOSURE_TASK, children: [child] };

export const DEMO_CLOSURE_PENDING: AgentTaskClosureResponse = {
  reportId: REPORT_ID,
  state: 'pending',
  requestedAt: '2026-11-28T08:00:00.000Z',
  finishedAt: '2026-11-28T08:00:40.000Z',
  results: [
    {
      text: 'Testo dimostrativo, non scritto da un modello. Le categorie mancanti sono state indicate e le hai confermate (demo). <b>Il markup resta testo.</b>',
      refs: [
        { ref: 'M1', kind: 'message', id: MESSAGE_ID },
        { ref: 'U1', kind: 'update', id: UPDATE_ID },
      ],
    },
    { text: 'Gli estratti di ottobre risultano caricati (demo).', refs: [{ ref: 'U1', kind: 'update', id: UPDATE_ID }] },
  ],
  leftOpen: [],
  warnings: [],
  canAccept: true,
  decidedAt: null,
  declineReason: null,
};

export const DEMO_CLOSURE_WARNINGS: AgentTaskClosureResponse = {
  ...DEMO_CLOSURE_PENDING,
  results: [{ text: 'La parte dell’amministrazione risulta conclusa (demo).', refs: [{ ref: 'S1', kind: 'subtask', id: CHILD_ID }] }],
  leftOpen: ['Il sotto-compito del CMO sui preventivi (demo).', 'Un tuo messaggio ancora senza risposta (demo).'],
  warnings: ['CLOSURE_WITH_OPEN_SUBTASKS', 'CLOSURE_WITH_WAITING_MESSAGES'],
};

export const DEMO_CLOSURE_BLOCKED: AgentTaskClosureResponse = { ...DEMO_CLOSURE_PENDING, results: DEMO_CLOSURE_PENDING.results.slice(1), canAccept: false };

export const DEMO_CLOSURE_DECLINED: AgentTaskClosureResponse = {
  ...DEMO_CLOSURE_PENDING,
  state: 'declined',
  canAccept: false,
  decidedAt: '2026-11-28T10:15:00.000Z',
  declineReason: 'Mancano ancora le uscite degli ultimi due giorni (demo).',
};

export const DEMO_CLOSURE_ACCEPTED: AgentTaskClosureResponse = { ...DEMO_CLOSURE_PENDING, state: 'accepted', canAccept: false, decidedAt: '2026-11-28T10:20:00.000Z' };
export const DEMO_CLOSURE_SUPERSEDED: AgentTaskClosureResponse = { ...DEMO_CLOSURE_PENDING, state: 'superseded', canAccept: false };

export const DEMO_CLOSURE_HISTORY: AgentTaskTransitionResponse[] = [
  ...DEMO_TASK_DETAIL.transitions,
  {
    id: '00000000-0000-4000-8000-00000000f314',
    version: 4,
    fromStatus: 'in_progress',
    toStatus: 'done',
    reason: null,
    actorUserId: DEMO_REPORT_USER_ID,
    actorAgentKey: null,
    createdAt: '2026-11-28T10:20:00.000Z',
    closureReportId: REPORT_ID,
  },
];

export const DEMO_CLOSURE_MESSAGE: AgentTaskNoteResponse = {
  id: '00000000-0000-4000-8000-00000000f315',
  body: 'Mancano ancora le uscite degli ultimi due giorni (demo).',
  createdBy: DEMO_REPORT_USER_ID,
  createdAt: '2026-11-28T10:15:00.000Z',
  replyToReportId: REPORT_ID,
  expectsAnswer: true,
  declinesClosure: true,
  answer: null,
  answerState: 'waiting',
};
