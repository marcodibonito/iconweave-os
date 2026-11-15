import type { OutboundEmailResponse } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OutboundEmailFacts, OutboundEmailsTable, OutboundStateCell } from './outbound-emails';

// Oggetto, nomi e motivi sono dati: markup, script, indirizzi web e intestazioni finte restano testo.
const HOSTILE = '<a href="https://truffa.example/paga">Paga</a><script>alert(1)</script> https://truffa.example\r\nBcc: tutti@truffa.example';
const ID = '0b9f3a52-6c1d-4e2f-9a7b-1c2d3e4f5a6b';
const CLIENT = '7d4e2c10-1a2b-4c3d-8e9f-0a1b2c3d4e5f';

const email: OutboundEmailResponse = {
  id: ID,
  origin: 'manual',
  agentKey: 'cmo',
  counterparty: { kind: 'client', id: CLIENT, clientId: CLIENT, name: '<img src=x onerror=alert(1)> Rossi' },
  to: 'amministrazione@rossi.example',
  subject: HOSTILE,
  createdAt: '2026-11-14T10:00:00.000Z',
  createdBy: '00000000-0000-4000-8000-000000000001',
  logicalActionId: `mail:send:${ID}`,
  approvalId: CLIENT,
  payloadHash: 'a'.repeat(64),
  approvalStatus: 'APPROVED',
  approvalExpiresAt: '2026-11-16T10:00:00.000Z',
  ledgerId: null,
  ledgerStatus: null,
  remoteMessageId: null,
  state: { code: 'approved_not_sent', label: 'Approvata, non partita', final: false, reason: { code: 'RECIPIENT_NOT_IN_REGISTRY', text: HOSTILE } },
  reminder: null,
};

const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);

describe('email in uscita come testo semplice', () => {
  it('elenco: nessun elemento né collegamento costruito dal contenuto; solo indirizzi interni', () => {
    const html = renderToStaticMarkup(<OutboundEmailsTable rows={[email]} caption="Email" />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(hrefs(html).sort()).toEqual([`/clienti/${CLIENT}`, `/posta/inviate/${ID}`].sort());
  });

  it('motivo dello stato e dati della scheda: testo sfuggito, nessun mailto', () => {
    const cell = renderToStaticMarkup(<OutboundStateCell state={email.state} />);
    expect(cell).toContain('Approvata, non partita');
    expect(cell).not.toContain('<a');
    const facts = renderToStaticMarkup(<OutboundEmailFacts email={email} />);
    expect(facts).not.toContain('mailto:');
    expect(facts).not.toContain('<img');
    expect(facts).toContain('amministrazione@rossi.example');
  });
});
