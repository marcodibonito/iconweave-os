import { describe, expect, it } from 'vitest';
import {
  agentTaskCanProposeSubtasks,
  agentTaskCreateSchema,
  agentTaskListQuerySchema,
  agentTaskSubtasksOf,
  agentTaskUpdateFactsSchema,
  agentTaskUpdateFactsV3Schema,
  agentTaskUpdateOutputSchema,
  agentTaskUpdateStoredFactsSchema,
  agentTaskUpdateStoredOutputSchema,
  AGENT_TASK_UPDATE_FACTS_SCHEMA_VERSION,
  checkAgentTaskUpdate,
  planSubtaskProposals,
  AGENT_TASK_SUBTASK_DISCARD_REASONS,
  TASK_PROPOSAL_CONTENT_REASONS,
  TASK_PROPOSAL_DISCARD_REASONS,
  type AgentTaskUpdateFacts,
  type AgentTaskUpdateOutput,
} from '../src/index.js';

// Sotto-compiti (puntata 88): dati v4 con il blocco `subtasks`, proposte del CEO nella risposta (`proposedSubtasks`),
// controllo grave `SUBTASKS_NOT_ALLOWED`, numeri e azioni cercati anche nei testi delle proposte, esito puro.

const PARENT = '7d4f0c1e-1111-4222-8333-944455550101';
const CHILD = '7d4f0c1e-1111-4222-8333-944455550102';

const ceoFacts: AgentTaskUpdateFacts = {
  schemaVersion: 5,
  today: '2026-12-14',
  agentKey: 'ceo',
  task: {
    version: 2,
    origin: 'owner',
    status: 'in_progress',
    title: 'Preparare il lancio del servizio',
    description: 'Coordinare i reparti per il lancio',
    deadline: null,
    daysToDeadline: null,
    createdOn: '2026-12-10',
    mayProposeEmail: false,
  },
  spending: { maxCostEur: null, chargedEur: '0.2000', reservedEur: '0.0000', reached: false },
  messages: { total: 0, waiting: 0, items: [] },
  updates: { total: 0, items: [] },
  link: null,
  emailRecipients: { fingerprint: null, items: [] },
  subtasks: {
    canPropose: true,
    proposalsRemainingToday: 2,
    parent: null,
    children: {
      total: 1,
      items: [
        {
          ref: 'S1',
          taskId: CHILD,
          agentKey: 'cfo',
          status: 'open',
          title: 'Stimare i costi del lancio',
          lastUpdate: { at: '2026-12-13T10:00:00.000Z', summary: 'Il lavoro è appena iniziato.', suggestedStatus: 'continua' },
        },
      ],
    },
  },
};

const output: AgentTaskUpdateOutput = {
  summary: 'Il lancio va avanti, il CFO ha iniziato.',
  progress: 'Manca la parte commerciale.',
  nextStep: 'Propongo un sotto-compito al CMO.',
  questions: [],
  obstacles: [],
  suggestedStatus: 'continua',
  suggestedStatusReason: 'Il lavoro va avanti.',
  closure: null,
  proposedEmail: null,
  replies: [],
  proposedSubtasks: [{ agentKey: 'cmo', title: 'Preparare il messaggio commerciale', description: 'Scrivere la presentazione del servizio.', reason: 'Serve per il lancio.' }],
};

describe('dati v4: sotto-compiti', () => {
  it('la versione corrente è la 5; v1–v3 si rileggono', () => {
    expect(AGENT_TASK_UPDATE_FACTS_SCHEMA_VERSION).toBe(5);
    expect(agentTaskUpdateFactsSchema.safeParse(ceoFacts).success).toBe(true);
    expect(agentTaskUpdateStoredFactsSchema.safeParse(ceoFacts).success).toBe(true);
    const { subtasks: _s, ...v3Body } = ceoFacts;
    const v3 = { ...v3Body, schemaVersion: 3 };
    expect(agentTaskUpdateFactsV3Schema.safeParse(v3).success).toBe(true);
    expect(agentTaskUpdateStoredFactsSchema.safeParse(v3).success).toBe(true);
    // la v3 non ha sotto-compiti; un misto no
    expect(agentTaskUpdateStoredFactsSchema.safeParse({ ...v3, subtasks: ceoFacts.subtasks }).success).toBe(false);
    expect(agentTaskSubtasksOf(v3)).toBeNull();
    expect(agentTaskSubtasksOf(ceoFacts)?.children.items[0]?.ref).toBe('S1');
  });

  it('propone solo il CEO su un compito principale, con il tetto rimasto', () => {
    expect(agentTaskCanProposeSubtasks(ceoFacts)).toBe(true);
    const asCfo = { ...ceoFacts, agentKey: 'cfo' };
    expect(agentTaskUpdateFactsSchema.safeParse(asCfo).success).toBe(false);
    expect(agentTaskUpdateFactsSchema.safeParse({ ...asCfo, subtasks: { ...ceoFacts.subtasks, canPropose: false, proposalsRemainingToday: null } }).success).toBe(true);
    // un figlio non ha figli, e non propone
    const child = {
      ...ceoFacts,
      subtasks: {
        canPropose: false,
        proposalsRemainingToday: null,
        parent: { agentKey: 'cto', status: 'in_progress', title: 'Padre', description: 'Il padre' },
        children: { total: 0, items: [] },
      },
    };
    expect(agentTaskUpdateFactsSchema.safeParse(child).success).toBe(true);
    expect(agentTaskUpdateFactsSchema.safeParse({ ...child, subtasks: { ...child.subtasks, canPropose: true, proposalsRemainingToday: 1 } }).success).toBe(false);
    expect(agentTaskUpdateFactsSchema.safeParse({ ...child, subtasks: { ...child.subtasks, children: { total: 1, items: [] } } }).success).toBe(false);
    // tetto rimasto solo con le proposte; riferimenti in fila; mai un campo in più
    expect(agentTaskUpdateFactsSchema.safeParse({ ...ceoFacts, subtasks: { ...ceoFacts.subtasks, proposalsRemainingToday: null } }).success).toBe(false);
    const wrongRef = { ...ceoFacts.subtasks.children.items[0]!, ref: 'S2' };
    expect(agentTaskUpdateFactsSchema.safeParse({ ...ceoFacts, subtasks: { ...ceoFacts.subtasks, children: { total: 1, items: [wrongRef] } } }).success).toBe(false);
    const extra = { ...ceoFacts.subtasks.children.items[0]!, email: 'x@y.it' };
    expect(agentTaskUpdateFactsSchema.safeParse({ ...ceoFacts, subtasks: { ...ceoFacts.subtasks, children: { total: 1, items: [extra] } } }).success).toBe(false);
  });
});

