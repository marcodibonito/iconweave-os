import { AGENT_TASK_CLOSURE_STATE_VALUES, AGENT_TASK_UPDATE_WARNINGS, type AgentTaskClosureResponse } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  DEMO_CLOSURE_ACCEPTED,
  DEMO_CLOSURE_BLOCKED,
  DEMO_CLOSURE_DECLINED,
  DEMO_CLOSURE_HISTORY,
  DEMO_CLOSURE_MESSAGE,
  DEMO_CLOSURE_PENDING,
  DEMO_CLOSURE_SUPERSEDED,
  DEMO_CLOSURE_TASK,
  DEMO_CLOSURE_TASK_PARENT,
  DEMO_CLOSURE_WARNINGS,
} from '../app/anteprima-stile/closure-preview-data';
import { ClosurePreview } from '../app/anteprima-stile/closure-preview';
import { DEMO_TASK, DEMO_UPDATE_OUTPUT } from '../app/anteprima-stile/tasks-preview-data';
import { SIGNAL_TEXT, tasksHref } from '../lib/agent-overview-labels';
import {
  agentClosuresText,
  CLOSURE_BLOCKED_TEXT,
  CLOSURE_FILTER_HREF,
  CLOSURE_PENDING_LABEL,
  CLOSURE_STATE,
  closureRefLink,
  closureWarningText,
  homeClosuresText,
} from '../lib/agent-task-closure-labels';
import { agentTaskClosureAcceptSpec, agentTaskClosureDeclineSpec } from '../lib/agent-task-forms';
import { AGENT_TASK_ERROR_OUTCOMES, AGENT_TASK_FILTERS, agentTaskOutcomeMessage, skipText } from '../lib/agent-task-labels';
import { prepare } from '../lib/crm-forms';
import { apiListQuery, readListParams } from '../lib/list-params';
import { AgentTaskClosureView, ClosureAcceptForm, ClosureDeclineForm } from './agent-task-closure';
import { AgentTaskMessageView, AgentTaskTimeline } from './agent-task-conversation';
import { AgentTaskHistory, AgentTaskTable } from './agent-tasks';
import { AgentTaskUpdateText } from './agent-task-update';

// Chiusura proposta dall'agente (puntata 91): testo del modello sempre come testo semplice con l'avvertenza, riferimenti
// come rimandi solo quando una pagina c'è, comandi solo mentre aspetta, filtro e numeri verso l'API, esiti noti.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a>';
const REPORT = DEMO_CLOSURE_PENDING.reportId;
const noop = async () => undefined;
const view = (closure: AgentTaskClosureResponse, task = DEMO_CLOSURE_TASK) =>
  renderToStaticMarkup(<AgentTaskClosureView task={task} closure={closure} accept={noop} decline={noop} />);
