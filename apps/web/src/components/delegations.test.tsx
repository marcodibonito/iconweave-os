import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_DELEGATION_USES,
  DEMO_DELEGATIONS_ACTIVE,
  DEMO_DELEGATIONS_NONE,
  DEMO_DELEGATIONS_READY,
  DEMO_DELEGATIONS_STOPPED,
  DEMO_DELEGATIONS_SUSPENDED,
  DEMO_TASK_HELD,
  DEMO_TASK_NOT_OPENED,
  DEMO_TASK_TAKEN,
} from '../app/anteprima-stile/delegations-preview-data';
import { DelegationsPreview } from '../app/anteprima-stile/delegations-preview';
import { AgentTaskDelegationView, AgentTaskTable } from './agent-tasks';
import { DelegationCurrent, DelegationGrades, DelegationGrantPanel, DelegationHeldTasks, DelegationNever, DelegationUsesTable } from './delegations';
import { ProposedTasksGroup } from './proposed-tasks';

const action = async () => undefined;
const taskAction = async () => ({ status: 'idle' as const, fieldErrors: {} });
const ACTIONS = { update: action, suspend: action, reactivate: action, revoke: action };
const HOSTILE = '<script>alert(1)</script> https://esempio.test';
const current = (overview: typeof DEMO_DELEGATIONS_ACTIVE) => renderToStaticMarkup(<DelegationCurrent overview={overview} delegation={overview.delegations[0]!} actions={ACTIONS} />);

describe('deleghe: resa', () => {
  it('che cosa non fa mai: email, pagamenti, contratti, servizi esterni, consensi', () => {
    const html = renderToStaticMarkup(<DelegationNever />);
    for (const word of ['email', 'paga', 'contratti', 'servizio esterno', 'consensi', 'Firmare un verbale non concede nulla', 'No-Go']) expect(html).toContain(word);
  });

  it('quattro gradi: A sempre attivo, C e D non realizzati e senza comandi, gate con il rimando', () => {
    const html = renderToStaticMarkup(<DelegationGrades overview={DEMO_DELEGATIONS_NONE} />);
    expect(html).toContain('Sempre attivo');
    expect(html.match(/Non ancora realizzato/g)).toHaveLength(2);
    expect(html).not.toContain('<button');
    for (const key of ['G2', 'G3', 'G4', 'G5']) expect(html).toContain(`/impostazioni/gate/${key}`);
  });

  it('concessione spenta col motivo finché manca il gate', () => {
    const html = renderToStaticMarkup(<DelegationGrantPanel overview={DEMO_DELEGATIONS_NONE} activity={DEMO_DELEGATIONS_NONE.activities[0]!} action={action} />);
    expect(html).toMatch(/<button[^>]*disabled/);
    expect(html).toContain('Manca il verbale');
    expect(html).not.toContain('<form');
  });

  it('modulo: valori proposti e detti tali, nessuna casella spuntata', () => {
    const html = renderToStaticMarkup(<DelegationGrantPanel overview={DEMO_DELEGATIONS_READY} activity={DEMO_DELEGATIONS_READY.activities[0]!} action={action} />);
    expect(html).toContain('proposti, non approvati');
    expect(html).toContain('value="2026-12-24"');
    expect(html).not.toContain('checked=""');
    expect(html.match(/name="target\./g)).toHaveLength(4);
  });

  it('delega attiva: usato e residuo come arrivano, sospendi, modifica e revoca', () => {
    const odd = { ...DEMO_DELEGATIONS_ACTIVE, delegations: [{ ...DEMO_DELEGATIONS_ACTIVE.delegations[0]!, usage: { openedToday: 1, remainingToday: 7, committedCents: 111, residualCents: 222, opened: 9, cancelled: 0, cancelledBeforeStop: 2 } }] };
    const html = current(odd);
    for (const part of ['ne restano 7', '1,11', '2,22', 'Sospendi', 'Modifica', 'Revoca']) expect(html).toContain(part);
    expect(html).not.toContain('>Riattiva<');
  });

  it('sospesa con un No-Go: revoca disponibile, riattivazione spenta col motivo', () => {
    const html = current(DEMO_DELEGATIONS_SUSPENDED);
    expect(html).toContain('Riattivazione spenta');
    expect(html).toContain('Revoca');
    expect(html).toContain('finché non li prendi in carico');
  });

  it('sospendi e revoca restano anche ferma, senza gate e con l’arresto attivo', () => {
    const html = current({ ...DEMO_DELEGATIONS_STOPPED, emergencyStop: true, activities: DEMO_DELEGATIONS_NONE.activities });
    expect(html).toContain('Sospendi');
    expect(html).toContain('Revoca');
    expect(html).toContain('ferma per sempre');
  });

  it('usi: esito e motivo in parole, importo solo se impegnato; titolo ostile come testo', () => {
    const html = renderToStaticMarkup(<DelegationUsesTable items={[{ ...DEMO_DELEGATION_USES[0]!, task: { ...DEMO_DELEGATION_USES[0]!.task, title: HOSTILE } }, DEMO_DELEGATION_USES[1]!]} />);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('Non aperto: limite del giorno');
    for (const label of ['Quando', 'Compito', 'Agente', 'Esito', 'Impegnato']) expect(html).toContain(`data-label="${label}"`);
  });

  it('compiti fermi: motivo e rimando alla scheda; titolo ostile come testo', () => {
    const item = DEMO_DELEGATIONS_STOPPED.heldTasks.items[0]!;
    const html = renderToStaticMarkup(<DelegationHeldTasks held={{ count: 3, items: [{ ...item, title: HOSTILE }] }} />);
    expect(html).not.toContain('<script>');
    expect(html).toContain(`/compiti/${item.id}#delega`);
    expect(html).toContain('più recenti di 3');
  });
});

describe('compiti aperti con una delega', () => {
  it('elenco: ben distinti, con il battito fermo e il motivo', () => {
    const html = renderToStaticMarkup(<AgentTaskTable items={[DEMO_TASK_HELD, DEMO_TASK_TAKEN]} />);
    expect(html).toContain('Aperto dal CEO con una delega');
    expect(html).toContain('Battito fermo: delega ferma per la regola di arresto');
    expect(html).toContain('preso in carico da te');
  });

  it('scheda: «Prendi in carico» con la spiegazione, sparisce dopo', () => {
    const held = renderToStaticMarkup(<AgentTaskDelegationView task={DEMO_TASK_HELD} action={action} />);
    expect(held).toContain('Prendi in carico');
    expect(held).toContain('non si annulla');
    expect(held).toContain('2,00');
    const taken = renderToStaticMarkup(<AgentTaskDelegationView task={DEMO_TASK_TAKEN} action={action} />);
    expect(taken).not.toContain('<form');
    expect(taken).toContain('Preso in carico');
    expect(renderToStaticMarkup(<AgentTaskDelegationView task={DEMO_TASK_NOT_OPENED} action={action} />)).toBe('');
  });

  it('proposta non aperta: il motivo accanto ad Accetta e Rifiuta', () => {
    const html = renderToStaticMarkup(<ProposedTasksGroup tasks={[DEMO_TASK_NOT_OPENED]} total={1} failed={false} accept={taskAction} reject={taskAction} limits={null} />);
    expect(html).toContain('La delega non l’ha aperto');
    expect(html).toContain('Accetta');
  });

  it('la demo si rende tutta', () => {
    expect(renderToStaticMarkup(<DelegationsPreview />)).toContain('Delega scaduta (demo)');
  });
});
