import {
  TASK_PLANNING_CHECK_KINDS,
  TASK_PLANNING_DATA_GROUPS,
  TASK_PLANNING_GRAVE_ERRORS,
  TASK_PROPOSAL_DISCARD_REASONS,
  taskPlanningFactsSchema,
  taskPlanningLinkables,
  taskPlanningOutputSchema,
} from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_PLANNING_CHECKS,
  DEMO_PLANNING_GRAVE_CHECKS,
  DEMO_PLANNING_GRAVE_OUTPUT,
  DEMO_PLANNING_GRAVE_PROPOSALS,
  DEMO_PLANNING_INPUT,
  DEMO_PLANNING_OUTPUT,
  DEMO_PLANNING_PROPOSALS,
  DEMO_PROPOSED_TASK,
  DEMO_TASK_PROPOSAL_LIMITS,
} from '../app/anteprima-stile/tasks-preview-data';
import { prepare } from '../lib/crm-forms';
import { IDLE } from '../lib/form-state';
import { agentTaskAcceptSpec } from '../lib/agent-task-forms';
import { PLANNING_FIELD_TEXT, REPORT_FILTER_ORDER, reportTask } from '../lib/agent-report-labels';
import {
  DISCARD_REASON_TEXT,
  discardReasonText,
  PLANNING_CHECK_TEXT,
  PLANNING_DATA_GROUP_TEXT,
  PLANNING_GRAVE_ERROR_TEXT,
  PLANNING_TASK,
  planningValueText,
  proposalLinkText,
  proposalsCountText,
  proposedCountText,
} from '../lib/task-planning-labels';
import { taskProposalCapText } from '../lib/task-proposal-cap-labels';
import { ProposedTasksGroup } from './proposed-tasks';
import { TaskPlanningText } from './task-planning';

// Proposte di compito del CEO nell'interfaccia: etichette complete per dati, controlli e motivi di scarto; testo del
// modello sempre semplice; collegamenti solo dal codice; con un errore grave nessun compito; decisione del proprietario
// con la scelta esplicita del battito; tetto detto «proposto» finché la policy non lo fissa.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a> https://esempio.invalid/y';

interface Def {
  type: string;
  shape?: Record<string, { _zod: { def: Def } }>;
  innerType?: { _zod: { def: Def } };
  element?: { _zod: { def: Def } };
}
const defOf = (schema: unknown): Def => (schema as { _zod: { def: Def } })._zod.def;
function schemaPaths(def: Def, path: string, out: string[]): void {
  if (def.type === 'nullable' || def.type === 'optional') return schemaPaths(defOf(def.innerType), path, out);
  if (path) out.push(path);
  if (def.type === 'object') {
    for (const [key, child] of Object.entries(def.shape ?? {})) schemaPaths(defOf(child), path ? `${path}.${key}` : key, out);
  } else if (def.type === 'array') {
    const element = defOf(def.element);
    const inner = element.type === 'nullable' || element.type === 'optional' ? defOf(element.innerType) : element;
    if (inner.type === 'object') for (const [key, child] of Object.entries(inner.shape ?? {})) schemaPaths(defOf(child), `${path}[].${key}`, out);
  }
}

