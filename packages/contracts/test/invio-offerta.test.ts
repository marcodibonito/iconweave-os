import { describe, expect, it } from 'vitest';
import {
  OUTBOUND_EMAIL_AGENT_KEYS,
  OUTBOUND_EMAIL_ORIGINS,
  OUTBOUND_EMAIL_STATES,
  type OutboundEmailStateCode,
  outboundEmailListQuerySchema,
  outboundRecipientsQuerySchema,
  PROPOSAL_SEND_TRANSITIONS,
  PROPOSAL_TRANSITIONS,
  proposalEmailCreateSchema,
  proposalEmailPreviewSchema,
  proposalSendTarget,
} from '../src/index.js';

// Invio della versione dell'offerta (puntata 37): origine `proposal` a nome del cmo, richieste con versione e
// destinatario (mai il testo), stato della versione dalla email.

const ID = '7d3f3b8e-2f6a-4c55-9a43-0d6c5c0e2a11';
const state = (code: OutboundEmailStateCode) => ({ code, label: '', final: false, reason: null });

describe('origine proposal', () => {
  it('terza origine, a nome del cmo', () => {
    expect(OUTBOUND_EMAIL_ORIGINS).toContain('proposal');
    expect(OUTBOUND_EMAIL_AGENT_KEYS.proposal).toBe('cmo');
    expect(outboundEmailListQuerySchema.parse({ origin: 'proposal', opportunityId: ID, proposalId: ID })).toMatchObject({ origin: 'proposal' });
  });

  it('richiesta: solo versione e destinatario; il testo non si manda', () => {
    expect(proposalEmailCreateSchema.parse({ proposalId: ID, to: ' a@b.example ' })).toEqual({ proposalId: ID, to: 'a@b.example' });
    expect(proposalEmailCreateSchema.safeParse({ proposalId: ID, to: 'a@b.example', body: 'testo' }).success).toBe(false);
    expect(proposalEmailCreateSchema.safeParse({ proposalId: ID, to: '' }).success).toBe(false);
    expect(proposalEmailPreviewSchema.parse({ proposalId: ID })).toEqual({ proposalId: ID });
  });

  it('destinatari: esattamente uno tra cliente, lead, fornitore e trattativa', () => {
    expect(outboundRecipientsQuerySchema.safeParse({ opportunityId: ID }).success).toBe(true);
    expect(outboundRecipientsQuerySchema.safeParse({ opportunityId: ID, clientId: ID }).success).toBe(false);
  });
});

describe('stato della versione dalla email', () => {
  it('inviata ⇒ sent; non partirà più ⇒ draft; da aspettare ⇒ pending_approval', () => {
    const expected: Record<OutboundEmailStateCode, string> = {
      awaiting_approval: 'pending_approval',
      rejected: 'draft',
      approval_expired: 'draft',
      approval_revoked: 'draft',
      approved_queued: 'pending_approval',
      approved_not_sent: 'pending_approval',
      sending: 'pending_approval',
      sent: 'sent',
      sent_manual: 'sent',
      uncertain: 'pending_approval',
      failed: 'draft',
      not_sent_manual: 'draft',
      cancelled: 'draft',
    };
    for (const code of OUTBOUND_EMAIL_STATES) expect(proposalSendTarget(state(code), false), code).toBe(expected[code]);
    expect(proposalSendTarget(state('approved_not_sent'), true)).toBe('draft');
  });

  it('le transizioni dell’invio non sono tra quelle fatte a mano', () => {
    expect(PROPOSAL_SEND_TRANSITIONS.draft).toEqual(['pending_approval']);
    expect(PROPOSAL_SEND_TRANSITIONS.pending_approval).toEqual(['sent', 'draft']);
    expect(PROPOSAL_TRANSITIONS.draft).not.toContain('pending_approval');
    expect(PROPOSAL_TRANSITIONS.pending_approval).toEqual([]);
  });
});
