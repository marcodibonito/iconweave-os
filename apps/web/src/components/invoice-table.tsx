// Tabella delle fatture condivisa tra l'elenco (`/fatture`) e le schede di clienti e fornitori: stesse colonne, stessi
// importi (imponibile con l'IVA, totale, dovuto, residuo; note di credito in rosso con il segno meno), stessa riga di
// totale da `totals` dell'API. Qui non si calcola nulla: importi, stati e totali arrivano dall'API.
import type { InvoiceDirection, InvoiceListResponse, InvoiceResponse } from '@iconweave/contracts';
import Link from 'next/link';
import type { ApiRead } from '../lib/api-data';
import { countLabel, formatDate } from '../lib/format';
import { counterpartyOf, DOCUMENT_TYPE } from '../lib/invoice-labels';
import { COUNTERPARTY, type CounterpartyKind, counterpartyInvoicesHref } from '../lib/invoice-params';
import { DocumentAmount, NetWithVat } from './amount';
import { InvoiceIcon } from './icons';
import { DocumentTypePill, MissingPill, PaymentStatusPill } from './invoices';
import { InvoiceTotalsFooter } from './invoice-totals';
import { buttonClass, type Column, DataTable, EmptyState, Notice } from './ui';

/** Colonne della tabella; quella della controparte solo nell'elenco (nella scheda è la controparte stessa). */
export function invoiceColumns(direction: InvoiceDirection, showCounterparty: boolean): ReadonlyArray<Column<InvoiceResponse>> {
  const columns: Array<Column<InvoiceResponse>> = [
    {
      header: 'Documento',
      primary: true,
      cell: (invoice) => (
        <span className="ui-cell-stack">
          <Link href={`/fatture/${encodeURIComponent(invoice.id)}`} className="ui-row-link">
            {DOCUMENT_TYPE[invoice.documentType].label} {invoice.number}
          </Link>
          <span className="inv-tags">
            <DocumentTypePill type={invoice.documentType} />
            <MissingPill since={invoice.missingSince} />
          </span>
        </span>
      ),
    },
    { header: 'Data', cell: (invoice) => formatDate(invoice.issueDate) },
  ];
  if (showCounterparty) {
    columns.push({
      header: direction === 'issued' ? 'Cliente' : 'Fornitore',
      cell: (invoice) => {
        const party = counterpartyOf(invoice);
        if (!party) return '—';
        // Anagrafica creata dall'importazione: segnalata nella scheda della fattura, qui solo nel suggerimento.
        return (
          <Link href={party.href} title={party.createdByImport ? "Anagrafica creata dall'importazione: da controllare" : undefined}>
            {party.name}
          </Link>
        );
      },
    });
  }
  columns.push(
    // Imponibile e IVA come arrivano da Fatture in Cloud (mai ricavati dal totale); le note di credito con il segno meno.
    {
      header: 'Imponibile (I.V.A.)',
      numeric: true,
      cell: (invoice) => <NetWithVat net={invoice.netAmount} vat={invoice.vatAmount} currency={invoice.currency} documentType={invoice.documentType} />,
    },
    { header: 'Totale', numeric: true, cell: (invoice) => <DocumentAmount amount={invoice.totalAmount} currency={invoice.currency} documentType={invoice.documentType} /> },
    { header: 'Dovuto', numeric: true, cell: (invoice) => <DocumentAmount amount={invoice.dueAmount} currency={invoice.currency} documentType={invoice.documentType} /> },
    { header: 'Residuo', numeric: true, cell: (invoice) => <DocumentAmount amount={invoice.openAmount} currency={invoice.currency} documentType={invoice.documentType} /> },
    { header: 'Stato', cell: (invoice) => <PaymentStatusPill invoice={invoice} /> },
    {
      header: 'Prossima scadenza',
      cell: (invoice) =>
        invoice.documentType === 'credit_note' ? <span className="inv-muted">{formatDate(invoice.nextDueDate)}</span> : formatDate(invoice.nextDueDate),
    },
  );
  return columns;
}

/**
 * Tabella delle fatture con la riga di totale in fondo. `pages` > 1 ⇒ l'etichetta del totale dice che comprende
 * anche i documenti non mostrati (`moreNote`).
 */
export function InvoiceTable({
  data,
  direction,
  caption,
  showCounterparty,
  pages,
  moreNote,
}: {
  data: Pick<InvoiceListResponse, 'items' | 'totals'>;
  direction: InvoiceDirection;
  caption: string;
  showCounterparty: boolean;
  pages: number;
  moreNote?: string;
}) {
  // `inv-table` è il contenitore misurato da globals.css: la forma a schede dipende dalla larghezza del riquadro, non
  // della finestra, così vale uguale nell'elenco e nelle schede di clienti e fornitori.
  return (
    <div className="inv-table">
      <DataTable
        caption={caption}
        rows={data.items}
        columns={invoiceColumns(direction, showCounterparty)}
        rowKey={(invoice) => invoice.id}
        footer={<InvoiceTotalsFooter totals={data.totals} pages={pages} leading={showCounterparty ? 3 : 2} trailing={2} moreNote={moreNote} />}
      />
    </div>
  );
}

