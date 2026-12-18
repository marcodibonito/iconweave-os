import { agentTaskQuestionsAnswerSchema, HEARTBEAT_SKIP_CODE_VALUES } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_ANSWERS_ERROR, DEMO_OPEN_QUESTIONS, DEMO_QUESTIONS_TASK } from '../app/anteprima-stile/questions-preview-data';
import { QuestionsPreview } from '../app/anteprima-stile/questions-preview';
import { DEMO_TASK, DEMO_TASK_DETAIL } from '../app/anteprima-stile/tasks-preview-data';
import { SIGNAL_TEXT, tasksHref } from '../lib/agent-overview-labels';
import { MODEL_TEXT_NOTE } from '../lib/agent-report-labels';
import { agentTaskQuestionsAnswerSpec, questionsFieldOf } from '../lib/agent-task-forms';
import { AGENT_TASK_ERROR_OUTCOMES, AGENT_TASK_FILTERS, agentTaskOutcomeMessage, HEARTBEAT_NOTE, HEARTBEAT_SKIP_TEXT, skipText } from '../lib/agent-task-labels';
import {
  agentQuestionsText,
  COMMANDS_ANCHOR,
  homeOverdueText,
  homeQuestionsText,
  OVERDUE_FILTER_HREF,
  QUESTIONS_FILTER_HREF,
  questionsHeartbeatText,
} from '../lib/agent-task-questions-labels';
import { prepare } from '../lib/crm-forms';
import { fromApiError } from '../lib/form-state';
import { apiListQuery, readListParams } from '../lib/list-params';
import { AgentTaskHeartbeatView, AgentTaskTable } from './agent-tasks';
import { AgentTaskOverdueNotice, AgentTaskQuestionsView } from './agent-task-questions';

// Il compito che aspetta il proprietario (puntata 98): domande come testo, un campo per domanda, errori accanto al campo
// giusto, filtri e numeri verso l'API, scadenza passata.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a> [clic](https://esempio.invalid)';
const noop = async () => undefined;
const form = (values: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const view = (questions = DEMO_OPEN_QUESTIONS, waitsForAnswers = true) =>
  renderToStaticMarkup(<AgentTaskQuestionsView questions={questions} heartbeat={{ active: true, waitsForAnswers }} action={noop} />);

describe('riquadro delle domande', () => {
  it('domande numerate, un campo ciascuna, avvertenza e il battito che aspetta', () => {
    const html = view();
    expect(html).toContain(MODEL_TEXT_NOTE);
    for (const index of [0, 1, 2]) expect(html).toContain(`name="answer.${index}"`);
    expect(html).not.toContain('name="answer.3"');
    expect(html).toContain('name="note"');
    expect(html).toContain(`value="${DEMO_OPEN_QUESTIONS.reportId}"`);
    expect(html).toContain('Il battito aspetta te');
    expect(view(DEMO_OPEN_QUESTIONS, false)).not.toContain('Il battito aspetta te');
    expect(questionsHeartbeatText({ active: false, waitsForAnswers: true })).toContain('non guarda questo compito');
  });

  it('una domanda ostile resta testo e non torna al server', () => {
    const html = view({ ...DEMO_OPEN_QUESTIONS, questions: [HOSTILE] });
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('href="https://esempio.invalid');
    expect(html).not.toMatch(/value="[^"]*alert\(1\)/);
  });

  it('errore su una risposta accanto al suo campo', () => {
    const html = renderToStaticMarkup(
      <AgentTaskQuestionsView questions={DEMO_OPEN_QUESTIONS} heartbeat={DEMO_QUESTIONS_TASK.heartbeat} action={noop} initialState={DEMO_ANSWERS_ERROR} />,
    );
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(1);
    expect(html).toMatch(/name="answer\.1"[^>]*aria-invalid="true"|aria-invalid="true"[^>]*name="answer\.1"/);
  });
});

