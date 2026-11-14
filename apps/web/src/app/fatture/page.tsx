import {
  type FicConnectionResponse,
  INVOICE_DOCUMENT_TYPES,
  INVOICE_PAYMENT_STATUSES,
  type InvoiceDirection,
  type InvoiceListResponse,
  type InvoiceMonthlySummaryResponse,
  type InvoiceResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { ConnectionStatus, DocumentTypePill, ImportsLink, InvoiceTabs, MissingPill, PaymentStatusPill } from '../../components/invoices';
import { InvoiceIcon } from '../../components/icons';
import { InvoiceMonthBand } from '../../components/invoice-month-band';
import { DocumentAmount, NetWithVat } from '../../components/amount';
import { InvoiceTotalsFooter } from '../../components/invoice-totals';
import { ButtonLink, Card, type Column, DataTable, EmptyState, FilterLinks, Notice, PageHeader, Pagination, Pill, SearchBar } from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { apiGet } from '../../lib/api-data';
import { countLabel, formatDate, formatDateTime } from '../../lib/format';
import {
  connectionIssues,
  counterpartyOf,
  CREDIT_NOTE_NOTE,
  DOCUMENT_TYPE,
  IMPORT_STATUS,
  paymentStatusFilterLabel,
} from '../../lib/invoice-labels';
import {
  currentYear,
  type InvoicePeriod,
  periodBounds,
  periodParams,
  periodTitle,
  readInvoicePeriod,
  summaryQuery,
} from '../../lib/invoice-period';
import { apiListQuery, type FilterSpec, listHref, type ListParams, pageSummary, readListParams, type SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Fatture · Iconweave OS' };

const BASE = '/fatture';
/** Vista: emesse (predefinita, fuori dall'indirizzo) o ricevute; filtri che l'API offre: stato di pagamento e tipo. */
const FILTERS: readonly FilterSpec[] = [
  { param: 'verso', apiParam: 'direction', values: ['received'] },
  { param: 'stato', apiParam: 'paymentStatus', values: INVOICE_PAYMENT_STATUSES },
  { param: 'tipo', apiParam: 'documentType', values: INVOICE_DOCUMENT_TYPES },
];

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const raw = await searchParams;
  // Periodo della fascia dei mesi: anno (predefinito quello corrente, nel fuso Europe/Rome) e mese facoltativo.
  // Stanno nell'indirizzo insieme agli altri filtri, così ogni collegamento della pagina li conserva.
  const period = readInvoicePeriod(raw, currentYear());
  const listParams = readListParams(raw, FILTERS);
  const params: ListParams = { ...listParams, filters: { ...listParams.filters, ...definedOnly(periodParams(period)) } };
  const direction: InvoiceDirection = params.filters.verso === 'received' ? 'received' : 'issued';
  const bounds = periodBounds(period);
  const query = `${apiListQuery(params, FILTERS)}${direction === 'issued' ? '&direction=issued' : ''}&from=${bounds.from}&to=${bounds.to}`;
  const [result, summary, connection] = await Promise.all([
    apiGet<InvoiceListResponse>(`/invoices${query}`),
    apiGet<InvoiceMonthlySummaryResponse>(`/invoices/monthly-summary${summaryQuery(direction, period.year, params)}`),
    apiGet<FicConnectionResponse>('/imports/fatture-in-cloud/connection'),
  ]);
  const hrefFor = (target: InvoicePeriod) => listHref(BASE, params, { filters: periodParams(target) });
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const status = params.filters.stato;
  const type = params.filters.tipo;
  const filtered = Boolean(params.q || status || type);
  const keep: Record<string, string> = {};
  if (params.filters.verso) keep.verso = params.filters.verso;
  if (status) keep.stato = status;
  if (type) keep.tipo = type;
  keep.anno = String(period.year);
  if (period.month !== null) keep.mese = String(period.month);
  const title = periodTitle(direction, period);
  const lastRun = connection.kind === 'ok' ? connection.data.lastRun : null;
  const issues = connection.kind === 'ok' ? connectionIssues(connection.data) : [];

  return (
    <WorkPage
      section="fatture"
      header={
        <PageHeader
          eyebrow="Amministrazione · lette da Fatture in Cloud"
          title="Fatture"
          meta={
            <>
              <InvoiceTabs active={direction} />
              {lastRun && (
                <span>
                  Ultima importazione: {formatDateTime(lastRun.requestedAt)} · {IMPORT_STATUS[lastRun.status].label.toLowerCase()}
                </span>
              )}
            </>
          }
          actions={<ImportsLink label="Importazioni" />}
        />
      }
    >
      <section className="ui-card inv-band-card" aria-label="Fatture per mese">
        {summary.kind === 'ok' ? (
          <InvoiceMonthBand summary={summary.data} selected={period} hrefFor={hrefFor} />
        ) : (
          <Notice tone="error">{summary.kind === 'error' ? summary.message : 'Riepilogo per mese non disponibile.'}</Notice>
        )}
      </section>
      {connection.kind === 'ok' && issues.length > 0 && (
        <Card title="Collegamento a Fatture in Cloud" action={<ImportsLink label="Dettagli" />}>
          <ConnectionStatus connection={connection.data} compact />
        </Card>
      )}
      <Card title={title}>
        {result.kind === 'ok' && (
          // Solo conteggio: il periodo è nel titolo, gli importi nella riga di totale in fondo alla tabella.
          <p className="card-note inv-period-note">
            {countLabel(result.data.totals.count, 'documento', 'documenti')}
            {filtered && ' · con la ricerca e i filtri scelti'}
          </p>
        )}
        <div className="ui-toolbar">
          <SearchBar action={BASE} label="Cerca tra le fatture" placeholder="Numero, cliente o fornitore" value={params.q} keep={keep} />
          <FilterLinks
            label="Filtra per stato di pagamento"
            items={[
              { label: 'Tutte', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !status },
              ...INVOICE_PAYMENT_STATUSES.map((value) => ({
                label: paymentStatusFilterLabel(direction, value),
                href: listHref(BASE, params, { filters: { stato: value } }),
                active: status === value,
              })),
            ]}
          />
          <FilterLinks
            label="Filtra per tipo di documento"
            items={[
              { label: 'Tutti i tipi', href: listHref(BASE, params, { filters: { tipo: undefined } }), active: !type },
              ...INVOICE_DOCUMENT_TYPES.map((value) => ({
                label: DOCUMENT_TYPE[value].filter,
                href: listHref(BASE, params, { filters: { tipo: value } }),
                active: type === value,
              })),
            ]}
          />
        </div>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : (
          <>
            {result.data.items.length === 0 && <EmptyList filtered={filtered} title={title} />}
            <ListBody data={result.data} params={params} direction={direction} caption={title} />
          </>
        )}
      </Card>
    </WorkPage>
  );
}

