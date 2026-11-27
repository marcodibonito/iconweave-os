import type { InvoiceListResponse, InvoiceResponse } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ApiRead } from '../lib/api-data';
import { CounterpartyFilterLabel, CounterpartyInvoices, counterpartyInvoicesQuery, InvoiceTable } from './invoice-table';

// Sezione «Fatture» nelle schede di clienti e fornitori e tabella condivisa con /fatture, rese come testo.

const CLIENT = '0b6f3c1e-2a4d-4c8e-9f10-1a2b3c4d5e6f';
const SUPPLIER = '9e8d7c6b-5a49-4382-b170-6f5e4d3c2b1a';

const invoice = (n: number, overrides: Partial<InvoiceResponse> = {}): InvoiceResponse => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  direction: 'issued',
  documentType: 'invoice',
  ficDocumentId: `fic-${n}`,
  number: `${n}/A`,
  issueDate: '2026-03-10',
  client: { id: CLIENT, name: 'Rossi Srl', vatNumber: null, createdByImport: false },
  supplier: null,
  netAmount: '100.00',
  vatAmount: '22.00',
  totalAmount: '122.00',
  currency: 'EUR',
  dueDate: '2026-04-10',
  dueAmount: '122.00',
  paidAmount: '0.00',
  openAmount: '122.00',
  paymentStatus: 'unpaid',
  category: null,
  nextDueDate: '2026-04-10',
  lastPaidOn: null,
  contractId: null,
  subscriptionId: null,
  missingSince: null,
  importedAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-01T10:00:00.000Z',
  ...overrides,
});

function list(items: InvoiceResponse[], count = items.length, totalAmount = '1220.00'): ApiRead<InvoiceListResponse> {
  return {
    kind: 'ok',
    data: {
      items,
      total: count,
      limit: 10,
      offset: 0,
      totals: {
        count,
        byCurrency:
          count === 0 ? [] : [{ currency: 'EUR', count, netAmount: '1000.00', vatAmount: '220.00', totalAmount, dueAmount: totalAmount, openAmount: '366.00' }],
      },
    },
  };
}

const clean = (html: string) => html.replace(/[  ]|&nbsp;/g, ' ');
const renderClient = (result: ApiRead<InvoiceListResponse>) => clean(renderToStaticMarkup(<CounterpartyInvoices kind="client" id={CLIENT} result={result} />));