describe('modulo', () => {
  const reportId = DEMO_OPEN_QUESTIONS.reportId;
  it('solo le risposte compilate, in ordine di domanda, con il numero da 0; campi estranei ignorati', () => {
    const data = form({ reportId, 'answer.10': 'Undici', 'answer.2': ' Tre ', 'answer.0': '   ', 'answer.x': 'no', 'answer.-1': 'no', note: '' });
    const prepared = prepare(agentTaskQuestionsAnswerSpec, data);
    expect(prepared).toMatchObject({ ok: true, input: { reportId, answers: [{ index: 2, text: ' Tre ' }, { index: 10, text: 'Undici' }] } });
    if (prepared.ok) expect(agentTaskQuestionsAnswerSchema.safeParse(prepared.input).success).toBe(true);
  });

  it('gli errori dell’API e dello schema tornano alla domanda giusta, non alla posizione tra le compilate', () => {
    const data = form({ reportId, 'answer.0': '', 'answer.1': 'Due', 'answer.2': 'Tre', note: '' });
    const options = { fields: agentTaskQuestionsAnswerSpec.fields, mapField: questionsFieldOf(data) };
    const body = (field: string) => ({ statusCode: 422, code: 'AGENT_TASK_ANSWERS_INVALID', message: 'Troppo lungo', field });
    expect(fromApiError(422, body('answers.1.text'), options).fieldErrors).toEqual({ 'answer.2': 'Troppo lungo' });
    expect(fromApiError(422, body('note'), options).fieldErrors).toEqual({ note: 'Troppo lungo' });
    expect(fromApiError(422, body('answers'), options)).toMatchObject({ formError: 'Troppo lungo', fieldErrors: {} });
    const long = prepare(agentTaskQuestionsAnswerSpec, form({ reportId, 'answer.2': 'x'.repeat(4001), note: '' }));
    expect(long.ok ? [] : Object.keys(long.state.fieldErrors)).toEqual(['answer.2']);
  });

  it('esiti noti', () => {
    expect(agentTaskOutcomeMessage('risposte-inviate')?.text).toContain('Risposte inviate');
    expect(agentTaskOutcomeMessage('domande-non-aperte')?.text).toContain('non sono state salvate');
    expect(AGENT_TASK_ERROR_OUTCOMES).toContain('domande-non-aperte');
  });
});

describe('dove si guarda', () => {
  it('motivo del salto in parole col rimando; il battito non promette un’ora', () => {
    expect(Object.keys(HEARTBEAT_SKIP_TEXT).sort()).toEqual([...HEARTBEAT_SKIP_CODE_VALUES].sort());
    expect(skipText('QUESTIONS_PENDING').links[0]?.href).toBe(QUESTIONS_FILTER_HREF);
    expect(HEARTBEAT_NOTE).toContain('ti ha fatto delle domande');
    const html = renderToStaticMarkup(<AgentTaskHeartbeatView task={DEMO_QUESTIONS_TASK} />);
    expect(html).toContain('aspetta le tue risposte');
    expect(html).not.toContain('Prossimo giro');
  });

  it('filtri della pagina ⇒ filtri dell’API; valori estranei ignorati', () => {
    const query = (search: Record<string, string>) => apiListQuery(readListParams(search, AGENT_TASK_FILTERS), AGENT_TASK_FILTERS);
    expect(query({ scaduti: 'true' })).toContain('overdue=true');
    expect(query({ domande: 'true' })).toContain('questions=open');
    expect(query({ scaduti: 'forse' })).not.toContain('overdue');
    expect(OVERDUE_FILTER_HREF).toBe('/compiti?scaduti=true');
    expect(QUESTIONS_FILTER_HREF).toBe('/compiti?domande=true');
  });

  it('segnale e righe di Home e «Squadra»', () => {
    expect(SIGNAL_TEXT.QUESTIONS_TO_ANSWER.link('rnd').href).toBe(tasksHref({ agente: 'rnd', domande: 'true' }));
    expect(tasksHref({ agente: 'rnd', domande: 'true' })).toBe('/compiti?agente=rnd&domande=true');
    for (const text of [homeQuestionsText, homeOverdueText, agentQuestionsText]) {
      expect(text(0)).toBeNull();
      expect(text(1)).toContain('1 compito');
      expect(text(3)).toContain('3 compiti');
    }
  });

  it('scadenza passata: la dice l’API, con il rimando alla modifica; un compito in regola non ha avviso', () => {
    const html = renderToStaticMarkup(<AgentTaskOverdueNotice task={DEMO_QUESTIONS_TASK} />);
    expect(html).toContain('Scadenza passata');
    expect(html).toContain(`href="#${COMMANDS_ANCHOR}"`);
    expect(renderToStaticMarkup(<AgentTaskOverdueNotice task={DEMO_TASK_DETAIL} />)).toBe('');
    expect(renderToStaticMarkup(<AgentTaskOverdueNotice task={{ ...DEMO_QUESTIONS_TASK, editable: false }} />)).not.toContain('href=');
    const row = (overdue: boolean) => renderToStaticMarkup(<AgentTaskTable items={[{ ...DEMO_TASK, daysToDeadline: -2, overdue }]} />);
    expect(row(true)).toContain('<span class="ui-pill ui-pill-danger">scaduto da 2 giorni</span>');
    expect(row(false)).not.toContain('ui-pill-danger');
  });

  it('la demo si rende intera', () => {
    const html = renderToStaticMarkup(<QuestionsPreview />);
    expect(html).toContain('&lt;b&gt;Il markup resta testo.&lt;/b&gt;');
    expect(html).not.toContain('<b>Il markup');
  });
});