const form = (values: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const noop = async () => IDLE;

describe('proposte di compito del CEO: etichette', () => {
  it('ogni gruppo e ogni campo dei dati inviati ha un’etichetta', () => {
    expect(Object.keys(PLANNING_DATA_GROUP_TEXT).sort()).toEqual([...TASK_PLANNING_DATA_GROUPS].sort());
    const paths: string[] = [];
    schemaPaths(defOf(taskPlanningFactsSchema), '', paths);
    expect(paths.length).toBeGreaterThan(40);
    expect(paths.filter((path) => !Object.hasOwn(PLANNING_FIELD_TEXT, path))).toEqual([]);
  });

  it('ogni controllo, errore grave e motivo di scarto ha le sue parole; codice sconosciuto resta leggibile', () => {
    expect(Object.keys(PLANNING_CHECK_TEXT).sort()).toEqual([...TASK_PLANNING_CHECK_KINDS].sort());
    expect(Object.keys(PLANNING_GRAVE_ERROR_TEXT).sort()).toEqual([...TASK_PLANNING_GRAVE_ERRORS].sort());
    expect(Object.keys(DISCARD_REASON_TEXT).sort()).toEqual([...TASK_PROPOSAL_DISCARD_REASONS].sort());
    expect(discardReasonText('ALTRO').text).toContain('ALTRO');
    expect(reportTask(PLANNING_TASK).title).toBe('Proposte di compito del CEO');
    expect(REPORT_FILTER_ORDER).toContain(PLANNING_TASK);
  });

  it('valori in parole col codice accanto; conteggi e collegamenti', () => {
    expect(planningValueText('tasks.items[].agentKey', 'cfo')).toContain('(cfo)');
    expect(planningValueText('linkables.opportunities.items[].stage', 'proposal')).toBe('Offerta (proposal)');
    expect(proposalsCountText(DEMO_PLANNING_PROPOSALS)).toBe('3 proposte: una è nata come compito, 2 scartate.');
    expect(proposalsCountText([])).toBe('Il CEO non ha proposto compiti.');
    const sent = taskPlanningLinkables(DEMO_PLANNING_INPUT);
    const initiative = '00000000-0000-4000-8000-00000000f030';
    // tipo e titolo dai dati inviati, rimando dal codice, riferimento solo tra parentesi
    expect(proposalLinkText({ kind: 'initiative', id: initiative }, 'I1', sent)).toEqual({
      label: 'Iniziativa «Nuovo servizio di manutenzione (demo)» (riferimento I1)',
      href: `/iniziative/${initiative}`,
    });
    // riferimento noto ai dati ma senza collegamento salvato: il codice lo traduce lo stesso
    expect(proposalLinkText(null, 'O1', sent)).toEqual({ label: 'Trattativa «Rinnovo del sito (demo)» (riferimento O1)', href: '/crm/trattative/00000000-0000-4000-8000-00000000f031' });
    // senza i dati inviati: tipo e rimando, mai il riferimento come nome
    expect(proposalLinkText({ kind: 'initiative', id: initiative }, 'I1').label).toBe('Iniziativa senza titolo nei dati inviati (riferimento I1)');
    // riferimento sconosciuto: testo, detto come tale
    expect(proposalLinkText(null, 'O9', sent)).toEqual({ label: 'Riferimento «O9» non riconosciuto: i dati inviati non lo contengono, nessun collegamento', href: null });
    expect(proposalLinkText(null, null).href).toBeNull();
    expect(proposedCountText(1)).toContain('Un compito');
    expect(proposedCountText(2)).toContain('2 compiti');
  });

  it('il tetto è detto proposto finché la policy non lo fissa', () => {
    expect(taskProposalCapText(DEMO_TASK_PROPOSAL_LIMITS)).toContain('proposto, non approvato');
    expect(taskProposalCapText({ dailyTaskProposalCap: 1, dailyTaskProposalCapIsProposed: false })).toBe('1 compito proposto dal CEO al giorno (fissato nella policy)');
  });

  it('i dati dimostrativi passano gli schemi dei contratti', () => {
    expect(taskPlanningOutputSchema.safeParse(DEMO_PLANNING_OUTPUT).success).toBe(true);
    expect(taskPlanningOutputSchema.safeParse(DEMO_PLANNING_GRAVE_OUTPUT).success).toBe(true);
  });
});

describe('proposte di compito del CEO: resa', () => {
  it('una nata, una oltre il tetto, un doppione: esiti dal codice e rimando al compito', () => {
    const html = renderToStaticMarkup(
      <TaskPlanningText output={DEMO_PLANNING_OUTPUT} checks={DEMO_PLANNING_CHECKS} proposals={DEMO_PLANNING_PROPOSALS} input={DEMO_PLANNING_INPUT} />,
    );
    expect(html).toContain('Nata come compito');
    expect(html).toContain('Iniziativa «Nuovo servizio di manutenzione (demo)» (riferimento I1)');
    expect(html).toContain('href="/iniziative/00000000-0000-4000-8000-00000000f030"');
    expect(html).not.toContain('Iniziativa I1');
    expect(html).toContain('Scartata');
    expect(html).toContain(`href="/compiti/${DEMO_PROPOSED_TASK.id}"`);
    expect(html).toContain('href="/compiti?stato=proposed"');
  });

  it('ogni motivo di scarto compare in parole', () => {
    const html = renderToStaticMarkup(<TaskPlanningText output={DEMO_PLANNING_OUTPUT} proposals={DEMO_PLANNING_PROPOSALS} />);
    for (const reason of ['CAP_REACHED', 'DUPLICATE'] as const) expect(html).toContain(DISCARD_REASON_TEXT[reason].label.toLowerCase().split(' ')[0]);
  });

  it('con un errore grave nessun compito nasce: niente rimandi a compiti, riferimento non riconosciuto come testo', () => {
    const html = renderToStaticMarkup(
      <TaskPlanningText output={DEMO_PLANNING_GRAVE_OUTPUT} checks={DEMO_PLANNING_GRAVE_CHECKS} proposals={DEMO_PLANNING_GRAVE_PROPOSALS} input={DEMO_PLANNING_INPUT} />,
    );
    expect(html).not.toContain('Nata come compito proposto');
    expect(html).not.toContain('href="/compiti/');
    expect(html).not.toContain('href="/compiti?stato=proposed"');
    expect(html).toContain('Riferimento «O9» non riconosciuto: i dati inviati non lo contengono');
    expect(html).not.toContain('href="/crm/trattative/');
    expect(html).toContain('nessuna è nata come compito');
    expect(html).toContain(PLANNING_CHECK_TEXT.refs.title);
  });

  it('il testo del modello resta testo semplice', () => {
    const output = { ...DEMO_PLANNING_OUTPUT, summary: HOSTILE, notes: [HOSTILE], proposals: [{ ...DEMO_PLANNING_OUTPUT.proposals[0]!, reason: HOSTILE }] };
    const html = renderToStaticMarkup(<TaskPlanningText output={output} />);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('href="https://esempio.invalid');
    expect(html).toContain('&lt;script&gt;');
  });

  it('gruppo «Proposti dal CEO»: motivo come testo, rimando al rapporto, due comandi, tetto proposto', () => {
    const task = { ...DEMO_PROPOSED_TASK, title: HOSTILE, proposedBy: { ...DEMO_PROPOSED_TASK.proposedBy!, reason: HOSTILE } };
    const html = renderToStaticMarkup(
      <ProposedTasksGroup tasks={[task]} total={1} failed={false} accept={noop} reject={noop} limits={DEMO_TASK_PROPOSAL_LIMITS} />,
    );
    expect(html).toContain('id="proposti-dal-ceo"');
    expect(html).toContain('Accetta');
    expect(html).toContain('Rifiuta');
    expect(html).toContain(`href="/rapporti/${DEMO_PROPOSED_TASK.proposedBy!.reportId}"`);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('proposto, non approvato');
    const empty = renderToStaticMarkup(<ProposedTasksGroup tasks={[]} total={0} failed={false} accept={noop} reject={noop} limits={null} />);
    expect(empty).toContain('Nessun compito proposto');
    const failed = renderToStaticMarkup(<ProposedTasksGroup tasks={[]} total={0} failed accept={noop} reject={noop} limits={null} />);
    expect(failed).toContain('Non riesco a leggere');
  });
});

describe('accettare un compito proposto', () => {
  it('la scelta del battito è obbligatoria e arriva come booleano', () => {
    const missing = prepare(agentTaskAcceptSpec, form({ expectedVersion: '1', heartbeatEnabled: '' }));
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.state.fieldErrors.heartbeatEnabled).toBeDefined();
    const on = prepare(agentTaskAcceptSpec, form({ expectedVersion: '1', heartbeatEnabled: 'on', reason: '  ' }));
    expect(on.ok && on.input).toEqual({ to: 'open', expectedVersion: 1, heartbeatEnabled: true, mayProposeEmail: false });
    const off = prepare(agentTaskAcceptSpec, form({ expectedVersion: '2', heartbeatEnabled: 'off', reason: 'Va bene' }));
    expect(off.ok && off.input).toEqual({ to: 'open', expectedVersion: 2, heartbeatEnabled: false, mayProposeEmail: false, reason: 'Va bene' });
    const email = prepare(agentTaskAcceptSpec, form({ expectedVersion: '2', heartbeatEnabled: 'off', mayProposeEmail: 'on' }));
    expect(email.ok && email.input).toMatchObject({ to: 'open', mayProposeEmail: true });
  });
});
