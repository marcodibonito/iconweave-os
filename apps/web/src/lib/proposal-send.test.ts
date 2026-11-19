import type { OutboundEmailResponse, OutboundEmailStateCode } from '@iconweave/contracts';
import { OUTBOUND_EMAIL_ORIGINS } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { outcomeMessage, proposalMoves } from './crm-labels';
import { prepare } from './crm-forms';
import { outboundEmailField, proposalEmailCreateSpec } from './outbound-email-forms';
import {
  latestEmailByProposal,
  OUTBOUND_ORIGIN,
  outboundFilters,
  opportunityEmailsHref,
  proposalHref,
  proposalSendHref,
  proposalSendReadiness,
  proposalSendSituation,
  recipientValue,
} from './outbound-email-labels';

// Invio della versione dell'offerta nell'interfaccia (puntata 37): modulo con sola versione e destinatario, quando si
// può preparare, a che punto è l'invio in parole, rimandi e filtro della posta.

const OPP = '7d3f3b8e-2f6a-4c55-9a43-0d6c5c0e2a11';
const PROP = '0b9f3a52-6c1d-4e2f-9a7b-1c2d3e4f5a6b';
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.append(name, value);
  return data;
};
const state = (code: OutboundEmailStateCode, label = 'Etichetta') => ({ code, label, final: false, reason: null });

describe('modulo «Prepara l’invio»', () => {
  it('manda solo la versione e l’indirizzo scelto: mai oggetto o testo', () => {
    const result = prepare(
      proposalEmailCreateSpec,
      form({ proposalId: PROP, recipient: recipientValue({ counterpartyKind: 'client_contact', counterpartyId: OPP, address: 'anna@rossi.example' }), body: 'altro' }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input).toEqual({ proposalId: PROP, to: 'anna@rossi.example' });
  });

  it('senza destinatario ⇒ errore sulla scelta; versione malformata ⇒ errore in cima', () => {
    const missing = prepare(proposalEmailCreateSpec, form({ proposalId: PROP }));
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.state.fieldErrors.recipient).toMatch(/Scegli/);
    const bad = prepare(proposalEmailCreateSpec, form({ proposalId: 'x', recipient: recipientValue({ counterpartyKind: 'client', counterpartyId: OPP, address: 'a@b.example' }) }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.state.formError).toMatch(/ricarica/);
  });

  it('il destinatario rifiutato dall’API (`to`) torna sulla scelta', () => {
    expect(outboundEmailField('to')).toBe('recipient');
  });
});

describe('quando si può preparare', () => {
  const full = { status: 'draft', subject: 'Offerta', body: 'Testo', items: [{}] };
  it('bozza completa su trattativa aperta ⇒ sì', () => {
    expect(proposalSendReadiness(full, true)).toEqual({ ok: true });
  });
  it('senza oggetto, testo o voci ⇒ no, con il motivo', () => {
    for (const proposal of [{ ...full, subject: null }, { ...full, body: '  ' }, { ...full, items: [] }]) {
      expect(proposalSendReadiness(proposal, true)).toMatchObject({ ok: false, reason: expect.stringMatching(/nuova versione/) });
    }
  });
  it('non in bozza o trattativa chiusa ⇒ nessun pulsante', () => {
    expect(proposalSendReadiness({ ...full, status: 'pending_approval' }, true)).toBeNull();
    expect(proposalSendReadiness({ ...full, status: 'sent' }, true)).toBeNull();
    expect(proposalSendReadiness(full, false)).toBeNull();
  });
  it('il passaggio manuale a inviata resta, e non porta mai in approvazione', () => {
    const moves = proposalMoves('draft', 'open').map((move) => move.status);
    expect(moves).toContain('sent');
    expect(moves).not.toContain('pending_approval');
    expect(proposalMoves('pending_approval', 'open')).toEqual([]);
  });
});

describe('a che punto è l’invio, in parole', () => {
  it('in attesa: con o senza email letta', () => {
    expect(proposalSendSituation('pending_approval', undefined)?.text).toMatch(/Approvazioni/);
    expect(proposalSendSituation('pending_approval', { state: state('awaiting_approval', 'In attesa del consenso') })?.text).toMatch(/solo quando l’invio riesce/);
  });
  it('esito incerto ⇒ errore, nessun reinvio', () => {
    const situation = proposalSendSituation('pending_approval', { state: state('uncertain') });
    expect(situation?.tone).toBe('error');
    expect(situation?.text).toMatch(/non viene rimandata/);
  });
  it('tornata in bozza dopo un’email non partita; inviata dalla casella', () => {
    expect(proposalSendSituation('draft', { state: state('rejected', 'Rifiutata') })?.text).toMatch(/tornata in bozza/);
    expect(proposalSendSituation('sent', { state: state('sent', 'Inviata') })?.tone).toBe('success');
  });
  it('nessuna email e versione non in attesa ⇒ niente da dire', () => {
    expect(proposalSendSituation('draft', undefined)).toBeNull();
    expect(proposalSendSituation('sent', undefined)).toBeNull();
  });
});

describe('rimandi e filtri', () => {
  it('l’email più recente di ogni versione', () => {
    const email = (id: string, proposalId: string | null, createdAt: string) =>
      ({ id, createdAt, proposal: proposalId ? { proposalId } : null }) as unknown as OutboundEmailResponse;
    const latest = latestEmailByProposal([email('a', PROP, '2026-11-19T10:00:00Z'), email('b', PROP, '2026-11-19T11:00:00Z'), email('c', null, '2026-11-19T12:00:00Z')]);
    expect(latest.size).toBe(1);
    expect(latest.get(PROP)?.id).toBe('b');
  });
  it('indirizzi interni con identificativi codificati', () => {
    expect(proposalSendHref(OPP, PROP)).toBe(`/crm/trattative/${OPP}/offerta/${PROP}/invio`);
    expect(proposalHref({ opportunityId: OPP, proposalId: PROP })).toBe(`/crm/trattative/${OPP}#offerta-${PROP}`);
    expect(opportunityEmailsHref(OPP)).toBe(`/posta/inviate?trattativa=${OPP}`);
  });
  it('filtro «Offerta» per origine e filtro per trattativa (solo con un identificativo valido)', () => {
    expect(OUTBOUND_EMAIL_ORIGINS).toContain('proposal');
    expect(OUTBOUND_ORIGIN.proposal).toMatchObject({ label: 'Offerta', agent: 'cmo' });
    expect(outboundFilters({ trattativa: OPP })).toContainEqual({ param: 'trattativa', apiParam: 'opportunityId', values: [OPP] });
    expect(outboundFilters({ trattativa: 'non-valido' }).some((filter) => filter.param === 'trattativa')).toBe(false);
  });
  it('esito «invio già in attesa» sulla scheda della trattativa', () => {
    expect(outcomeMessage('invio-in-attesa')).toMatch(/già una email in attesa/);
  });
});
