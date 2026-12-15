import { describe, expect, it } from 'vitest';
import {
  AGENT_TASK_CLOSURE_STATE_VALUES,
  AGENT_TASK_UPDATE_LIMITS,
  agentTaskClosureAcceptSchema,
  agentTaskClosureDeclineSchema,
  agentTaskClosureRefs,
  agentTaskListQuerySchema,
  agentTaskUpdateFactsSchema,
  agentTaskUpdateFactsV4Schema,
  agentTaskUpdateOutputSchema,
  agentTaskUpdateStoredFactsSchema,
  agentTaskUpdateStoredOutputSchema,
  type AgentTaskUpdateFacts,
  type AgentTaskUpdateOutput,
  agentTaskUpdateTexts,
  checkAgentTaskUpdate,
  parseAgentReportChecks,
  parseAgentReportOutput,
  reviewCeoClaims,
} from '../src/index.js';
import { expectSameAsCheck } from './ceo-claims-helper.js';

// Chiusura proposta dall'agente (puntata 91): `closure` nella risposta se e solo se `da_chiudere`, riferimenti ai dati
// inviati, controlli, dati v5 con le versioni precedenti rileggibili, richieste di accettazione e rinvio.

const NOTE = '7d4f0c1e-1111-4222-8333-944455550201';
const CHILD = '7d4f0c1e-1111-4222-8333-944455550202';
const UPDATE = '7d4f0c1e-1111-4222-8333-944455550203';

const facts: AgentTaskUpdateFacts = {
  schemaVersion: 5,
  today: '2026-12-15',
  agentKey: 'ceo',
  task: { version: 2, origin: 'owner', status: 'in_progress', title: 'Preparare il lancio', description: 'Coordinare i reparti', deadline: null, daysToDeadline: null, createdOn: '2026-12-10', mayProposeEmail: false },
  spending: { maxCostEur: null, chargedEur: '0.2000', reservedEur: '0.0000', reached: false },
  messages: {
    total: 1,
    waiting: 0,
    items: [{ ref: 'M1', noteId: NOTE, at: '2026-12-14T09:00:00.000Z', text: 'Il testo va bene', replyTo: null, repliesToOlderUpdate: false, expectsAnswer: false, answered: false, declinesClosure: false }],
  },
  updates: { total: 1, items: [{ ref: 'U1', at: '2026-12-13T09:00:00.000Z', summary: 'Ho letto il compito.', nextStep: 'Scrivere il testo.', suggestedStatus: 'continua', questions: [], reportId: UPDATE }] },
  link: null,
  emailRecipients: { fingerprint: null, items: [] },
  subtasks: { canPropose: true, proposalsRemainingToday: 2, parent: null, children: { total: 1, items: [{ ref: 'S1', taskId: CHILD, agentKey: 'cfo', status: 'done', title: 'Stimare i costi', lastUpdate: null }] } },
};

const closing: AgentTaskUpdateOutput = {
  summary: 'Il compito sembra concluso.',
  progress: 'Il testo va bene e la stima c’è.',
  nextStep: 'Propongo di chiudere.',
  questions: [],
  obstacles: [],
  suggestedStatus: 'da_chiudere',
  suggestedStatusReason: 'I dati mostrano che il lavoro è finito.',
  proposedEmail: null,
  replies: [],
  proposedSubtasks: [],
  closure: {
    results: [
      { text: 'Il testo va bene al proprietario.', refs: ['M1', 'U1'] },
      { text: 'La stima dei costi risulta conclusa.', refs: ['S1'] },
    ],
    leftOpen: [],
  },
};
const closure = closing.closure!;
const withClosure = (patch: Partial<typeof closure>): AgentTaskUpdateOutput => ({ ...closing, closure: { ...closure, ...patch } });

