import type { AgentTaskUpdateOutput } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_EMAIL_CREATED,
  DEMO_EMAIL_DISCARDED_CHECKS,
  DEMO_EMAIL_DISCARDED_PERMISSION,
  DEMO_EMAIL_QUEUED,
  DEMO_EMAIL_TASK_DETAIL,
  DEMO_UPDATE,
  DEMO_UPDATE_OUTPUT,
} from '../app/anteprima-stile/tasks-preview-data';
import { prepare } from '../lib/crm-forms';
import { agentTaskCreateSpec, agentTaskUpdateSpec } from '../lib/agent-task-forms';
import { AgentTaskOrigin } from './agent-task-actions';
import { AgentTaskContent } from './agent-tasks';
import { AgentTaskUpdateText } from './agent-task-update';

// Email proposta dall'agente in un aggiornamento (puntata 85): testo semplice con l'avvertenza, esito dai dati dell'API,
// rimandi solo quando la richiesta esiste, ruolo del destinatario dai dati inviati (mai un indirizzo dal modello). Lo
// schema della risposta rifiuta già il markup nell'email; la demo lo contiene apposta per provare che resta testo.

const render = (report: typeof DEMO_EMAIL_CREATED) =>
  renderToStaticMarkup(
    <AgentTaskUpdateText output={report.output as AgentTaskUpdateOutput} checks={report.checks} actionProposal={report.actionProposal} input={report.input} />,
  );

describe('email proposta dall’agente', () => {
  it('creata: testo semplice, avvertenza, ruolo del destinatario, rimandi alla richiesta e all’email', () => {
    const html = render(DEMO_EMAIL_CREATED);
    expect(html).toContain('Email proposta dall’agente');
    expect(html).toContain('In attesa del tuo consenso');
    expect(html).toContain('R1, email del lead');
    expect(html).toContain('&lt;b&gt;Il markup resta testo&lt;/b&gt;');
    expect(html).not.toContain('<b>Il markup');
    expect(html).toContain('href="/approvazioni/');
    expect(html).toContain('href="/posta/inviate/');
    expect(html).toContain('non partono senza il tuo consenso'.replace('non', 'Non'));
  });

  it('in coda, scartata per i controlli o per il permesso: nessun rimando a una richiesta che non c’è', () => {
    expect(render(DEMO_EMAIL_QUEUED)).toContain('Richiesta in coda');
    const checks = render(DEMO_EMAIL_DISCARDED_CHECKS);
    expect(checks).toContain('Scartata');
    expect(checks).toContain('condizioni commerciali nell’email');
    expect(checks).not.toContain('href="/approvazioni/');
    const permission = render(DEMO_EMAIL_DISCARDED_PERMISSION);
    expect(permission).toContain('permesso di proporre email era spento');
    expect(permission).not.toContain('href="/posta/inviate/');
  });

  it('un aggiornamento senza email proposta (anche scritto prima della puntata 85) non mostra la sezione', () => {
    const { proposedEmail: _omit, ...legacy } = DEMO_UPDATE_OUTPUT;
    expect(renderToStaticMarkup(<AgentTaskUpdateText output={legacy as typeof DEMO_UPDATE_OUTPUT} checks={DEMO_UPDATE.checks} />)).not.toContain('Email proposta');
  });

  it('il compito dice il permesso; la nota della richiesta dice agente e compito', () => {
    expect(renderToStaticMarkup(<AgentTaskContent task={DEMO_EMAIL_TASK_DETAIL} />)).toContain('Sì, con il tuo consenso per ogni email');
    const html = renderToStaticMarkup(<AgentTaskOrigin agentTask={{ agentTaskId: DEMO_EMAIL_TASK_DETAIL.id, title: '<i>Titolo</i>', agentKey: 'cmo', reportId: DEMO_UPDATE.id }} />);
    expect(html).toContain('Proposta dall’agente CMO nel compito «&lt;i&gt;Titolo&lt;/i&gt;».');
    expect(html).toContain(`href="/rapporti/${DEMO_UPDATE.id}"`);
  });

  it('i moduli leggono il permesso dalla casella', () => {
    const base = { agentKey: 'cmo', title: 'T', description: 'D' };
    const off = prepare(agentTaskCreateSpec, toForm(base));
    expect(off.ok && off.input).toMatchObject({ mayProposeEmail: false });
    const on = prepare(agentTaskUpdateSpec, toForm({ ...base, expectedVersion: '2', mayProposeEmail: 'on' }));
    expect(on.ok && on.input).toMatchObject({ mayProposeEmail: true, expectedVersion: 2 });
  });
});

function toForm(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}
