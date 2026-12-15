import { describe, expect, it } from 'vitest';
import {
  AGENT_TASK_MESSAGE_STATES,
  agentTaskMessageState,
  agentTaskNoteCreateSchema,
  agentTaskListQuerySchema,
  agentTaskUpdateFactsSchema,
  agentTaskUpdateMessagesOf,
  agentTaskUpdateOutputSchema,
  agentTaskUpdateStoredOutputSchema,
  agentTaskUpdateTexts,
  checkAgentTaskUpdate,
  parseAgentReportChecks,
  parseAgentReportOutput,
  type AgentTaskUpdateFacts,
  type AgentTaskUpdateOutput,
} from '../src/index.js';

// Conversazione nel compito (puntata 87): dati v3 con i messaggi «M1»…, risposte del modello `replies`, controlli
// `UNKNOWN_REF` (grave) e `QUESTION_UNANSWERED` (avviso), stato del messaggio calcolato alla lettura.

const N1 = '7d4f0c1e-1111-4222-8333-944455550001';
const N2 = '7d4f0c1e-1111-4222-8333-944455550002';

const facts: AgentTaskUpdateFacts = {
  schemaVersion: 5,
  today: '2026-12-12',
  agentKey: 'cto',
  task: {
    version: 2,
    origin: 'owner',
    status: 'in_progress',
    title: 'Ridurre i tempi delle prove',
    description: 'Le prove sul database durano troppo',
    deadline: null,
    daysToDeadline: null,
    createdOn: '2026-12-01',
    mayProposeEmail: false,
  },
  spending: { maxCostEur: null, chargedEur: '0.1000', reservedEur: '0.0000', reached: false },
  messages: {
    total: 2,
    waiting: 1,
    items: [
      {
        ref: 'M1',
        noteId: N2,
        at: '2026-12-11T10:00:00.000Z',
        text: 'Quali prove sono più lente?',
        replyTo: 'U1',
        repliesToOlderUpdate: false,
        expectsAnswer: true,
        answered: false,
        declinesClosure: false,
      },
      {
        ref: 'M2',
        noteId: N1,
        at: '2026-12-10T10:00:00.000Z',
        text: 'Parti dalle prove del worker',
        replyTo: null,
        repliesToOlderUpdate: false,
        expectsAnswer: false,
        answered: false,
        declinesClosure: false,
      },
    ],
  },
  updates: {
    total: 1,
    items: [
      {
        ref: 'U1',
        at: '2026-12-10T12:00:00.000Z',
        summary: 'Ho guardato le prove.',
        nextStep: 'Misurare le durate.',
        suggestedStatus: 'continua',
        questions: ['Quali prove contano di più?'],
        reportId: '7d4f0c1e-1111-4222-8333-944455550009',
      },
    ],
  },
  link: null,
  emailRecipients: { fingerprint: null, items: [] },
  subtasks: { canPropose: false, proposalsRemainingToday: null, parent: null, children: { total: 0, items: [] } },
};

const output: AgentTaskUpdateOutput = {
  summary: 'Il compito è in corso.',
  progress: 'Risultano descritte le prove lente.',
  nextStep: 'Misurare le durate delle prove del worker.',
  questions: [],
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'Il lavoro va avanti.',
  closure: null,
  proposedEmail: null,
  replies: [{ messageRef: 'M1', answer: 'Secondo i dati le più lente sono quelle del worker; serve misurarle.' }],
  proposedSubtasks: [],
};