describe('forma della chiusura', () => {
  it('obbligatoria con «da chiudere», vietata con gli altri stati', () => {
    expect(agentTaskUpdateOutputSchema.parse(closing)).toEqual(closing);
    expect(agentTaskUpdateOutputSchema.safeParse({ ...closing, closure: null }).success).toBe(false);
    const { closure: _c, ...missing } = closing;
    expect(agentTaskUpdateOutputSchema.safeParse(missing).success).toBe(false);
    for (const suggestedStatus of ['continua', 'bloccato'] as const) {
      expect(agentTaskUpdateOutputSchema.safeParse({ ...closing, suggestedStatus }).success).toBe(false);
      expect(agentTaskUpdateOutputSchema.safeParse({ ...closing, suggestedStatus, closure: null }).success).toBe(true);
    }
  });

  it('da 1 a 5 risultati con 1–3 riferimenti, al più 5 cose aperte, testo semplice coi tetti, nessun campo in più', () => {
    const one = closure.results[0]!;
    const ok = (patch: Partial<typeof closure>) => agentTaskUpdateOutputSchema.safeParse(withClosure(patch)).success;
    expect(ok({ results: [] })).toBe(false);
    expect(ok({ results: Array.from({ length: 5 }, () => one) })).toBe(true);
    expect(ok({ results: Array.from({ length: 6 }, () => one) })).toBe(false);
    expect(ok({ results: [{ ...one, refs: [] }] })).toBe(false);
    expect(ok({ results: [{ ...one, refs: ['M1', 'U1', 'S1', 'M1'] }] })).toBe(false);
    expect(ok({ results: [{ ...one, text: 'x'.repeat(AGENT_TASK_UPDATE_LIMITS.closureResult + 1) }] })).toBe(false);
    expect(ok({ results: [{ ...one, text: '<b>fatto</b>' }] })).toBe(false);
    expect(ok({ leftOpen: Array.from({ length: 5 }, () => 'Una cosa') })).toBe(true);
    expect(ok({ leftOpen: Array.from({ length: 6 }, () => 'Una cosa') })).toBe(false);
    expect(agentTaskUpdateOutputSchema.safeParse({ ...closing, closure: { ...closure, done: true } }).success).toBe(false);
  });

  it('un vecchio «da chiudere» senza `closure` si rilegge e non è una proposta', () => {
    const { closure: _c, ...old } = closing;
    expect(agentTaskUpdateStoredOutputSchema.parse(old)).toEqual({ ...old, closure: null });
    expect(parseAgentReportOutput('ceo.task_update', old)).toEqual({ ...old, closure: null });
    expect(parseAgentReportOutput('ceo.task_update', closing)).toEqual(closing);
    expect(checkAgentTaskUpdate({ ...closing, closure: null }, facts)).toMatchObject({ passed: true, warnings: [] });
    // Una proposta senza «da chiudere» non si legge nemmeno tra i salvati.
    expect(agentTaskUpdateStoredOutputSchema.safeParse({ ...closing, suggestedStatus: 'continua' }).success).toBe(false);
  });
});

describe('dati v5', () => {
  it('la v5 porta il rapporto degli aggiornamenti e il segno del rinvio; la v4 si rilegge, un misto no', () => {
    expect(agentTaskUpdateFactsSchema.parse(facts)).toEqual(facts);
    const v4 = {
      ...facts,
      schemaVersion: 4,
      messages: { ...facts.messages, items: facts.messages.items.map(({ declinesClosure: _d, ...item }) => item) },
      updates: { ...facts.updates, items: facts.updates.items.map(({ reportId: _r, ...item }) => item) },
    };
    expect(agentTaskUpdateFactsV4Schema.safeParse(v4).success).toBe(true);
    expect(agentTaskUpdateStoredFactsSchema.safeParse(v4).success).toBe(true);
    expect(agentTaskUpdateFactsSchema.safeParse(v4).success).toBe(false);
    expect(agentTaskUpdateStoredFactsSchema.safeParse({ ...facts, schemaVersion: 4 }).success).toBe(false);
    expect(agentTaskUpdateStoredFactsSchema.safeParse({ ...v4, schemaVersion: 5 }).success).toBe(false);
    expect([...agentTaskClosureRefs(facts)]).toEqual([
      ['M1', { kind: 'message', id: NOTE }],
      ['S1', { kind: 'subtask', id: CHILD }],
      ['U1', { kind: 'update', id: UPDATE }],
    ]);
    expect(agentTaskClosureRefs(v4).get('U1')).toEqual({ kind: 'update', id: null });
    expect(agentTaskClosureRefs('rotto').size).toBe(0);
  });
});

