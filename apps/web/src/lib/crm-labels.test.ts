import { LEAD_STATUSES, OPPORTUNITY_STAGES, PROPOSAL_STATUSES } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  canAddProposal,
  LEAD_STATUS,
  leadMoves,
  leadTitle,
  OPPORTUNITY_STAGE,
  outcomeMessage,
  PROPOSAL_STATUS,
  proposalMoves,
} from './crm-labels';

describe('stati mostrati', () => {
  it('ogni stato dei contratti ha un nome in italiano', () => {
    for (const status of LEAD_STATUSES) expect(LEAD_STATUS[status].label).toBeTruthy();
    for (const stage of OPPORTUNITY_STAGES) expect(OPPORTUNITY_STAGE[stage].label).toBeTruthy();
    for (const status of PROPOSAL_STATUSES) expect(PROPOSAL_STATUS[status].label).toBeTruthy();
  });
});

describe('transizioni dell\'offerta mostrate', () => {
  it('bozza ⇒ inviata o scaduta', () => {
    expect(proposalMoves('draft', 'proposal').map((move) => move.status)).toEqual(['sent', 'expired']);
  });

  it('inviata ⇒ accettata, rifiutata o scaduta', () => {
    expect(proposalMoves('sent', 'proposal').map((move) => move.status)).toEqual(['accepted', 'rejected', 'expired']);
  });

  it('stati finali e riservati: nessuna azione', () => {
    for (const status of ['accepted', 'rejected', 'expired', 'pending_approval', 'approved'] as const) {
      expect(proposalMoves(status, 'proposal')).toEqual([]);
    }
  });

  it('mai verso uno stato riservato al motore delle approvazioni', () => {
    for (const status of PROPOSAL_STATUSES) {
      for (const move of proposalMoves(status, 'open')) expect(['pending_approval', 'approved']).not.toContain(move.status);
    }
  });

  it('trattativa chiusa: nessun cambio di stato e nessuna nuova versione', () => {
    expect(proposalMoves('draft', 'won')).toEqual([]);
    expect(proposalMoves('sent', 'lost')).toEqual([]);
    expect(canAddProposal('won')).toBe(false);
    expect(canAddProposal('open')).toBe(true);
  });

  it('ogni cambio di stato ha il testo della conferma', () => {
    for (const status of PROPOSAL_STATUSES) {
      for (const move of proposalMoves(status, 'proposal')) expect(move.confirm).not.toBe('');
    }
  });
});

describe('qualifica del lead', () => {
  it('solo tra gli stati aperti, mai verso lo stato attuale', () => {
    expect(leadMoves('new').map((move) => move.status)).toEqual(['qualifying', 'qualified']);
    expect(leadMoves('qualified').map((move) => move.status)).toEqual(['new', 'qualifying']);
  });

  it('scartato o convertito: nessuna azione', () => {
    expect(leadMoves('discarded')).toEqual([]);
    expect(leadMoves('converted')).toEqual([]);
  });

  it('nome mostrato del lead', () => {
    expect(leadTitle({ companyName: 'Rossi Srl', contactName: 'Anna', email: null, phone: null })).toBe('Rossi Srl');
    expect(leadTitle({ companyName: null, contactName: null, email: 'a@b.it', phone: null })).toBe('a@b.it');
  });
});

describe('esito dopo il reindirizzamento', () => {
  it('solo i valori noti', () => {
    expect(outcomeMessage('creato')).toBe('Inserimento completato.');
    expect(outcomeMessage('da-posta')).toContain('messaggio di posta');
    expect(outcomeMessage('<script>')).toBeNull();
    expect(outcomeMessage('toString')).toBeNull();
    expect(outcomeMessage(undefined)).toBeNull();
  });
});
