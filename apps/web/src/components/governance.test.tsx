import type { CapabilityResponse } from '@iconweave/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CapabilityView, OperationName } from './governance';

// Un permesso nella pagina «Agenti e permessi» è una sezione comprimibile, chiusa all'apertura: la riga chiusa dice
// operazione, livello massimo, risorse in breve e stato; aperta mostra tutti i dati di sempre e i comandi, che non
// stanno mai dentro il summary (un pulsante dentro un summary non si usa bene da tastiera).
const render = (node: ReactElement): string => renderToStaticMarkup(node).replace(/[  ]|&nbsp;/g, ' ');

const NOW = new Date('2026-11-16T09:00:00Z');

const base: CapabilityResponse = {
  agentKey: 'cfo',
  operationType: 'fic.issued_invoices.list',
  maxLevel: 'L0',
  allowedResources: ['fic:azienda-configurata'],
  allowedRecipients: null,
  maxCostCentsPerAction: 0,
  expiresAt: null,
  suspension: null,
};

const summaryOf = (html: string): string => {
  const match = /<summary[^>]*>([\s\S]*?)<\/summary>/.exec(html);
  if (!match?.[1]) throw new Error('summary mancante');
  return match[1];
};
const bodyOf = (html: string): string => html.slice(html.indexOf('</summary>'));

describe('CapabilityView', () => {
  it('è un details chiuso per impostazione predefinita, aperto solo con defaultOpen', () => {
    const closed = render(<CapabilityView capability={base} now={NOW} />);
    expect(closed).toMatch(/^<details class="gov-cap"/);
    expect(closed).not.toMatch(/<details[^>]*\sopen/);
    const open = render(<CapabilityView capability={base} now={NOW} defaultOpen />);
    expect(open).toMatch(/<details[^>]*\sopen=""/);
  });

  it('la riga chiusa ha il titolo h3, il livello massimo, le risorse in breve e «In vigore»', () => {
    const summary = summaryOf(render(<CapabilityView capability={base} now={NOW} />));
    expect(summary).toMatch(/<h3 class="gov-cap-title">[^<]+<\/h3>/);
    expect(summary).toContain('L0 · ');
    expect(summary).toContain('fic:azienda-configurata');
    expect(summary).toContain('In vigore');
    expect(summary).toContain('gov-cap-arrow');
    // Nel summary solo contenuto di frase: l'elenco delle risorse diventa testo.
    expect(summary).not.toContain('<ul');
  });

  it('risorse: tutte, nessuna, elenco unito e intero nel title; niente se l\'operazione non le prevede', () => {
    const all = summaryOf(render(<CapabilityView capability={{ ...base, allowedResources: null }} now={NOW} />));
    expect(all).toContain('Tutte (azienda su Fatture in Cloud)');
    const none = summaryOf(render(<CapabilityView capability={{ ...base, allowedResources: [] }} now={NOW} />));
    expect(none).toContain('Nessuno');
    const many = summaryOf(render(<CapabilityView capability={{ ...base, allowedResources: ['uno', 'due', 'tre'] }} now={NOW} />));
    expect(many).toContain('uno, due, tre');
    expect(many).toMatch(/class="gov-cap-res" title="Risorse ammesse: uno, due, tre"/);
    const unknown = summaryOf(render(<CapabilityView capability={{ ...base, operationType: 'operazione.sconosciuta' }} now={NOW} />));
    expect(unknown).not.toContain('gov-cap-res');
  });

  it('lo stato sospeso o scaduto si vede da chiuso, con il fondo neutro', () => {
    const suspended = render(
      <CapabilityView capability={{ ...base, suspension: { reason: 'Verifica', at: '2026-11-15T10:00:00Z' } }} now={NOW} />,
    );
    expect(suspended).toMatch(/^<details class="gov-cap gov-cap-off"/);
    expect(summaryOf(suspended)).toContain('Sospeso');
    expect(summaryOf(suspended)).not.toContain('In vigore');
    const expired = render(<CapabilityView capability={{ ...base, expiresAt: '2026-11-01T00:00:00Z' }} now={NOW} />);
    expect(expired).toMatch(/^<details class="gov-cap gov-cap-off"/);
    expect(summaryOf(expired)).toContain('Scaduto');
    expect(summaryOf(expired)).not.toContain('In vigore');
  });

  it('aperto mostra il livello di base, tutte e sette le righe e le azioni fuori dal summary', () => {
    const html = render(
      <CapabilityView
        capability={{ ...base, operationType: 'mail.message.send', maxLevel: 'L2', allowedRecipients: ['a@b.it'] }}
        now={NOW}
        actions={<button type="button">Sospendi</button>}
      />,
    );
    const body = bodyOf(html);
    expect(body).toContain('Livello di base L2');
    for (const label of [
      'Operazione',
      'Livello massimo',
      'Risorse ammesse',
      'Destinatari ammessi',
      'Tetto di costo',
      'Scadenza',
      'Sospensione',
    ]) {
      expect(body).toContain(`<dt>${label}</dt>`);
    }
    expect(body.match(/<dt>/g)).toHaveLength(7);
    expect(body).toContain('<code class="gov-code">mail.message.send</code>');
    expect(body).toContain('a@b.it');
    expect(body).toContain('Sospendi</button>');
    expect(summaryOf(html)).not.toContain('<button');
  });

  it('operazione non più nel registro (fic.payments.list): codice come testo, «Non più nel registro», nessun errore', () => {
    const html = render(<CapabilityView capability={{ ...base, operationType: 'fic.payments.list' }} now={NOW} />);
    expect(html).toMatch(/^<details class="gov-cap gov-cap-off"/);
    const summary = summaryOf(html);
    expect(summary).toContain('<h3 class="gov-cap-title">Operazione non più nel registro (fic.payments.list)</h3>');
    expect(summary).toContain('Non più nel registro');
    expect(summary).not.toContain('In vigore');
    const body = bodyOf(html);
    expect(body).toContain('il Governor ignora questo permesso e la nega. Si può solo revocare.');
    expect(body).toContain('<span>Operazione non più nel registro</span><code class="gov-code">fic.payments.list</code>');
    expect(body).not.toContain('Livello di base');
  });

  it('senza azioni non mette la riga dei pulsanti', () => {
    expect(render(<CapabilityView capability={base} now={NOW} />)).not.toContain('ui-button-row');
  });
});

describe('OperationName', () => {
  it('nell\'audit e nel registro un\'operazione tolta mostra il codice e «Operazione non più nel registro»', () => {
    expect(render(<OperationName type="fic.payments.list" />)).toBe(
      '<span class="gov-operation"><span>Operazione non più nel registro</span><code class="gov-code">fic.payments.list</code></span>',
    );
    const known = render(<OperationName type="fic.payment_accounts.list" />);
    expect(known).toContain('<span>Lettura dei conti di pagamento</span>');
    expect(known).toContain('Fatture in Cloud');
  });
});