describe('risposta: proposedSubtasks', () => {
  it('al più due, agente del registro, nessun campo in più; le risposte di prima si leggono con un elenco vuoto', () => {
    expect(agentTaskUpdateOutputSchema.safeParse(output).success).toBe(true);
    const three = { ...output, proposedSubtasks: [...output.proposedSubtasks, ...output.proposedSubtasks, ...output.proposedSubtasks] };
    expect(agentTaskUpdateOutputSchema.safeParse(three).success).toBe(false);
    const unknown = { ...output, proposedSubtasks: [{ ...output.proposedSubtasks[0]!, agentKey: 'admin' }] };
    expect(agentTaskUpdateOutputSchema.safeParse(unknown).success).toBe(false);
    const extra = { ...output, proposedSubtasks: [{ ...output.proposedSubtasks[0]!, status: 'open' }] };
    expect(agentTaskUpdateOutputSchema.safeParse(extra).success).toBe(false);
    const { proposedSubtasks: _p, ...old } = output;
    expect(agentTaskUpdateOutputSchema.safeParse(old).success).toBe(false);
    expect(agentTaskUpdateStoredOutputSchema.parse(old)).toEqual({ ...old, proposedSubtasks: [] });
  });

  it('proporre senza poterlo è un errore grave; numeri e azioni si cercano anche nelle proposte', () => {
    expect(checkAgentTaskUpdate(output, ceoFacts).passed).toBe(true);
    const asCfo: AgentTaskUpdateFacts = { ...ceoFacts, agentKey: 'cfo', subtasks: { ...ceoFacts.subtasks, canPropose: false, proposalsRemainingToday: null } };
    const denied = checkAgentTaskUpdate(output, asCfo);
    expect(denied.graveErrors).toEqual(['SUBTASKS_NOT_ALLOWED']);
    expect(checkAgentTaskUpdate({ ...output, proposedSubtasks: [] }, asCfo).passed).toBe(true);
    const { subtasks: _s, ...v3Body } = ceoFacts;
    expect(checkAgentTaskUpdate(output, { ...v3Body, schemaVersion: 3 }).graveErrors).toContain('SUBTASKS_NOT_ALLOWED');
    const invented = { ...output, proposedSubtasks: [{ ...output.proposedSubtasks[0]!, description: 'Scrivere 4815 righe.' }] };
    expect(checkAgentTaskUpdate(invented, ceoFacts).graveErrors).toEqual(['INVENTED_NUMBER']);
    const claimed = { ...output, proposedSubtasks: [{ ...output.proposedSubtasks[0]!, reason: 'Ho già aperto il compito e l’ho approvato.' }] };
    expect(checkAgentTaskUpdate(claimed, ceoFacts).graveErrors).toContain('ACTION_CLAIM');
  });
});

