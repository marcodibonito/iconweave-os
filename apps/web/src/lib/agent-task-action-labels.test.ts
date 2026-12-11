import { AGENT_TASK_ACTION_REASON_CODES, type AgentTaskActionProposalResponse } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { ACTION_REASON_TEXT, actionProposalSituation, agentTaskOriginNote, emailPermissionConfirm } from './agent-task-action-labels';

// Etichette delle azioni proposte dagli agenti (puntata 85): ogni motivo di scarto ha la sua frase, la conferma del
// permesso compare solo quando si accende, l'esito si legge dai dati dell'API e la nota della richiesta dice compito e agente.

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

const proposal = (fields: Partial<AgentTaskActionProposalResponse> = {}): AgentTaskActionProposalResponse => ({
  id: 'p',
  kind: 'email',
  outcome: 'created',
  reasonCode: null,
  ruleCode: null,
  recipientRef: 'R1',
  outboundEmailId: 'e',
  approvalId: 'a',
  approvalQueued: false,
  createdAt: '2026-12-11T09:00:00.000Z',
  ...fields,
});

describe('azioni proposte dagli agenti', () => {
  it('ogni motivo di scarto ha la sua frase', () => {
    for (const code of AGENT_TASK_ACTION_REASON_CODES) expect(ACTION_REASON_TEXT[code]).toMatch(/\S/);
  });

  it('conferma solo quando il permesso si accende', () => {
    expect(emailPermissionConfirm(false, form({ mayProposeEmail: 'on' }))?.confirmLabel).toBe('Sì, permetti');
    expect(emailPermissionConfirm(true, form({ mayProposeEmail: 'on' }))).toBeNull();
    expect(emailPermissionConfirm(false, form({}))).toBeNull();
    expect(emailPermissionConfirm(true, form({}))).toBeNull();
  });

  it('esito in parole: in attesa, in coda, scartata col motivo e la regola', () => {
    expect(actionProposalSituation(proposal()).label).toBe('In attesa del tuo consenso');
    expect(actionProposalSituation(proposal({ approvalQueued: true })).label).toBe('Richiesta in coda');
    const denied = actionProposalSituation(proposal({ outcome: 'discarded', reasonCode: 'CAPABILITY_DENIED', ruleCode: 'CAPABILITY_MISSING', outboundEmailId: null, approvalId: null }));
    expect(denied.label).toBe('Scartata');
    expect(denied.text).toContain('CAPABILITY_MISSING');
    expect(denied.text).toContain('Nessuna email');
  });

  it('nota della richiesta: agente e titolo del compito, rimando alla scheda', () => {
    const note = agentTaskOriginNote({ agentTaskId: '00000000-0000-4000-8000-000000000001', title: 'Ricontattare', agentKey: 'cmo', reportId: null });
    expect(note.text).toBe('Proposta dall’agente CMO nel compito «Ricontattare».');
    expect(note.href).toBe('/compiti/00000000-0000-4000-8000-000000000001');
  });
});