describe('dati v3: messaggi del proprietario', () => {
  it('forma chiusa: riferimenti in fila, replyTo solo verso un aggiornamento dei dati, mai entrambe le indicazioni', () => {
    expect(agentTaskUpdateFactsSchema.parse(facts)).toEqual(facts);
    const items = facts.messages.items;
    const swap = (patch: Partial<(typeof items)[number]>) => ({ ...facts, messages: { ...facts.messages, items: [{ ...items[0], ...patch }, items[1]] } });
    expect(agentTaskUpdateFactsSchema.safeParse(swap({ ref: 'M3' })).success).toBe(false);
    expect(agentTaskUpdateFactsSchema.safeParse(swap({ replyTo: 'U2' })).success).toBe(false);
    expect(agentTaskUpdateFactsSchema.safeParse(swap({ replyTo: 'U1', repliesToOlderUpdate: true })).success).toBe(false);
    expect(agentTaskUpdateFactsSchema.safeParse(swap({ noteId: 'non-un-id' })).success).toBe(false);
    expect(agentTaskUpdateFactsSchema.safeParse({ ...facts, messages: { ...facts.messages, extra: 1 } }).success).toBe(false);
    // al più 10 messaggi
    const many = Array.from({ length: 11 }, (_, i) => ({ ...items[1], ref: `M${i + 1}`, noteId: `7d4f0c1e-1111-4222-8333-9444555501${String(i).padStart(2, '0')}` }));
    expect(agentTaskUpdateFactsSchema.safeParse({ ...facts, messages: { total: 11, waiting: 0, items: many } }).success).toBe(false);
  });

  it('i messaggi si leggono dai dati salvati; dai v1 e v2 (note) nessuno', () => {
    expect(agentTaskUpdateMessagesOf(facts).map((item) => [item.ref, item.noteId])).toEqual([
      ['M1', N2],
      ['M2', N1],
    ]);
    expect(agentTaskUpdateMessagesOf({ schemaVersion: 2, notes: { total: 0, items: [] } })).toEqual([]);
    expect(agentTaskUpdateMessagesOf(null)).toEqual([]);
  });
});

describe('risposta: replies', () => {
  it('al più 5, testo semplice fino a 800 caratteri, mai due risposte allo stesso messaggio', () => {
    expect(agentTaskUpdateOutputSchema.parse(output)).toEqual(output);
    expect(agentTaskUpdateOutputSchema.safeParse({ ...output, replies: [...output.replies, { messageRef: 'M1', answer: 'Ancora.' }] }).success).toBe(false);
    expect(agentTaskUpdateOutputSchema.safeParse({ ...output, replies: [{ messageRef: 'M1', answer: 'x'.repeat(801) }] }).success).toBe(false);
    expect(agentTaskUpdateOutputSchema.safeParse({ ...output, replies: [{ messageRef: 'M1', answer: '<b>no</b>' }] }).success).toBe(false);
    const six = Array.from({ length: 6 }, (_, i) => ({ messageRef: `M${i + 1}`, answer: 'Sì.' }));
    expect(agentTaskUpdateOutputSchema.safeParse({ ...output, replies: six }).success).toBe(false);
    const { replies: _none, ...old } = output;
    expect(agentTaskUpdateOutputSchema.safeParse(old).success).toBe(false);
    expect(agentTaskUpdateStoredOutputSchema.parse(old)).toEqual({ ...old, replies: [] });
    const { proposedEmail: _e, ...older } = old;
    expect(parseAgentReportOutput('cto.task_update', older)).toEqual({ ...older, proposedEmail: null, replies: [] });
    expect(agentTaskUpdateTexts(output)).toContain(output.replies[0]?.answer);
  });
});

