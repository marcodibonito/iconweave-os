// Dati dimostrativi della conversazione nel compito (puntata 87, anteprima dello stile, solo in sviluppo): un messaggio in
// attesa di risposta, uno con la risposta dell'agente, uno chiuso senza risposta su un compito annullato, un aggiornamento
// con le domande e le risposte, e un aggiornamento con l'avviso «messaggio senza risposta» (`QUESTION_UNANSWERED`).
// Nessun dato vero, nessuna chiamata all'API.
import type { AgentTaskNoteResponse, AgentTaskTimelineItem, AgentTaskUpdateChecks, AgentTaskUpdateOutput } from '@iconweave/contracts';
import { DEMO_REPORT_USER_ID } from './reports-preview-data';
import { DEMO_UPDATE_OUTPUT } from './tasks-preview-data';

const UPDATE_ANSWER_ID = '00000000-0000-4000-8000-00000000f210';
const UPDATE_WARNING_ID = '00000000-0000-4000-8000-00000000f211';

const message = (fields: Partial<AgentTaskNoteResponse> & Pick<AgentTaskNoteResponse, 'id' | 'body' | 'createdAt'>): AgentTaskNoteResponse => ({
  createdBy: DEMO_REPORT_USER_ID,
  replyToReportId: null,
  expectsAnswer: false,
  declinesClosure: false,
  answer: null,
  answerState: 'none',
  ...fields,
});

export const DEMO_MESSAGE_WAITING = message({
  id: '00000000-0000-4000-8000-00000000f200',
  body: 'Ho caricato gli estratti di novembre: riesci a chiudere entro venerdì? (demo) <b>il markup resta testo</b>',
  createdAt: '2026-11-27T09:30:00.000Z',
  expectsAnswer: true,
  answerState: 'waiting',
});

export const DEMO_MESSAGE_ANSWERED = message({
  id: '00000000-0000-4000-8000-00000000f201',
  body: 'Sì, le spese di rappresentanza vanno in una categoria a parte (demo).',
  createdAt: '2026-11-27T07:10:00.000Z',
  replyToReportId: '00000000-0000-4000-8000-00000000f010',
  expectsAnswer: true,
  answerState: 'answered',
  answer: {
    reportId: UPDATE_ANSWER_ID,
    answeredAt: '2026-11-27T08:00:30.000Z',
    text: 'Ricevuto: le sposto nella categoria a parte e ti dico quante sono nel prossimo aggiornamento (demo).',
  },
});

export const DEMO_MESSAGE_CLOSED = message({
  id: '00000000-0000-4000-8000-00000000f202',
  body: 'Prima di chiudere, mi dici quali uscite restano senza categoria? (demo)',
  createdAt: '2026-11-25T16:00:00.000Z',
  expectsAnswer: true,
  answerState: 'closed_without_answer',
});

/** Cronologia del compito in corso, dal più recente. */
export const DEMO_TIMELINE: AgentTaskTimelineItem[] = [
  { kind: 'message', at: DEMO_MESSAGE_WAITING.createdAt, message: DEMO_MESSAGE_WAITING },
  {
    kind: 'update',
    at: '2026-11-27T08:00:00.000Z',
    update: {
      id: UPDATE_ANSWER_ID,
      status: 'completed',
      origin: 'heartbeat',
      requestedAt: '2026-11-27T08:00:00.000Z',
      finishedAt: '2026-11-27T08:00:30.000Z',
      summary: 'Testo dimostrativo, non scritto da un modello. Le uscite di novembre sono quasi tutte classificate (demo).',
      questions: ['Vuoi che le commissioni bancarie restino fuori dalle spese? (demo)'],
      replies: [{ messageRef: 'M1', noteId: DEMO_MESSAGE_ANSWERED.id, answer: DEMO_MESSAGE_ANSWERED.answer?.text ?? '', recorded: true }],
      checksPassed: true,
      outcomeCode: null,
      subtaskProposals: [],
    },
  },
  { kind: 'message', at: DEMO_MESSAGE_ANSWERED.createdAt, message: DEMO_MESSAGE_ANSWERED },
  {
    kind: 'update',
    at: '2026-11-27T06:00:00.000Z',
    update: {
      id: '00000000-0000-4000-8000-00000000f010',
      status: 'completed',
      origin: 'heartbeat',
      requestedAt: '2026-11-27T06:00:00.000Z',
      finishedAt: '2026-11-27T06:00:30.000Z',
      summary: DEMO_UPDATE_OUTPUT.summary,
      questions: DEMO_UPDATE_OUTPUT.questions,
      replies: [],
      checksPassed: false,
      outcomeCode: null,
      subtaskProposals: [],
    },
  },
];

/** Cronologia di un compito annullato: il messaggio è chiuso senza risposta, niente «Rispondi». */
export const DEMO_TIMELINE_CLOSED: AgentTaskTimelineItem[] = [{ kind: 'message', at: DEMO_MESSAGE_CLOSED.createdAt, message: DEMO_MESSAGE_CLOSED }];

/** Aggiornamento che risponde a un messaggio e ne lascia senza risposta un altro: avviso, non errore grave. */
export const DEMO_REPLY_OUTPUT: AgentTaskUpdateOutput = {
  ...DEMO_UPDATE_OUTPUT,
  summary: 'Testo dimostrativo, non scritto da un modello. Ho letto i tuoi messaggi (demo).',
  questions: [],
  replies: [{ messageRef: 'M2', answer: 'Le spese di rappresentanza le tengo a parte, come chiedi (demo).' }],
};

export const DEMO_REPLY_INPUT = {
  schemaVersion: 3,
  messages: {
    total: 2,
    waiting: 2,
    items: [
      { ref: 'M1', noteId: DEMO_MESSAGE_WAITING.id, at: DEMO_MESSAGE_WAITING.createdAt, text: DEMO_MESSAGE_WAITING.body, replyTo: null, repliesToOlderUpdate: false, expectsAnswer: true, answered: false },
      { ref: 'M2', noteId: DEMO_MESSAGE_ANSWERED.id, at: DEMO_MESSAGE_ANSWERED.createdAt, text: DEMO_MESSAGE_ANSWERED.body, replyTo: 'U1', repliesToOlderUpdate: false, expectsAnswer: true, answered: false },
    ],
  },
};

export const DEMO_REPLY_CHECKS: AgentTaskUpdateChecks = {
  results: [
    { check: 'numbers', severity: 'grave', passed: true, details: [], count: 0 },
    { check: 'actions', severity: 'grave', passed: true, details: [], count: 0 },
    { check: 'reply_refs', severity: 'grave', passed: true, details: [], count: 0 },
    { check: 'questions_answered', severity: 'warning', passed: false, details: ['M1'], count: 1 },
  ],
  graveErrors: [],
  warnings: ['QUESTION_UNANSWERED'],
  passed: true,
};

/** Riepilogo per la riga «Da guardare» della Home. */
export const DEMO_MESSAGE_SUMMARY = { waitingMessagesOverdue: 1, closedWithoutAnswerRecent: 1 } as const;