describe('fatture nella scheda di un cliente', () => {
  it('richiesta all’API: emesse al cliente, le 10 più recenti', () => {
    expect(counterpartyInvoicesQuery('client', CLIENT)).toBe(`/invoices?direction=issued&clientId=${CLIENT}&limit=10&offset=0`);
    expect(counterpartyInvoicesQuery('supplier', SUPPLIER)).toBe(`/invoices?direction=received&supplierId=${SUPPLIER}&limit=10&offset=0`);
  });

  it('con fatture: righe verso /fatture/{id}, colonne dell’elenco senza la controparte, totale dall’API, nessun rimando se sono tutte', () => {
    const html = renderClient(list([invoice(1), invoice(2)], 2, '244.00'));
    expect(html).toContain('href="/fatture/00000000-0000-4000-8000-000000000001"');
    expect(html).toContain('Fattura 1/A');
    for (const header of ['Documento', 'Data', 'Imponibile (I.V.A.)', 'Totale', 'Dovuto', 'Residuo', 'Stato', 'Prossima scadenza']) {
      expect(html).toMatch(new RegExp(`<th scope="col" class="(ui-num)?">${header.replace(/[().]/g, '\\$&')}</th>`));
    }
    expect(html).not.toContain('>Cliente</th>');
    expect(html).toContain('2 documenti in tutto');
    expect(html).toContain('<th scope="row" colSpan="2" class="ui-cell-primary">Totale di 2 documenti</th>');
    expect(html).toContain('<td data-label="Totale" class="ui-num">244,00 €</td>');
    expect(html).not.toContain('Vedi tutte le fatture');
  });

  it('più fatture di quelle mostrate: 10 righe, totale su tutte detto in parole, rimando all’elenco filtrato', () => {
    const items = Array.from({ length: 10 }, (_, i) => invoice(i + 1));
    const html = renderClient(list(items, 14, '1708.00'));
    expect(html.match(/<tr>/g)?.length).toBe(11); // intestazione + 10 righe
    expect(html).toContain('14 documenti in tutto');
    expect(html).toContain('qui i 10 più recenti');
    expect(html).toContain(`href="/fatture?cliente=${CLIENT}"`);
    expect(html).toContain('Vedi tutte le fatture');
    expect(html).toContain('Totale di 14 documenti, compresi quelli non mostrati qui');
    expect(html).toContain('<td data-label="Totale" class="ui-num">1.708,00 €</td>');
  });

  it('vuota: una frase, senza tabella e senza riga di totale', () => {
    const html = renderClient(list([], 0));
    expect(html).toContain('Nessuna fattura emessa a questo cliente');
    expect(html).not.toContain('<table');
    expect(html).not.toContain('Totale di');
  });

  it('nota di credito: etichetta, importi in rosso con il meno; documento non più presente segnalato', () => {
    const html = renderClient(list([invoice(1, { documentType: 'credit_note', number: '3/NC', missingSince: '2026-10-01T00:00:00.000Z' })], 1, '-122.00'));
    expect(html).toContain('Nota di credito 3/NC');
    expect(html).toContain('<span class="inv-negative"><span aria-hidden="true">−</span><span class="sr-only">meno </span>122,00 €</span>');
    expect(html).toContain('Non più in Fatture in Cloud');
  });

  it('stornata (0057): stato «Stornata» e dovuto e residuo a zero come arrivano dall’API', () => {
    const html = renderClient(list([invoice(7, { dueAmount: '0.00', openAmount: '0.00', paymentStatus: 'reversed', nextDueDate: null })], 1, '122.00'));
    expect(html).toContain('Stornata');
    expect(html).not.toContain('Da incassare');
    expect(html).toContain('0,00 €');
    expect(html).toContain('zero se sono tutte stornate');
  });

  it('API non raggiungibile: lo dice, senza tabella', () => {
    const html = renderClient({ kind: 'unreachable' });
    expect(html).toContain('Fatture non disponibili');
    expect(html).not.toContain('<table');
  });

  it('nessun markup dai dati', () => {
    const html = renderClient(list([invoice(1, { number: '<img src=x onerror=alert(1)>' })], 1));
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});

describe('fatture nella scheda di un fornitore', () => {
  it('vuota: la frase del fornitore; con fatture e altre oltre: rimando alle ricevute filtrate', () => {
    expect(renderToStaticMarkup(<CounterpartyInvoices kind="supplier" id={SUPPLIER} result={list([], 0)} />)).toContain('Nessuna fattura ricevuta da questo fornitore');
    const items = Array.from({ length: 10 }, (_, i) => invoice(i + 1, { direction: 'received', client: null }));
    const html = renderToStaticMarkup(<CounterpartyInvoices kind="supplier" id={SUPPLIER} result={list(items, 12)} />);
    expect(html).toContain(`href="/fatture?verso=received&amp;fornitore=${SUPPLIER}"`);
    expect(html).toContain('ancora da pagare');
  });
});

describe('tabella dell’elenco', () => {
  it('con la colonna della controparte: tre colonne prima degli importi nella riga di totale', () => {
    const data = list([invoice(1)]);
    if (data.kind !== 'ok') throw new Error('atteso ok');
    const html = clean(renderToStaticMarkup(<InvoiceTable data={data.data} direction="issued" caption="Fatture" showCounterparty pages={3} />));
    expect(html).toContain('>Cliente</th>');
    expect(html).toContain(`href="/clienti/${CLIENT}"`);
    expect(html).toContain('colSpan="3"');
    expect(html).toContain('compresi quelli delle altre pagine');
  });

  it('dentro il contenitore `inv-table`, da cui dipende la forma a schede, sia nell’elenco sia nella scheda', () => {
    const data = list([invoice(1)]);
    if (data.kind !== 'ok') throw new Error('atteso ok');
    const listHtml = renderToStaticMarkup(<InvoiceTable data={data.data} direction="issued" caption="Fatture" showCounterparty pages={1} />);
    expect(listHtml.startsWith('<div class="inv-table"><div class="ui-table-wrap"><table class="ui-table">')).toBe(true);
    expect(renderClient(data)).toContain('<div class="inv-table"><div class="ui-table-wrap"><table class="ui-table">');
  });
});

describe('etichetta del filtro in /fatture', () => {
  it('nome in evidenza come testo, rimando alla scheda, comando per togliere il filtro; spiega «tutti gli anni»', () => {
    const html = renderToStaticMarkup(
      <CounterpartyFilterLabel kind="client" id={CLIENT} name={'Rossi <b>Srl</b>'} allYears removeHref="/fatture?stato=unpaid" />,
    );
    expect(html).toContain('Solo le fatture emesse a');
    expect(html).toContain('Rossi &lt;b&gt;Srl&lt;/b&gt;');
    expect(html).not.toContain('<b>');
    expect(html).toContain(`href="/clienti/${CLIENT}"`);
    expect(html).toContain('href="/fatture?stato=unpaid"');
    expect(html).toContain('Togli il filtro per cliente');
    expect(html).toContain('tutti gli anni');
  });

  it('fornitore in un anno scelto', () => {
    const html = renderToStaticMarkup(<CounterpartyFilterLabel kind="supplier" id={SUPPLIER} name="Studio Bianchi" allYears={false} removeHref="/fatture?verso=received" />);
    expect(html).toContain('Solo le fatture ricevute da');
    expect(html).toContain(`href="/fornitori/${SUPPLIER}"`);
    expect(html).toContain('Scheda del fornitore');
    expect(html).toContain('«Tutti gli anni» mostra tutti i documenti del fornitore');
  });
});