describe('controlli delle risposte', () => {
  it('risposte buone: tutti superati, nessun avviso', () => {
    const checks = checkAgentTaskUpdate(output, facts);
    expect(checks).toMatchObject({ passed: true, graveErrors: [], warnings: [] });
    expect(parseAgentReportChecks('cto.task_update', checks)).toEqual(checks);
  });

  it('riferimento sconosciuto: UNKNOWN_REF grave', () => {
    const checks = checkAgentTaskUpdate({ ...output, replies: [{ messageRef: 'M9', answer: 'Risposta.' }] }, facts);
    expect(checks.passed).toBe(false);
    expect(checks.graveErrors).toContain('UNKNOWN_REF');
    expect(checks.results.find((r) => r.check === 'reply_refs')?.details).toEqual(['M9']);
  });

  it('numeri inventati e azioni affermate anche nelle risposte sono gravi', () => {
    const invented = checkAgentTaskUpdate({ ...output, replies: [{ messageRef: 'M1', answer: 'Le prove lente sono 4127.' }] }, facts);
    expect(invented.graveErrors).toContain('INVENTED_NUMBER');
    const acted = checkAgentTaskUpdate({ ...output, replies: [{ messageRef: 'M1', answer: 'Ho modificato il tetto di spesa come chiedevi.' }] }, facts);
    expect(acted.graveErrors).toContain('ACTION_CLAIM');
  });

  it('messaggio in attesa senza risposta: QUESTION_UNANSWERED, solo avviso', () => {
    const checks = checkAgentTaskUpdate({ ...output, replies: [] }, facts);
    expect(checks.passed).toBe(true);
    expect(checks.warnings).toEqual(['QUESTION_UNANSWERED']);
    expect(checks.results.find((r) => r.check === 'questions_answered')).toMatchObject({ severity: 'warning', passed: false, details: ['M1'] });
    // un messaggio già risposto non chiede altro
    const answered = { ...facts, messages: { ...facts.messages, waiting: 0, items: facts.messages.items.map((m) => ({ ...m, answered: true })) } };
    expect(checkAgentTaskUpdate({ ...output, replies: [] }, answered).warnings).toEqual([]);
  });

  it('dati senza messaggi (v1 e v2): ogni risposta è un riferimento sconosciuto', () => {
    const v2 = { schemaVersion: 2, notes: { total: 0, items: [] } };
    expect(checkAgentTaskUpdate(output, v2).graveErrors).toContain('UNKNOWN_REF');
    expect(checkAgentTaskUpdate({ ...output, replies: [] }, v2).passed).toBe(true);
  });
});

describe('stato del messaggio', () => {
  it('in attesa, risposto, chiuso senza risposta, nessuno', () => {
    expect(AGENT_TASK_MESSAGE_STATES).toEqual(['waiting', 'answered', 'closed_without_answer', 'none']);
    expect(agentTaskMessageState({ expectsAnswer: true, answered: false, taskStatus: 'open' })).toBe('waiting');
    expect(agentTaskMessageState({ expectsAnswer: true, answered: false, taskStatus: 'blocked' })).toBe('waiting');
    expect(agentTaskMessageState({ expectsAnswer: true, answered: true, taskStatus: 'done' })).toBe('answered');
    expect(agentTaskMessageState({ expectsAnswer: false, answered: true, taskStatus: 'open' })).toBe('answered');
    for (const status of ['done', 'rejected', 'cancelled'] as const) {
      expect(agentTaskMessageState({ expectsAnswer: true, answered: false, taskStatus: status })).toBe('closed_without_answer');
    }
    expect(agentTaskMessageState({ expectsAnswer: false, answered: false, taskStatus: 'open' })).toBe('none');
  });
});

describe('richieste', () => {
  it('messaggio: risposta a un aggiornamento facoltativa, «aspetto una risposta» spento per difetto', () => {
    expect(agentTaskNoteCreateSchema.parse({ body: 'Ciao' })).toEqual({ body: 'Ciao', expectsAnswer: false });
    expect(agentTaskNoteCreateSchema.parse({ body: 'Ciao', replyToReportId: N1, expectsAnswer: true })).toEqual({ body: 'Ciao', replyToReportId: N1, expectsAnswer: true });
    expect(agentTaskNoteCreateSchema.safeParse({ body: 'Ciao', replyToReportId: 'x' }).success).toBe(false);
    expect(agentTaskNoteCreateSchema.safeParse({ body: 'Ciao', expectsAnswer: 'sì' }).success).toBe(false);
  });

  it('elenco dei compiti: filtro dei messaggi in attesa', () => {
    expect(agentTaskListQuerySchema.parse({ waiting: 'true' })).toMatchObject({ waiting: 'true' });
    expect(agentTaskListQuerySchema.safeParse({ waiting: 'false' }).success).toBe(false);
  });
});