describe('controlli della chiusura', () => {
  it('riferimenti noti, nulla di aperto: superati senza avvisi', () => {
    const checks = checkAgentTaskUpdate(closing, facts);
    expect(checks).toMatchObject({ passed: true, graveErrors: [], warnings: [] });
    expect(parseAgentReportChecks('ceo.task_update', checks)).toEqual(checks);
    expect(agentTaskUpdateTexts(withClosure({ leftOpen: ['Resta il volantino'] }))).toEqual(expect.arrayContaining([closure.results[0]!.text, 'Resta il volantino']));
  });

  it('riferimento sconosciuto: grave, una volta sola anche con una risposta sbagliata', () => {
    const checks = checkAgentTaskUpdate({ ...withClosure({ results: [{ text: 'Fatto.', refs: ['M9'] }] }), replies: [{ messageRef: 'M8', answer: 'Sì.' }] }, facts);
    expect(checks.passed).toBe(false);
    expect(checks.graveErrors).toEqual(['UNKNOWN_REF']);
    expect(checks.results.find((r) => r.check === 'closure_refs')?.details).toEqual(['M9']);
  });

  it('numeri inventati e azioni affermate anche nei testi nuovi', () => {
    expect(checkAgentTaskUpdate(withClosure({ results: [{ text: 'Risultano 4127 contatti.', refs: ['M1'] }] }), facts).graveErrors).toEqual(['INVENTED_NUMBER']);
    expect(checkAgentTaskUpdate(withClosure({ leftOpen: ['Mancano 4127 righe.'] }), facts).graveErrors).toEqual(['INVENTED_NUMBER']);
    expect(checkAgentTaskUpdate(withClosure({ results: [{ text: 'Ho inviato il testo.', refs: ['M1'] }] }), facts).graveErrors).toEqual(['ACTION_CLAIM']);
  });

  it('figli aperti e messaggi in attesa: avvisi, la proposta vale; senza proposta nessun avviso di chiusura', () => {
    const open: AgentTaskUpdateFacts = {
      ...facts,
      messages: { total: 1, waiting: 1, items: facts.messages.items.map((item) => ({ ...item, expectsAnswer: true })) },
      subtasks: { ...facts.subtasks, children: { total: 1, items: facts.subtasks.children.items.map((item) => ({ ...item, status: 'open' as const })) } },
    };
    const checks = checkAgentTaskUpdate(closing, open);
    expect(checks.passed).toBe(true);
    expect(checks.warnings).toEqual(['QUESTION_UNANSWERED', 'CLOSURE_WITH_OPEN_SUBTASKS', 'CLOSURE_WITH_WAITING_MESSAGES']);
    expect(checks.results.find((r) => r.check === 'closure_subtasks')?.details).toEqual(['S1']);
    expect(checkAgentTaskUpdate({ ...closing, replies: [{ messageRef: 'M1', answer: 'Sì.' }] }, open).warnings).toEqual(['CLOSURE_WITH_OPEN_SUBTASKS']);
    expect(checkAgentTaskUpdate({ ...closing, suggestedStatus: 'continua', closure: null }, open).warnings).toEqual(['QUESTION_UNANSWERED']);
  });
});

describe('riscontro dell’audit su un aggiornamento del CEO', () => {
  it('stessi errori gravi del controllo, chiusura compresa', () => {
    expectSameAsCheck('ceo.task_update', closing, facts, checkAgentTaskUpdate(closing, facts));
  });

  it('riferimenti, email e sotto-compiti falliti sono discordanze, mai un’eccezione', () => {
    const review = (output: AgentTaskUpdateOutput, over: AgentTaskUpdateFacts = facts) =>
      reviewCeoClaims({ taskKey: 'ceo.task_update', facts: over, inputHash: 'h', recomputedHash: 'h', output, audit: null });
    const refs = review({ ...withClosure({ results: [{ text: 'Fatto.', refs: ['M9'] }] }), replies: [{ messageRef: 'M8', answer: 'Sì.' }] });
    expect(refs).toMatchObject({ outcome: 'discrepancy', discrepancies: [{ code: 'UNKNOWN_REF', count: 2, details: ['M8', 'M9'] }] });
    const email = review({ ...closing, proposedEmail: { recipientRef: 'R1', subject: 'Sconto', body: 'Uno sconto: scriva a altro@example.org', reason: 'Serve.' } });
    expect(email.discrepancies.map((item) => item.code)).toEqual(['COMMERCIAL_TERMS', 'CONTACT_DATA']);
    const denied = review(
      { ...closing, proposedSubtasks: [{ agentKey: 'cmo', title: 'Altro', description: 'Altro lavoro.', reason: 'Serve.' }] },
      { ...facts, subtasks: { ...facts.subtasks, canPropose: false, proposalsRemainingToday: null } },
    );
    expect(denied.discrepancies.map((item) => item.code)).toEqual(['SUBTASKS_NOT_ALLOWED']);
  });
});

describe('richieste', () => {
  it('accettare vuole la proposta e la versione, rimandare anche che cosa manca; filtro dell’elenco', () => {
    const body = { reportId: UPDATE, expectedVersion: 2 };
    expect(agentTaskClosureAcceptSchema.parse(body)).toEqual(body);
    expect(agentTaskClosureAcceptSchema.safeParse({ expectedVersion: 2 }).success).toBe(false);
    expect(agentTaskClosureAcceptSchema.safeParse({ ...body, reason: 'x' }).success).toBe(false);
    expect(agentTaskClosureDeclineSchema.parse({ ...body, reason: ' Manca il testo ' })).toEqual({ ...body, reason: 'Manca il testo' });
    expect(agentTaskClosureDeclineSchema.safeParse({ ...body, reason: '   ' }).error?.issues[0]?.path).toEqual(['reason']);
    expect(agentTaskClosureDeclineSchema.safeParse(body).success).toBe(false);
    expect(agentTaskListQuerySchema.parse({ closure: 'pending' })).toMatchObject({ closure: 'pending' });
    expect(agentTaskListQuerySchema.safeParse({ closure: 'true' }).success).toBe(false);
    expect([...AGENT_TASK_CLOSURE_STATE_VALUES]).toEqual(['pending', 'accepted', 'declined', 'superseded']);
  });
});
