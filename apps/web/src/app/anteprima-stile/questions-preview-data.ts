// Dati dimostrativi delle domande a cui il proprietario non ha risposto e della scadenza passata (puntata 98, anteprima
// dello stile, solo in sviluppo). Nessun dato vero, nessuna chiamata all'API; il testo col markup serve a vedere che resta testo.
import type { AgentTaskDetailResponse, AgentTaskOpenQuestionsResponse } from '@iconweave/contracts';
import type { FormState } from '../../lib/form-state';
import { DEMO_TASK_DETAIL } from './tasks-preview-data';

export const DEMO_OPEN_QUESTIONS: AgentTaskOpenQuestionsResponse = {
  reportId: '00000000-0000-4000-8000-00000000f410',
  askedAt: '2026-11-27T08:00:00.000Z',
  questions: [
    'Testo dimostrativo, non scritto da un modello. Quale zona deve coprire l’analisi: solo il comune o l’intera provincia?',
    'Quale fascia di prezzo interessa? <b>Il markup resta testo.</b>',
    'Parola molto lunga per provare che il riquadro non si allarga: precipitevolissimevolmenteprecipitevolissimevolmente?',
  ],
};

export const DEMO_QUESTIONS_TASK: AgentTaskDetailResponse = {
  ...DEMO_TASK_DETAIL,
  id: '00000000-0000-4000-8000-00000000f400',
  agentKey: 'rnd',
  title: 'Guardare il mercato dei ricevimenti (demo)',
  questionsOpen: true,
  deadline: '2026-11-20',
  daysToDeadline: -7,
  overdue: true,
  openQuestions: DEMO_OPEN_QUESTIONS,
  heartbeat: {
    companyEnabled: true,
    interval: '1h',
    active: true,
    nextAt: null,
    skip: { code: 'QUESTIONS_PENDING', since: '2026-11-27T09:00:00.000Z' },
    waitsForAnswers: true,
  },
};

/** Come torna il modulo quando il messaggio composto è troppo lungo: l'errore accanto alla risposta da accorciare. */
export const DEMO_ANSWERS_ERROR: FormState = {
  status: 'error',
  fieldErrors: { 'answer.1': 'Il messaggio con domande e risposte supera di 120 caratteri il massimo di 4000: accorcia questa risposta (demo).' },
};
