import { AGENT_TASK_MESSAGE_STATES, agentTaskNoteCreateSchema } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_MESSAGE_ANSWERED,
  DEMO_MESSAGE_CLOSED,
  DEMO_MESSAGE_WAITING,
  DEMO_REPLY_CHECKS,
  DEMO_REPLY_INPUT,
  DEMO_REPLY_OUTPUT,
  DEMO_TIMELINE,
  DEMO_TIMELINE_CLOSED,
} from '../app/anteprima-stile/conversation-preview-data';
import { agentTaskNoteSpec } from '../lib/agent-task-forms';
import {
  homeMessagesText,
  MESSAGE_STATE,
  messageStateOf,
  sentMessageTexts,
  waitingMessagesText,
} from '../lib/agent-task-conversation-labels';
import { AGENT_TASK_FILTERS, taskUpdateChecksSummary, TASK_UPDATE_CHECK_TEXT } from '../lib/agent-task-labels';
import { prepare } from '../lib/crm-forms';
import { AgentTaskMessageView, AgentTaskTimeline } from './agent-task-conversation';
import { AgentTaskUpdateText } from './agent-task-update';

// Conversazione nel compito (puntata 87): messaggi e risposte sempre come testo semplice, stato in parole, «Rispondi»
// solo sotto un aggiornamento completato e solo su un compito aperto, modulo letto con lo schema dei contratti.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a> https://esempio.invalid/y';
const noop = async () => undefined;

