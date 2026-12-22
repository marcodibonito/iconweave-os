import { TASK_PROPOSAL_CONTENT_REASONS, type TaskProposalIssueResponse } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_CLEAN_PLANNING_CHECKS,
  DEMO_CLEAN_PLANNING_OUTPUT,
  DEMO_CLEAN_PLANNING_PROPOSALS,
  DEMO_PLANNING_INPUT,
  DEMO_PROPOSED_TASK,
  DEMO_PROPOSED_TASKS_WITH_ISSUES,
} from '../app/anteprima-stile/tasks-preview-data';
import type { FormState } from '../lib/form-state';
import { IDLE } from '../lib/form-state';
import { DISCARD_REASON_TEXT, ownerActionKindText, PROPOSAL_ISSUES_NOTE, proposalIssueText } from '../lib/task-planning-labels';
import { ProposalIssues, ProposedTasksGroup } from './proposed-tasks';
import { TaskPlanningText } from './task-planning';

// Proposte del CEO pulite (puntata 105): motivi di scarto nuovi in parole, avvisi sulle proposte in attesa calcolati
// dall'API e mostrati come testo semplice, che non bloccano «Accetta»; nessuna parola di verdetto.

const noop = async (): Promise<FormState> => IDLE;
const VERDICT = /superat|promoss|pass|pronto per il rilascio/iu;

describe('motivi di scarto nuovi', () => {
  it('ogni motivo del contenuto ha etichetta e spiegazione, senza parole di verdetto', () => {
    for (const reason of TASK_PROPOSAL_CONTENT_REASONS) {
      const text = DISCARD_REASON_TEXT[reason];
      expect(text.label.length).toBeGreaterThan(0);
      expect(text.text).toMatch(/non è nata/);
      expect(`${text.label} ${text.text}`).not.toMatch(VERDICT);
    }
    expect(DISCARD_REASON_TEXT.OWNER_ONLY_ACTION.text).toMatch(/solo il proprietario/);
    expect(DISCARD_REASON_TEXT.REDACTED_TEXT.text).toContain('[importo omesso]');
  });

  it('nel rapporto la risposta con le proposte vere: una nata, tre scartate coi motivi nuovi', () => {
    const html = renderToStaticMarkup(
      <TaskPlanningText output={DEMO_CLEAN_PLANNING_OUTPUT} checks={DEMO_CLEAN_PLANNING_CHECKS} proposals={DEMO_CLEAN_PLANNING_PROPOSALS} input={DEMO_PLANNING_INPUT} />,
    );
    for (const reason of TASK_PROPOSAL_CONTENT_REASONS) expect(html).toContain(DISCARD_REASON_TEXT[reason].label.toLowerCase());
    expect(html).toContain('[importo omesso]');
    expect(html).toContain('href="/compiti/00000000-0000-4000-8000-00000000f0b2"');
  });
});

describe('avvisi su una proposta in attesa', () => {
  it('frasi in parole per i tre problemi', () => {
    expect(ownerActionKindText(['avviare pagamento'])).toBe('di avviare un pagamento');
    expect(ownerActionKindText(['firmare il contratto'])).toBe('di firmare o disdire un contratto');
    expect(ownerActionKindText(['emettere la fattura'])).toBe('di emettere o inviare una fattura');
    expect(ownerActionKindText(['presentare il modello f24'])).toBe('di presentare un F24');
    expect(ownerActionKindText(['rispondere alla pec'])).toBe('di rispondere a una PEC');
    expect(ownerActionKindText(['rifiutare il cliente'])).toBe('di rifiutare un cliente o una sua richiesta');
    expect(ownerActionKindText(['cambiare la policy'])).toBe('di cambiare la policy o i permessi');
    expect(ownerActionKindText(['qualcosa'])).toBe('un’azione');
    const owner = proposalIssueText({ code: 'OWNER_ONLY_ACTION', phrases: ['avviare pagamento'] });
    expect(owner.text).toBe('Chiede di avviare un pagamento: lo fa solo il proprietario. Puoi rifiutarla, o accettarla e cambiarne il titolo e la descrizione.');
    expect(owner.quote).toBe('avviare pagamento');
    expect(proposalIssueText({ code: 'REDACTED_TEXT', placeholders: ['[importo omesso]'] }).text).toContain('dato ripulito: [importo omesso]');
    const similar = proposalIssueText({ code: 'SIMILAR_TASK', taskId: 'x', title: 'Titolo' });
    expect(similar).toMatchObject({ quote: 'Titolo', taskId: 'x' });
    expect(PROPOSAL_ISSUES_NOTE).toMatch(/non bloccano/);
  });

  it('nel gruppo «Proposti dal CEO»: avvisi come testo semplice, rimando al compito simile, «Accetta» resta', () => {
    const html = renderToStaticMarkup(
      <ProposedTasksGroup tasks={DEMO_PROPOSED_TASKS_WITH_ISSUES} total={2} failed={false} accept={noop} reject={noop} limits={null} />,
    );
    expect(html).toContain('Chiede di avviare un pagamento: lo fa solo il proprietario.');
    expect(html).toContain('Il testo contiene un dato ripulito: [importo omesso].');
    expect(html).toContain('Simile al compito non concluso dello stesso agente');
    expect(html).toContain('href="/compiti/00000000-0000-4000-8000-00000000f0b0"');
    expect(html).toContain('Verifica e gestione pagamento in ritardo fornitori (62,34€)');
    expect(html.match(/>Accetta</g)?.length).toBe(2);
    expect(html).not.toMatch(VERDICT);
  });

  it('nessun avviso senza problemi, per i compiti non proposti dal CEO e con un testo ostile', () => {
    expect(renderToStaticMarkup(<ProposalIssues task={DEMO_PROPOSED_TASK} />)).toBe('');
    expect(renderToStaticMarkup(<ProposalIssues task={{ proposalIssues: null }} />)).toBe('');
    const hostile: TaskProposalIssueResponse[] = [
      { code: 'SIMILAR_TASK', taskId: 'x', title: '<script>alert(1)</script>' },
      { code: 'OWNER_ONLY_ACTION', phrases: ['<b>pagare</b>'] },
    ];
    const html = renderToStaticMarkup(<ProposalIssues task={{ proposalIssues: hostile }} />);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<b>');
  });
});