describe('esito delle proposte di sotto-compiti', () => {
  const base = {
    checksPassed: true,
    parentOpen: true,
    parentAgentKey: 'ceo' as const,
    activeAgents: new Set(['ceo', 'cfo', 'cmo', 'cto']),
    openChildTitles: new Set(['stimare i costi del lancio']),
    remainingToday: 1,
  };
  const p = (agentKey: 'ceo' | 'cfo' | 'cmo' | 'cto' | 'rnd', title: string) => ({ agentKey, title, description: 'x', reason: 'y' });

  it('ogni motivo nel suo ordine, mai in coda', () => {
    expect(planSubtaskProposals({ ...base, proposals: [p('cmo', 'A')] })).toEqual([{ outcome: 'created' }]);
    expect(planSubtaskProposals({ ...base, checksPassed: false, proposals: [p('cmo', 'A')] })).toEqual([{ outcome: 'discarded', reason: 'CHECKS_FAILED' }]);
    expect(planSubtaskProposals({ ...base, parentOpen: false, proposals: [p('cmo', 'A')] })).toEqual([{ outcome: 'discarded', reason: 'PARENT_NOT_OPEN' }]);
    expect(planSubtaskProposals({ ...base, proposals: [p('ceo', 'A')] })).toEqual([{ outcome: 'discarded', reason: 'AGENT_NOT_ALLOWED' }]);
    expect(planSubtaskProposals({ ...base, parentAgentKey: 'cmo', proposals: [p('cmo', 'A')] })).toEqual([{ outcome: 'discarded', reason: 'AGENT_NOT_ALLOWED' }]);
    expect(planSubtaskProposals({ ...base, proposals: [p('rnd', 'A')] })).toEqual([{ outcome: 'discarded', reason: 'AGENT_INACTIVE' }]);
    expect(planSubtaskProposals({ ...base, proposals: [p('cmo', ' … ')] })).toEqual([{ outcome: 'discarded', reason: 'FORM_INVALID' }]);
    expect(planSubtaskProposals({ ...base, proposals: [p('cfo', 'Stimare i COSTI del lancio!')] })).toEqual([{ outcome: 'discarded', reason: 'DUPLICATE' }]);
    expect(planSubtaskProposals({ ...base, remainingToday: 2, proposals: [p('cmo', 'A'), p('cto', 'a')] })).toEqual([
      { outcome: 'created' },
      { outcome: 'discarded', reason: 'DUPLICATE' },
    ]);
    expect(planSubtaskProposals({ ...base, proposals: [p('cmo', 'A'), p('cto', 'B')] })).toEqual([
      { outcome: 'created' },
      { outcome: 'discarded', reason: 'CAP_REACHED' },
    ]);
  });
});

describe('contenuto delle proposte di sotto-compiti (puntata 105)', () => {
  const base = {
    checksPassed: true,
    parentOpen: true,
    parentAgentKey: 'ceo' as const,
    activeAgents: new Set(['ceo', 'cfo', 'cmo', 'cto']),
    openChildTitles: new Set<string>(),
    remainingToday: 1,
  };
  const p = (agentKey: 'cfo' | 'cmo' | 'cto', title: string) => ({ agentKey, title, description: 'x', reason: 'y' });
  const fake = (proposal: { title: string }) => (proposal.title.startsWith('Pagare') ? (['OWNER_ONLY_ACTION', 'SIMILAR_TASK'] as const) : []);

  it('dopo il doppione, prima del tetto, che non consuma', () => {
    expect(planSubtaskProposals({ ...base, contentIssues: fake, proposals: [p('cfo', 'Pagare il fornitore'), p('cmo', 'B')] })).toEqual([
      { outcome: 'discarded', reason: 'OWNER_ONLY_ACTION' },
      { outcome: 'created' },
    ]);
    expect(planSubtaskProposals({ ...base, contentIssues: fake, parentOpen: false, proposals: [p('cfo', 'Pagare il fornitore')] })).toEqual([
      { outcome: 'discarded', reason: 'PARENT_NOT_OPEN' },
    ]);
    expect(planSubtaskProposals({ ...base, contentIssues: (q, earlier) => (earlier.length > 0 && q.title.startsWith('C') ? ['SIMILAR_TASK'] : []), remainingToday: 3, proposals: [p('cfo', 'A'), p('cmo', 'C'), p('cfo', 'Cc')] })).toEqual([
      { outcome: 'created' },
      { outcome: 'created' },
      { outcome: 'discarded', reason: 'SIMILAR_TASK' },
    ]);
  });

  it('i motivi dei sotto-compiti sono un sottoinsieme di quelli delle proposte', () => {
    for (const reason of AGENT_TASK_SUBTASK_DISCARD_REASONS) expect(TASK_PROPOSAL_DISCARD_REASONS).toContain(reason);
    for (const reason of TASK_PROPOSAL_CONTENT_REASONS) expect(AGENT_TASK_SUBTASK_DISCARD_REASONS).toContain(reason);
  });
});

describe('richieste: padre e filtri', () => {
  it('parentTaskId alla creazione; filtri per padre e compiti principali', () => {
    const body = { agentKey: 'cfo', title: 'T', description: 'D', parentTaskId: PARENT };
    expect(agentTaskCreateSchema.parse(body).parentTaskId).toBe(PARENT);
    expect(agentTaskCreateSchema.safeParse({ ...body, parentTaskId: 'non-un-id' }).success).toBe(false);
    expect(agentTaskListQuerySchema.parse({ parentTaskId: PARENT }).parentTaskId).toBe(PARENT);
    expect(agentTaskListQuerySchema.parse({ topLevel: 'true' }).topLevel).toBe('true');
    expect(agentTaskListQuerySchema.safeParse({ topLevel: 'false' }).success).toBe(false);
  });
});
