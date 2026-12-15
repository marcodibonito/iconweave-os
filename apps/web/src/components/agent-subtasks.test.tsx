import { TASK_PROPOSAL_DISCARD_REASONS } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_SUBTASK_CHILD, DEMO_SUBTASK_PARENT, DEMO_SUBTASK_PROPOSALS, DEMO_SUBTASK_UPDATE } from '../app/anteprima-stile/subtasks-preview-data';
import { SubtasksPreview } from '../app/anteprima-stile/subtasks-preview';
import {
  childCountsText,
  closeWithOpenChildrenText,
  newSubtaskHref,
  parentParam,
  subtaskProposalOutcome,
  SUBTASKS_ANCHOR,
} from '../lib/agent-subtask-labels';
import { agentTaskCreateSpec } from '../lib/agent-task-forms';
import { prepare } from '../lib/crm-forms';
import { DISCARD_REASON_TEXT } from '../lib/task-planning-labels';
import { AgentSubtasksView, OpenChildrenNotice, SubtaskProposalList } from './agent-subtasks';
import { AgentTaskTimelineUpdateView } from './agent-task-conversation';
import { AgentTaskUpdateText } from './agent-task-update';
import { DEMO_UPDATE_OUTPUT } from '../app/anteprima-stile/tasks-preview-data';

// Sotto-compiti (puntata 88): sezione con figli, spesa della famiglia e «Crea un sotto-compito»; rimando al padre nella
// scheda di un figlio; conferma di chiusura di un padre con i figli aperti (restano aperti); proposte del CEO con l'esito
// in parole; titoli sempre testo semplice; modulo con il padre.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a>';