const form = (values: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

describe('conversazione: testo semplice', () => {
  it('messaggio e risposta dell’agente non diventano markup né collegamenti', () => {
    const html = renderToStaticMarkup(
      <AgentTaskMessageView
        message={{ ...DEMO_MESSAGE_ANSWERED, body: HOSTILE, answer: { reportId: DEMO_MESSAGE_ANSWERED.answer!.reportId, answeredAt: '2026-11-27T08:00:30.000Z', text: HOSTILE } }}
      />,
    );
    expect(html).not.toContain('<script');
    expect(html).not.toContain('href="https://esempio.invalid');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('Risposta dell’agente');
    expect(html).toContain('scritto da un modello');
    expect(html).toContain(`/rapporti/${DEMO_MESSAGE_ANSWERED.answer!.reportId}`);
  });

  it('risposte nell’aggiornamento: testo semplice, il messaggio dai dati inviati, avviso senza errore grave', () => {
    const html = renderToStaticMarkup(
      <AgentTaskUpdateText
        output={{ ...DEMO_REPLY_OUTPUT, replies: [{ messageRef: 'M2', answer: HOSTILE }, { messageRef: 'M9', answer: 'altro' }] }}
        checks={DEMO_REPLY_CHECKS}
        input={DEMO_REPLY_INPUT}
      />,
    );
    expect(html).not.toContain('<script');
    expect(html).toContain('Risposte ai tuoi messaggi');
    expect(html).toContain('Sì, le spese di rappresentanza');
    expect(html).toContain('Messaggio M9, che l’agente non ha ricevuto.');
    expect(html).toContain('un messaggio è rimasto senza risposta');
    expect(html).toContain(TASK_UPDATE_CHECK_TEXT.questions_answered.title);
  });

  it('i testi dei messaggi inviati si leggono in modo difensivo', () => {
    expect(sentMessageTexts(DEMO_REPLY_INPUT).get('M1')).toBe(DEMO_MESSAGE_WAITING.body);
    expect(sentMessageTexts({ messages: { items: [{ ref: 1, text: 'x' }, null, { ref: 'M3', text: {} }] } }).size).toBe(0);
    expect(sentMessageTexts(null).size).toBe(0);
    expect(sentMessageTexts({ schemaVersion: 2, notes: { total: 1, items: [] } }).size).toBe(0);
  });
});

describe('conversazione: cronologia', () => {
  it('messaggi e aggiornamenti in ordine, stato in parole, «Rispondi» solo sotto gli aggiornamenti completati', () => {
    const html = renderToStaticMarkup(<AgentTaskTimeline items={DEMO_TIMELINE} agentLabel="CFO" replyAction={noop} />);
    expect(html).toContain(MESSAGE_STATE.waiting.label);
    expect(html).toContain(MESSAGE_STATE.answered.label);
    expect(html.indexOf(DEMO_MESSAGE_WAITING.body.slice(0, 20))).toBeLessThan(html.indexOf(DEMO_MESSAGE_ANSWERED.body.slice(0, 20)));
    expect(html.match(/>Rispondi</g)?.length).toBe(2);
    expect(html).toContain('In risposta all’aggiornamento');
    expect(html).toContain('Errori gravi');
  });

  it('compito chiuso: nessun «Rispondi», messaggio chiuso senza risposta', () => {
    const html = renderToStaticMarkup(
      <AgentTaskTimeline items={[...DEMO_TIMELINE_CLOSED, DEMO_TIMELINE[1]!]} agentLabel="CFO" replyAction={null} />,
    );
    expect(html).not.toContain('>Rispondi<');
    expect(html).toContain(MESSAGE_STATE.closed_without_answer.label);
    expect(DEMO_MESSAGE_CLOSED.answerState).toBe('closed_without_answer');
  });

  it('cronologia vuota detta in parole', () => {
    expect(renderToStaticMarkup(<AgentTaskTimeline items={[]} agentLabel="CFO" replyAction={null} />)).toContain('Nessun messaggio');
  });
});

describe('conversazione: parole e modulo', () => {
  it('ogni stato del messaggio ha un’etichetta; uno sconosciuto resta il codice', () => {
    for (const state of AGENT_TASK_MESSAGE_STATES) expect(MESSAGE_STATE[state].label).not.toBe('');
    expect(messageStateOf('altro').label).toBe('altro');
  });

  it('il modulo legge testo, casella e aggiornamento con lo schema dei contratti', () => {
    const reportId = DEMO_MESSAGE_ANSWERED.answer!.reportId;
    const read = prepare(agentTaskNoteSpec, form({ body: 'Ciao', expectsAnswer: 'on', replyToReportId: reportId }));
    expect(read).toMatchObject({ ok: true, input: { body: 'Ciao', expectsAnswer: true, replyToReportId: reportId } });
    const plain = prepare(agentTaskNoteSpec, form({ body: 'Nota' }));
    expect(plain).toMatchObject({ ok: true, input: { body: 'Nota', expectsAnswer: false } });
    if (plain.ok) expect(plain.input).not.toHaveProperty('replyToReportId');
    expect(prepare(agentTaskNoteSpec, form({ body: 'x', replyToReportId: 'non-un-id' })).ok).toBe(false);
    expect(agentTaskNoteCreateSchema.safeParse({ body: 'x' }).success).toBe(true);
  });

  it('riga della Home e segno dell’elenco solo quando serve', () => {
    expect(homeMessagesText({ waitingMessagesOverdue: 0, closedWithoutAnswerRecent: 0 })).toBeNull();
    expect(homeMessagesText({ waitingMessagesOverdue: 2, closedWithoutAnswerRecent: 1 })).toBe(
      '2 messaggi aspettano una risposta da oltre 24 ore; 1 messaggio chiuso senza risposta negli ultimi 7 giorni.',
    );
    expect(waitingMessagesText(0)).toBeNull();
    expect(waitingMessagesText(1)).toBe('1 messaggio in attesa di risposta');
  });

  it('filtro dell’elenco verso l’API e riepilogo dei controlli con l’avviso', () => {
    expect(AGENT_TASK_FILTERS.find((filter) => filter.param === 'attesa')).toMatchObject({ apiParam: 'waiting', values: ['true'] });
    expect(taskUpdateChecksSummary(DEMO_REPLY_CHECKS)).toMatchObject({ tone: 'warning' });
    expect(taskUpdateChecksSummary({ passed: false, graveErrors: ['UNKNOWN_REF'] }).label).toContain('risposte a messaggi mai ricevuti');
  });
});