const form = (values: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

describe('riquadro della chiusura proposta', () => {
  it('in attesa: risultati, rimandi ai dati, avvertenza e le due decisioni', () => {
    const html = view(DEMO_CLOSURE_PENDING);
    expect(html).toContain(CLOSURE_STATE.pending.label);
    expect(html).toContain('scritto da un modello');
    expect(html).toContain('Chiudi il compito');
    expect(html).toContain('Non ancora');
    expect(html).toContain(`/rapporti/${REPORT}`);
    expect(html).toContain('#messaggio-');
    expect(html).toContain('Nulla, secondo l’agente.');
    for (const Form of [ClosureAcceptForm, ClosureDeclineForm]) {
      const fields = renderToStaticMarkup(<Form task={DEMO_CLOSURE_TASK} closure={DEMO_CLOSURE_PENDING} action={noop} />);
      expect(fields).toContain(`name="expectedVersion" value="${DEMO_CLOSURE_TASK.version}"`);
      expect(fields).toContain(`name="reportId" value="${REPORT}"`);
    }
  });

  it('testi ostili del modello e del proprietario restano testo', () => {
    const closure: AgentTaskClosureResponse = { ...DEMO_CLOSURE_DECLINED, results: [{ text: HOSTILE, refs: [{ ref: HOSTILE, kind: 'unknown', id: null }] }], leftOpen: [HOSTILE], declineReason: HOSTILE };
    const html = view(closure) + renderToStaticMarkup(<AgentTaskUpdateText output={{ ...DEMO_UPDATE_OUTPUT, suggestedStatus: 'da_chiudere', closure: { results: [{ text: HOSTILE, refs: ['M1'] }], leftOpen: [HOSTILE] } }} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('href="https://esempio.invalid');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('Chiusura proposta: che cosa risulta fatto');
  });

  it('avvisi in parole e sotto-compiti aperti elencati nella conferma', () => {
    const html = view(DEMO_CLOSURE_WARNINGS, DEMO_CLOSURE_TASK_PARENT);
    for (const warning of DEMO_CLOSURE_WARNINGS.warnings) expect(html).toContain(closureWarningText(warning));
    const confirm = renderToStaticMarkup(<ClosureAcceptForm task={DEMO_CLOSURE_TASK_PARENT} closure={DEMO_CLOSURE_WARNINGS} action={noop} />);
    expect(confirm).toContain('Questo sotto-compito resta aperto');
    expect(confirm).toContain('Raccogliere i preventivi dei fornitori');
    expect(renderToStaticMarkup(<ClosureAcceptForm task={DEMO_CLOSURE_TASK} closure={DEMO_CLOSURE_PENDING} action={noop} />)).not.toContain('resta aperto');
    for (const warning of AGENT_TASK_UPDATE_WARNINGS.filter((code) => code.startsWith('CLOSURE_'))) expect(closureWarningText(warning)).not.toBe(warning);
  });

  it('bloccato: solo «Non ancora», con il perché; decisa o superata: nessun comando', () => {
    const blocked = view(DEMO_CLOSURE_BLOCKED);
    expect(blocked).toContain(CLOSURE_BLOCKED_TEXT);
    expect(blocked).not.toContain('Chiudi il compito');
    expect(blocked).toContain('Non ancora');
    for (const closure of [DEMO_CLOSURE_ACCEPTED, DEMO_CLOSURE_DECLINED, DEMO_CLOSURE_SUPERSEDED]) {
      const html = view(closure);
      expect(html).toContain(CLOSURE_STATE[closure.state].label);
      expect(html).not.toContain('<button');
    }
    expect(view(DEMO_CLOSURE_DECLINED)).toContain(DEMO_CLOSURE_DECLINED.declineReason);
    // Quella che non vale più sta in una riga: niente testi del modello.
    expect(view(DEMO_CLOSURE_SUPERSEDED)).not.toContain(DEMO_CLOSURE_PENDING.results[1]!.text);
  });

  it('riferimenti: rimando solo con un identificativo, altrimenti testo', () => {
    expect(closureRefLink({ ref: 'M1', kind: 'message', id: 'a' }, 't').href).toBe('/compiti/t?perPaginaNote=tutti#messaggio-a');
    expect(closureRefLink({ ref: 'S1', kind: 'subtask', id: 's' }, 't').href).toBe('/compiti/s');
    expect(closureRefLink({ ref: 'U1', kind: 'update', id: 'r' }, 't').href).toBe('/rapporti/r');
    expect(closureRefLink({ ref: 'U1', kind: 'update', id: null }, 't')).toEqual({ label: 'U1', href: null });
    const html = renderToStaticMarkup(<AgentTaskTimeline items={[{ kind: 'message', at: DEMO_CLOSURE_MESSAGE.createdAt, message: DEMO_CLOSURE_MESSAGE }]} agentLabel="CFO" replyAction={null} />);
    expect(html).toContain(`id="messaggio-${DEMO_CLOSURE_MESSAGE.id}"`);
  });
});

describe('elenco, storia, conversazione, numeri', () => {
  it('segno nell’elenco solo con la proposta in attesa, rimando al riquadro', () => {
    const html = renderToStaticMarkup(<AgentTaskTable items={[DEMO_CLOSURE_TASK]} />);
    expect(html).toContain(CLOSURE_PENDING_LABEL);
    expect(html).toContain(`/compiti/${DEMO_CLOSURE_TASK.id}#chiusura`);
    expect(renderToStaticMarkup(<AgentTaskTable items={[DEMO_TASK]} />)).not.toContain(CLOSURE_PENDING_LABEL);
  });

  it('storia e conversazione dicono da dove viene la decisione', () => {
    const history = renderToStaticMarkup(<AgentTaskHistory transitions={DEMO_CLOSURE_HISTORY} />);
    expect(history.match(/Chiusura proposta dall’agente e accettata da te/g)).toHaveLength(1);
    expect(renderToStaticMarkup(<AgentTaskMessageView message={DEMO_CLOSURE_MESSAGE} />)).toContain('Hai risposto «non ancora» alla chiusura proposta');
    expect(renderToStaticMarkup(<AgentTaskMessageView message={{ ...DEMO_CLOSURE_MESSAGE, declinesClosure: false }} />)).not.toContain('non ancora');
  });

  it('filtro `?chiusura=true` ⇒ `closure=pending`; valori estranei ignorati', () => {
    const query = apiListQuery(readListParams({ chiusura: 'true' }, AGENT_TASK_FILTERS), AGENT_TASK_FILTERS);
    expect(new URLSearchParams(query).get('closure')).toBe('pending');
    expect(apiListQuery(readListParams({ chiusura: 'pending' }, AGENT_TASK_FILTERS), AGENT_TASK_FILTERS)).not.toContain('closure');
    expect(CLOSURE_FILTER_HREF).toBe('/compiti?chiusura=true');
    expect(SIGNAL_TEXT.CLOSURES_TO_DECIDE.link('cfo').href).toBe(tasksHref({ agente: 'cfo', chiusura: 'true' }));
    expect(tasksHref({ agente: 'cfo', chiusura: 'true' })).toBe('/compiti?agente=cfo&chiusura=true');
  });

  it('conteggi in parole, nulla con zero; stati, salto ed esiti noti', () => {
    expect(homeClosuresText(0)).toBeNull();
    expect(homeClosuresText(1)).toContain('1 compito');
    expect(homeClosuresText(3)).toContain('3 compiti');
    expect(agentClosuresText(0)).toBeNull();
    expect(agentClosuresText(2)).toContain('2 compiti');
    expect(Object.keys(CLOSURE_STATE)).toEqual([...AGENT_TASK_CLOSURE_STATE_VALUES]);
    expect(skipText('CLOSURE_PENDING').text).toContain('aspetta la tua decisione');
    for (const key of ['chiusura-accettata', 'chiusura-rimandata', 'chiusura-non-in-attesa', 'chiusura-bloccato']) expect(agentTaskOutcomeMessage(key)?.text).toBeTruthy();
    expect(AGENT_TASK_ERROR_OUTCOMES).toEqual(expect.arrayContaining(['chiusura-non-in-attesa', 'chiusura-bloccato']));
    expect(AGENT_TASK_ERROR_OUTCOMES).not.toContain('chiusura-accettata');
  });
});

describe('moduli', () => {
  it('accettare manda proposta e versione della pagina; rimandare chiede che cosa manca', () => {
    expect(prepare(agentTaskClosureAcceptSpec, form({ reportId: REPORT, expectedVersion: '3' }))).toMatchObject({ ok: true, input: { reportId: REPORT, expectedVersion: 3 } });
    expect(prepare(agentTaskClosureAcceptSpec, form({ reportId: 'x', expectedVersion: '3' })).ok).toBe(false);
    const empty = prepare(agentTaskClosureDeclineSpec, form({ reportId: REPORT, expectedVersion: '3', reason: '  ' }));
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.state.fieldErrors.reason).toBeTruthy();
    expect(prepare(agentTaskClosureDeclineSpec, form({ reportId: REPORT, expectedVersion: '3', reason: 'Manca il testo' })).ok).toBe(true);
  });

  it('la demo non ripete chiavi React', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderToStaticMarkup(<ClosurePreview />);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