/** Fatture mostrate nella scheda di una controparte: le più recenti. */
export const COUNTERPARTY_INVOICE_LIMIT = 10;

/** Richiesta all'API delle fatture più recenti di una controparte (l'API le ordina dalla più recente). */
export function counterpartyInvoicesQuery(kind: CounterpartyKind, id: string, limit = COUNTERPARTY_INVOICE_LIMIT): string {
  const spec = COUNTERPARTY[kind];
  const query = new URLSearchParams({ direction: spec.direction, [spec.apiParam]: id, limit: String(limit), offset: '0' });
  return `/invoices?${query.toString()}`;
}

/**
 * Sezione «Fatture» della scheda di un cliente (emesse a lui) o di un fornitore (ricevute da lui): le più recenti, la
 * riga di totale su tutte (dall'API) e il rimando all'elenco filtrato quando ce ne sono altre.
 */
export function CounterpartyInvoices({
  kind,
  id,
  result,
}: {
  kind: CounterpartyKind;
  id: string;
  /** Risposta di `counterpartyInvoicesQuery`: le più recenti e i totali di tutte. */
  result: ApiRead<InvoiceListResponse>;
}) {
  const client = kind === 'client';
  if (result.kind !== 'ok') {
    return <Notice tone="error">Fatture non disponibili: {result.kind === 'error' ? result.message : 'servizio non raggiungibile.'}</Notice>;
  }
  const { data } = result;
  const total = data.totals.count;
  if (total === 0 || data.items.length === 0) {
    return (
      <EmptyState icon={<InvoiceIcon size={26} />} title={client ? 'Nessuna fattura emessa a questo cliente' : 'Nessuna fattura ricevuta da questo fornitore'}>
        Le fatture si leggono da Fatture in Cloud con un&apos;importazione: qui compaiono quelle collegate a questo {client ? 'cliente' : 'fornitore'}.
      </EmptyState>
    );
  }
  const more = total > data.items.length;
  const subject = client ? 'Fatture emesse al cliente' : 'Fatture ricevute dal fornitore';
  return (
    <>
      <p className="card-note inv-party-count">
        {countLabel(total, 'documento', 'documenti')} in tutto
        {more ? `: qui ${data.items.length === 1 ? "l'ultimo" : `i ${data.items.length} più recenti`}. ` : '.'}
        {more && (
          <Link href={counterpartyInvoicesHref(kind, id)} className={buttonClass('secondary', 'sm')}>
            Vedi tutte le fatture
          </Link>
        )}
      </p>
      <InvoiceTable
        data={data}
        direction={COUNTERPARTY[kind].direction}
        caption={`${subject}, dalla più recente`}
        showCounterparty={false}
        pages={more ? 2 : 1}
        moreNote=", compresi quelli non mostrati qui"
      />
      <p className="card-note">
        Dovuto: somma delle rate valide (il totale se non ce ne sono; zero se sono tutte stornate). Residuo: rate valide ancora da {client ? 'incassare' : 'pagare'}. La riga di totale
        somma tutti i documenti {client ? 'emessi a questo cliente' : 'ricevuti da questo fornitore'}, di tutti gli anni; le note di credito si sottraggono e
        valute diverse restano su righe separate.
      </p>
    </>
  );
}

/**
 * Etichetta del filtro per controparte in `/fatture`: nome (testo semplice, letto dall'API per identificativo), rimando
 * alla scheda e comando per togliere il filtro. Con tutti gli anni lo spiega.
 */
export function CounterpartyFilterLabel({
  kind,
  id,
  name,
  allYears,
  removeHref,
}: {
  kind: CounterpartyKind;
  id: string;
  name: string;
  allYears: boolean;
  removeHref: string;
}) {
  const spec = COUNTERPARTY[kind];
  return (
    <div className="inv-party-filter" role="group" aria-label={`Filtro per ${spec.noun}`}>
      <p className="inv-party-filter-head">
        <span className="inv-party-filter-label">{kind === 'client' ? 'Solo le fatture emesse a' : 'Solo le fatture ricevute da'}</span>{' '}
        <strong className="inv-party-filter-name">{name}</strong>
      </p>
      <div className="ui-button-row">
        <Link href={`${spec.base}/${encodeURIComponent(id)}`} className={buttonClass('secondary', 'sm')}>
          Scheda del {spec.noun}
        </Link>
        <Link href={removeHref} className={buttonClass('ghost', 'sm')}>
          Togli il filtro per {spec.noun}
        </Link>
      </div>
      <p className="card-note">
        {allYears
          ? `Con il filtro per ${spec.noun} l'elenco parte da tutti gli anni, come la riga di totale nella scheda del ${spec.noun}: la fascia dei mesi mostra l'anno del documento più recente. Scegli un anno o un mese per restringere, «Tutti gli anni» per tornare all'insieme completo.`
          : `Elenco ristretto al periodo scelto nella fascia dei mesi; «Tutti gli anni» mostra tutti i documenti del ${spec.noun}.`}
      </p>
    </div>
  );
}