/** Elenco vuoto: per i filtri scelti o per il periodo. Sotto resta la tabella con la riga di totale a zero. */
function EmptyList({ filtered, title }: { filtered: boolean; title: string }) {
  return filtered ? (
    <EmptyState icon={<InvoiceIcon size={26} />} title="Nessun documento trovato">
      Nessun documento corrisponde alla ricerca o ai filtri scelti. La ricerca guarda il numero del documento e il nome del cliente o del fornitore.
    </EmptyState>
  ) : (
    <>
      <EmptyState icon={<InvoiceIcon size={26} />} title={`Nessun documento: ${title.charAt(0).toLowerCase()}${title.slice(1)}`}>
        Nel periodo scelto non ci sono documenti: scegli un altro mese o un altro anno nella fascia dei mesi. Fatture e
        note di credito si leggono da Fatture in Cloud, in sola lettura, con un&apos;importazione: qui compare solo ciò che
        un&apos;importazione ha letto davvero.
      </EmptyState>
      <div className="ui-empty-actions">
        <ButtonLink href="/fatture/importazioni" variant="primary">
          Vai alle importazioni
        </ButtonLink>
      </div>
    </>
  );
}

/** Toglie le voci senza valore (parametri dell'indirizzo assenti). */
function definedOnly(values: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(values)) if (value !== undefined) out[name] = value;
  return out;
}

function ListBody({
  data,
  params,
  direction,
  caption,
}: {
  data: InvoiceListResponse;
  params: ListParams;
  direction: InvoiceDirection;
  caption: string;
}) {
  const hasCreditNotes = data.items.some((invoice) => invoice.documentType === 'credit_note');
  const columns: ReadonlyArray<Column<InvoiceResponse>> = [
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
    {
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
    },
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
  ];
  const summary = pageSummary(data.total, params.page, data.items.length);
  return (
    <>
      <DataTable
        caption={caption}
        rows={data.items}
        columns={columns}
        rowKey={(invoice) => invoice.id}
        footer={<InvoiceTotalsFooter totals={data.totals} pages={summary.pages} leading={3} trailing={2} />}
      />
      <Pagination
        {...summary}
        prevHref={summary.page > 1 ? listHref(BASE, params, { page: summary.page - 1 }) : null}
        nextHref={summary.page < summary.pages ? listHref(BASE, params, { page: summary.page + 1 }) : null}
      />
      <p className="card-note">
        Dovuto: somma delle rate valide (il totale se non ce ne sono). Residuo: rate valide ancora da {direction === 'issued' ? 'incassare' : 'pagare'}.
        Stato e importi li calcola il sistema dalle rate lette da Fatture in Cloud. La riga di totale somma tutti i documenti
        che corrispondono a periodo, ricerca e filtri, anche quelli delle altre pagine; le note di credito si sottraggono e
        valute diverse restano su righe separate.
      </p>
      {hasCreditNotes && (
        <p className="card-note">
          <Pill tone="high">Nota di credito</Pill> {CREDIT_NOTE_NOTE}
        </p>
      )}
    </>
  );
}
