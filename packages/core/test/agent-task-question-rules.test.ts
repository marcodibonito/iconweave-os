import { describe, expect, it } from 'vitest';
import { AGENT_TASK_STATUSES, type AgentTaskQuestionUpdate, openAgentTaskQuestions, type OpenAgentTaskQuestionsInput } from '../src/index.js';

// Domande di un agente senza risposta (puntata 92): una sola regola per l'avviso Telegram, il segno e il filtro.

const at = (minutes: number) => new Date(Date.parse('2026-12-15T10:00:00.000Z') + minutes * 60_000);
const update = (reportId: string, minutes: number, questionCount: number): AgentTaskQuestionUpdate => ({
  reportId,
  requestedAt: at(minutes),
  finishedAt: at(minutes + 1),
  questionCount,
});
const open = (over: Partial<OpenAgentTaskQuestionsInput> = {}) =>
  openAgentTaskQuestions({ taskStatus: 'in_progress', updates: [update('a', 0, 2)], latestOwnerNoteAt: null, closurePending: false, ...over });

describe('domande senza risposta', () => {
  it('l’ultimo aggiornamento fa domande e il proprietario non ha scritto ⇒ aperte', () => {
    expect(open()).toEqual({ roundReportId: 'a', latestReportId: 'a' });
    expect(open({ latestOwnerNoteAt: at(-1) })).toEqual({ roundReportId: 'a', latestReportId: 'a' });
  });

  it('nessun aggiornamento, nessuna domanda o ultimo aggiornamento senza domande ⇒ niente', () => {
    expect(open({ updates: [] })).toBeNull();
    expect(open({ updates: [update('a', 0, 0)] })).toBeNull();
    expect(open({ updates: [update('a', 0, 2), update('b', 10, 0)] })).toBeNull();
  });

  it('un messaggio dalla richiesta in poi le chiude, anche nello stesso istante', () => {
    for (const minutes of [0, 5]) expect(open({ latestOwnerNoteAt: at(minutes) })).toBeNull();
  });

  it('un giro, un soggetto: gli aggiornamenti successivi non lo cambiano finché il proprietario non scrive', () => {
    const updates = [update('c', 20, 1), update('a', 0, 2), update('b', 10, 3)];
    expect(open({ updates })).toEqual({ roundReportId: 'a', latestReportId: 'c' });
    // Un aggiornamento senza domande in mezzo non apre né chiude un giro.
    expect(open({ updates: [update('z', -10, 0), ...updates] })).toEqual({ roundReportId: 'a', latestReportId: 'c' });
    // Dopo una risposta alle prime domande il giro riparte dalla prima domanda successiva.
    expect(open({ updates, latestOwnerNoteAt: at(5) })).toEqual({ roundReportId: 'b', latestReportId: 'c' });
    expect(open({ updates, latestOwnerNoteAt: at(25) })).toBeNull();
  });

  it('solo un compito attivo; con una chiusura in attesa vale quella', () => {
    const states = AGENT_TASK_STATUSES.filter((taskStatus) => open({ taskStatus }) !== null);
    expect([...states].sort()).toEqual(['blocked', 'in_progress', 'open']);
    expect(open({ closurePending: true })).toBeNull();
  });

  it('a parità di istante l’ordine è quello degli identificativi, comunque arrivino', () => {
    const tie = [update('b', 0, 1), update('a', 0, 1)];
    expect(open({ updates: tie })).toEqual({ roundReportId: 'a', latestReportId: 'b' });
    expect(open({ updates: [...tie].reverse() })).toEqual({ roundReportId: 'a', latestReportId: 'b' });
  });
});
