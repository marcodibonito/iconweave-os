import { describe, expect, it } from 'vitest';
import {
  AGENT_TASK_CLOSURE_STATES,
  AGENT_TASK_STATUSES,
  type AgentTaskClosureStateInput,
  agentTaskClosureState,
  CLOSURE_PENDING_TASK_STATUSES,
  HEARTBEAT_SKIP_CODES,
  isAgentTaskTransitionAllowed,
} from '../src/index.js';

// Stato della chiusura proposta dall'agente (puntata 91): una sola regola per scheda, elenco, riepilogo, battito e squadra.

const REQUESTED = new Date('2026-12-15T10:00:00.000Z');
const before = new Date(REQUESTED.getTime() - 1);
const after = new Date(REQUESTED.getTime() + 1);

type Over = { update?: Partial<AgentTaskClosureStateInput['update']>; task?: Partial<AgentTaskClosureStateInput['task']> } & Partial<Omit<AgentTaskClosureStateInput, 'update' | 'task'>>;
const state = ({ update, task, ...over }: Over = {}) =>
  agentTaskClosureState({
    update: { completed: true, checksPassed: true, hasClosure: true, requestedAt: REQUESTED, taskVersion: 3, ...update },
    task: { status: 'in_progress', version: 3, updatedAt: before, ...task },
    newerCompletedUpdate: false,
    accepted: false,
    declined: false,
    latestOwnerNoteAt: null,
    ...over,
  });

describe('stato della chiusura proposta', () => {
  it('in attesa: ultimo aggiornamento completato, controlli superati, compito attivo e non cambiato', () => {
    expect(state()).toBe('pending');
    expect(state({ latestOwnerNoteAt: before })).toBe('pending');
    expect(state({ task: { updatedAt: REQUESTED } })).toBe('pending');
  });

  it('nessuna proposta: aggiornamento non completato, controlli falliti o senza `closure`', () => {
    expect(state({ update: { completed: false } })).toBeNull();
    expect(state({ update: { checksPassed: false } })).toBeNull();
    expect(state({ update: { hasClosure: false } })).toBeNull();
    // Nemmeno una decisione registrata fa nascere una proposta che non c'è.
    expect(state({ update: { checksPassed: false }, accepted: true })).toBeNull();
  });

  it('superata: aggiornamento più recente, compito cambiato, messaggio del proprietario dopo', () => {
    expect(state({ newerCompletedUpdate: true })).toBe('superseded');
    expect(state({ task: { version: 4 } })).toBe('superseded');
    expect(state({ task: { updatedAt: after } })).toBe('superseded');
    expect(state({ latestOwnerNoteAt: after })).toBe('superseded');
    // Allo stesso istante il messaggio non è nei dati dell'agente (entrano solo quelli scritti prima).
    expect(state({ latestOwnerNoteAt: REQUESTED })).toBe('superseded');
    expect(state({ update: { taskVersion: null } })).toBe('superseded');
  });

  it('in attesa solo sui compiti attivi, uno per uno', () => {
    for (const status of AGENT_TASK_STATUSES) {
      expect(state({ task: { status } })).toBe((CLOSURE_PENDING_TASK_STATUSES as readonly string[]).includes(status) ? 'pending' : 'superseded');
    }
    expect(CLOSURE_PENDING_TASK_STATUSES).toEqual(['open', 'in_progress', 'blocked']);
    // Da bloccato la proposta aspetta ma non si accetta: la transizione non esiste, come a mano.
    expect(isAgentTaskTransitionAllowed('blocked', 'done')).toBe(false);
    expect(isAgentTaskTransitionAllowed('open', 'done')).toBe(true);
    expect(isAgentTaskTransitionAllowed('in_progress', 'done')).toBe(true);
  });

  it('accettata e rimandata restano tali anche quando il compito va avanti', () => {
    const moved: Over = { newerCompletedUpdate: true, latestOwnerNoteAt: after, task: { status: 'done', version: 4, updatedAt: after } };
    expect(state({ ...moved, accepted: true })).toBe('accepted');
    expect(state({ ...moved, declined: true })).toBe('declined');
    expect(AGENT_TASK_CLOSURE_STATES).toEqual(['pending', 'accepted', 'declined', 'superseded']);
  });

  it('il salto del battito viene dopo l’aggiornamento in corso e prima di «nulla di nuovo»', () => {
    expect(HEARTBEAT_SKIP_CODES.slice(-5)).toEqual(['UPDATE_PENDING', 'CLOSURE_PENDING', 'QUESTIONS_PENDING', 'UPDATES_FAILING', 'NOTHING_NEW']);
  });
});
