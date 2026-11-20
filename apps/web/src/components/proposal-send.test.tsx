import type { ProposalEmailPreviewResponse } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProposalSendPreview, previewBlockers } from './proposal-send';
import { ProposalSendForm } from './proposal-send-form';

// Anteprima e modulo dell'invio dell'offerta: oggetto, testo e messaggi sono dati, restano testo semplice; il modulo non
// ha campi di testo libero né indirizzi scritti a mano.

const HOSTILE = '<a href="https://truffa.example/paga">Paga</a><script>alert(1)</script> https://truffa.example\r\nBcc: tutti@truffa.example';
const ID = '0b9f3a52-6c1d-4e2f-9a7b-1c2d3e4f5a6b';
const preview: ProposalEmailPreviewResponse = {
  proposalId: ID,
  opportunityId: ID,
  version: 2,
  proposalStatus: 'draft',
  subject: HOSTILE,
  body: `${HOSTILE}\n\nOfferta n. 2 — Gestionale`,
  contentHash: 'a'.repeat(64),
  blockers: [],
  to: null,
  attachment: { filename: 'offerta-2-gestionale.pdf', sizeBytes: 48_213, sha256: 'b'.repeat(64) },
};
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);

describe('anteprima della email dell’offerta', () => {
  it('testo semplice: nessun elemento né collegamento dal contenuto', () => {
    const html = renderToStaticMarkup(<ProposalSendPreview preview={preview} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<a ');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('Offerta n. 2 — Gestionale');
  });

  it('i blocchi in parole; quello del destinatario resta al modulo', () => {
    const blocked = {
      ...preview,
      subject: null,
      body: null,
      blockers: [
        { code: 'VALIDITY_EXPIRED', field: 'validUntil', message: HOSTILE },
        { code: 'RECIPIENT_NOT_ALLOWED', field: 'to', message: 'no' },
      ],
    };
    expect(previewBlockers(blocked)).toHaveLength(1);
    const html = renderToStaticMarkup(<ProposalSendPreview preview={blocked} />);
    expect(html).toContain('VALIDITY_EXPIRED');
    expect(html).not.toContain('RECIPIENT_NOT_ALLOWED');
    expect(html).not.toContain('<script');
    expect(html).toContain('Nessuna anteprima');
  });
});

describe('modulo «Prepara l’invio»', () => {
  const options = [
    { counterpartyKind: 'client' as const, counterpartyId: ID, clientId: ID, label: HOSTILE, isPrimaryContact: false, address: 'a@rossi.example' },
    { counterpartyKind: 'client_contact' as const, counterpartyId: ID, clientId: ID, label: 'Anna', isPrimaryContact: true, address: 'anna@rossi.example' },
  ];
  it('solo la scelta tra gli indirizzi dati, la versione nascosta e l’avviso fisso', () => {
    const html = renderToStaticMarkup(
      <ProposalSendForm opportunityId={ID} proposalId={ID} version={2} options={options} operationType="mail.message.send" resource="mail:casella-configurata" />,
    );
    expect(html).not.toContain('<textarea');
    expect(html).not.toMatch(/type="(text|email)"/);
    expect(html).toContain(`name="proposalId" value="${ID}"`);
    expect((html.match(/type="radio"/g) ?? []).length).toBe(2);
    // con più indirizzi la scelta la fai tu
    expect(html).not.toContain('checked');
    expect(html).toContain('non parte adesso');
    expect(html).not.toContain('<script');
    expect(hrefs(html)).toEqual([]);
  });

  it('un solo indirizzo ⇒ già scelto', () => {
    const html = renderToStaticMarkup(
      <ProposalSendForm opportunityId={ID} proposalId={ID} version={2} options={options.slice(1)} operationType="mail.message.send" resource="mail:casella-configurata" />,
    );
    expect(html).toContain('checked');
  });
});