const form = (values: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

describe('sezione «Sotto-compiti»', () => {
  it('figli con agente, stato, spesa e rimando; totale della famiglia; «Crea un sotto-compito» col padre fisso', () => {
    const html = renderToStaticMarkup(<AgentSubtasksView task={DEMO_SUBTASK_PARENT} />);
    for (const child of DEMO_SUBTASK_PARENT.children) expect(html).toContain(`/compiti/${child.id}`);
    expect(html).toContain('3 sotto-compiti, 2 aperti');
    expect(html).toContain('Aperto dal CEO con una delega');
    expect(html).toContain('Questo compito e i suoi sotto-compiti');
    expect(html).toContain('prenotato');
    expect(html).toContain(`href="${newSubtaskHref(DEMO_SUBTASK_PARENT.id).replace('&', '&amp;')}"`);
    expect(html).toContain('ui-card-table');
    expect(html).toContain('chiudere questo compito non chiude i sotto-compiti');
  });

  it('nella scheda di un figlio: rimando al padre, nessun «Crea»; il padre è contesto, non un ordine', () => {
    const html = renderToStaticMarkup(<AgentSubtasksView task={DEMO_SUBTASK_CHILD} />);
    expect(html).toContain(`/compiti/${DEMO_SUBTASK_CHILD.parent?.id}#${SUBTASKS_ANCHOR}`);
    expect(html).toContain('non un ordine');
    expect(html).not.toContain('Crea un sotto-compito');
  });

  it('padre chiuso: niente «Crea»; titoli ostili restano testo', () => {
    const html = renderToStaticMarkup(
      <AgentSubtasksView task={{ ...DEMO_SUBTASK_PARENT, canHaveChildren: false, children: [{ ...DEMO_SUBTASK_PARENT.children[0]!, title: HOSTILE }] }} />,
    );
    expect(html).not.toContain('Crea un sotto-compito');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('href="https://esempio.invalid/x"');
  });
});

describe('chiusura di un padre con figli aperti', () => {
  it('la conferma elenca i figli aperti e dice che restano aperti; nulla per altri stati o senza figli aperti', () => {
    const html = renderToStaticMarkup(<OpenChildrenNotice task={DEMO_SUBTASK_PARENT} to="done" />);
    expect(html).toContain('Questi 2 sotto-compiti restano aperti');
    expect(html).toContain('Stimare i costi del lancio (demo)');
    expect(html).toContain('Preparare il messaggio del lancio (demo)');
    expect(html).not.toContain('Controllare l’ambiente di prova (demo)');
    expect(renderToStaticMarkup(<OpenChildrenNotice task={DEMO_SUBTASK_PARENT} to="cancelled" />)).toContain('restano aperti');
    expect(renderToStaticMarkup(<OpenChildrenNotice task={DEMO_SUBTASK_PARENT} to="blocked" />)).toBe('');
    expect(renderToStaticMarkup(<OpenChildrenNotice task={DEMO_SUBTASK_CHILD} to="done" />)).toBe('');
    expect(closeWithOpenChildrenText('done', 1)).toMatch(/^Questo sotto-compito resta aperto.* non lo chiude e non lo ferma/);
  });
});

describe('proposte di sotto-compiti del CEO', () => {
  it('ogni esito in parole: aperta con una delega, creata da accettare, scartata col motivo', () => {
    const html = renderToStaticMarkup(<SubtaskProposalList proposals={DEMO_SUBTASK_PROPOSALS} />);
    expect(html).toContain('Aperto con una delega');
    expect(html).toContain('Creato, da accettare');
    expect(html).toContain('Scartato: agente non ammesso');
    expect(html).toContain('Scartato: doppione');
    expect(html).toContain('Scartato: oltre il tetto del giorno');
    expect(renderToStaticMarkup(<SubtaskProposalList proposals={[]} />)).toBe('');
  });

  it('ogni motivo di scarto ha le sue parole', () => {
    for (const reason of TASK_PROPOSAL_DISCARD_REASONS) {
      expect(DISCARD_REASON_TEXT[reason].label.length).toBeGreaterThan(0);
      expect(subtaskProposalOutcome({ outcome: 'discarded', discardReason: reason, openedByDelegation: null }).label).toContain(DISCARD_REASON_TEXT[reason].label.toLowerCase());
    }
  });

  it('nella conversazione del padre e nel rapporto completo', () => {
    expect(renderToStaticMarkup(<AgentTaskTimelineUpdateView update={DEMO_SUBTASK_UPDATE} agentLabel="CEO" replyAction={null} />)).toContain('Sotto-compiti proposti dal CEO');
    const report = renderToStaticMarkup(<AgentTaskUpdateText output={DEMO_UPDATE_OUTPUT} subtaskProposals={DEMO_SUBTASK_PROPOSALS} />);
    expect(report).toContain('Aperto con una delega');
    const plain = renderToStaticMarkup(
      <AgentTaskUpdateText output={{ ...DEMO_UPDATE_OUTPUT, proposedSubtasks: [{ agentKey: 'cfo', title: HOSTILE, description: 'D', reason: 'R' }] }} />,
    );
    expect(plain).toContain('Sotto-compiti proposti dal CEO');
    expect(plain).not.toContain('<script>');
  });
});

describe('parole e modulo', () => {
  it('conteggi, parametro del padre e modulo con il padre', () => {
    expect(childCountsText(DEMO_SUBTASK_CHILD.childCounts)).toBeNull();
    expect(childCountsText({ ...DEMO_SUBTASK_PARENT.childCounts, total: 1, open: 0 })).toBe('1 sotto-compito, nessuno aperto');
    expect(parentParam(DEMO_SUBTASK_PARENT.id.toUpperCase())).toBe(DEMO_SUBTASK_PARENT.id);
    expect(parentParam('non-un-id')).toBeNull();
    expect(parentParam(undefined)).toBeNull();
    const values = { agentKey: 'cfo', title: 'Stimare', description: 'D', link: '', deadline: '', maxCostEur: '' };
    const withParent = prepare(agentTaskCreateSpec, form({ ...values, parentTaskId: DEMO_SUBTASK_PARENT.id }));
    expect(withParent.ok && withParent.input).toMatchObject({ parentTaskId: DEMO_SUBTASK_PARENT.id });
    const without = prepare(agentTaskCreateSpec, form(values));
    expect(without.ok && without.input).toMatchObject({ parentTaskId: '' });
  });

  it('la demo si rende con chiavi uniche', () => {
    const errors: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void errors.push(args.map(String).join(' '));
    try {
      const html = renderToStaticMarkup(<SubtasksPreview />);
      expect(html).toContain('sotto-compiti-demo');
    } finally {
      console.error = original;
    }
    expect(errors.filter((line) => /key/i.test(line))).toEqual([]);
  });
});
