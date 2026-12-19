import {
  type FicConnectionResponse,
  INVOICE_DOCUMENT_TYPES,
  INVOICE_PAYMENT_STATUSES,
  type InvoiceDirection,
  type InvoiceListResponse,
  type InvoiceMonthlySummaryResponse,
} from '@iconweave/contracts';
import { ConnectionStatus, ImportsLink, InvoiceTabs } from '../../components/invoices';
import { InvoiceIcon } from '../../components/icons';
import { InvoiceMonthBand } from '../../components/invoice-month-band';
import { CounterpartyFilterLabel, InvoiceTable } from '../../components/invoice-table';
import { ButtonLink, Card, EmptyState, FilterLinks, Notice, PageHeader, Pagination, Pill, SearchBar } from '../../components/ui';
import { DataAgeBanner } from '../../components/data-age';
import { WorkPage } from '../../components/work-page';
import { apiGet } from '../../lib/api-data';
import { getConnections } from '../../lib/connection-data';
import { countLabel, formatDateTime } from '../../lib/format';
import {
  connectionIssues,
  CREDIT_NOTE_NOTE,
  DOCUMENT_TYPE,
  IMPORT_STATUS,
  paymentStatusFilterLabel,
} from '../../lib/invoice-labels';
import {
  COUNTERPARTY,
  type CounterpartyKind,
  counterpartyHrefs,
  ignoredCounterpartyText,
  invoiceListQuery,
  readCounterparty,
  readInvoiceView,
  viewParams,
  viewTitle,
  yearOf,
} from '../../lib/invoice-params';
import { currentYear, type InvoicePeriod, periodParams, summaryQuery } from '../../lib/invoice-period';
import { type FilterSpec, keepFields, listHref, listPagination, type ListParams, readListParams, type SearchParams } from '../../lib/list-params';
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
  const listParams = readListParams(raw, FILTERS);
  const direction: InvoiceDirection = listParams.filters.verso === 'received' ? 'received' : 'issued';
  // Filtro per controparte (`cliente` nelle emesse, `fornitore` nelle ricevute): vale solo se l'API trova la
  // controparte nell'azienda della sessione; altrimenti si ignora e lo si dice.
  const request = readCounterparty(raw, direction);
  const ignored = [...request.ignored];
  let party: { kind: CounterpartyKind; id: string; name: string } | null = null;
  if (request.filter) {
    const { kind, id } = request.filter;
    const read = await apiGet<{ name: string }>(`${kind === 'client' ? '/clients' : '/suppliers'}/${encodeURIComponent(id)}`);
    if (read.kind === 'unreachable') return <ServiceUnavailable retryHref={BASE} />;
    if (read.kind === 'ok') party = { kind, id, name: read.data.name };
    else ignored.push({ kind, reason: 'unknown' });
  }
  // Periodo della fascia dei mesi: anno (predefinito quello corrente, nel fuso Europe/Rome) e mese facoltativo; con il
  // filtro per controparte e senza anno, tutti gli anni (null). Sta nell'indirizzo insieme agli altri filtri, così ogni
  // collegamento della pagina lo conserva.
  const view = readInvoiceView(raw, currentYear(), party !== null);
  const params: ListParams = {
    ...listParams,
    filters: {
      ...listParams.filters,
      ...definedOnly(viewParams(view)),
      ...(party ? { [COUNTERPARTY[party.kind].param]: party.id } : {}),
    },
  };
  const query = invoiceListQuery(params, FILTERS, direction, view);
  // Con tutti gli anni la fascia mostra l'anno del documento più recente (l'API ordina dalla data più recente): dalla
  // prima riga della prima pagina, o con una lettura di una riga sola dalle pagine successive.
  const firstPageQuery = invoiceListQuery({ ...params, page: 1 }, FILTERS, direction, view, 1);
  const summaryFor = (year: number) =>
    apiGet<InvoiceMonthlySummaryResponse>(`/invoices/monthly-summary${summaryQuery(direction, year, params)}`);
  const [result, connection, connections, latest, periodSummary] = await Promise.all([
    apiGet<InvoiceListResponse>(`/invoices${query}`),
    apiGet<FicConnectionResponse>('/imports/fatture-in-cloud/connection'),
    getConnections(),
    view === null && params.page > 1 ? apiGet<InvoiceListResponse>(`/invoices${firstPageQuery}`) : Promise.resolve(null),
    view === null ? Promise.resolve(null) : summaryFor(view.year),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const latestRead = latest ?? result;
  const latestRow = latestRead.kind === 'ok' ? latestRead.data.items[0] : undefined;
  const summary = periodSummary ?? (await summaryFor(yearOf(latestRow?.issueDate) ?? currentYear()));
  const hrefFor = (target: InvoicePeriod) => listHref(BASE, params, { filters: periodParams(target) });
  const partyHrefs = counterpartyHrefs(BASE, params);
  const status = params.filters.stato;
  const type = params.filters.tipo;
  const filtered = Boolean(params.q || status || type);
  // La ricerca conserva verso, filtri, periodo e controparte.
  const keep = keepFields(params, params.filters);
  const title = viewTitle(direction, view);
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
      <DataAgeBanner connections={connections} area="invoices" />
      <section className="ui-card inv-band-card" aria-label="Fatture per mese">
        {summary.kind === 'ok' ? (
          <InvoiceMonthBand summary={summary.data} selected={view} hrefFor={hrefFor} {...(party ? { allYearsHref: partyHrefs.allYears } : {})} />
        ) : (
          <Notice tone="error">{summary.kind === 'error' ? summary.message : 'Riepilogo per mese non disponibile.'}</Notice>
        )}
      </section>
      {connection.kind === 'ok' && issues.length > 0 && (
        <Card title="Collegamento a Fatture in Cloud" action={<ImportsLink label="Dettagli" />}>
          <ConnectionStatus connection={connection.data} compact />
        </Card>
      )}
      {ignored.map((item) => (
        <Notice key={`${item.kind}-${item.reason}`} tone="info">
          {ignoredCounterpartyText(item)}
        </Notice>
      ))}
      <Card title={title}>
        {party && (
          <CounterpartyFilterLabel kind={party.kind} id={party.id} name={party.name} allYears={view === null} removeHref={partyHrefs.remove} />
        )}
        {result.kind === 'ok' && (
          // Solo conteggio: il periodo è nel titolo, gli importi nella riga di totale in fondo alla tabella.
          <p className="card-note inv-period-note">
            {countLabel(result.data.totals.count, 'documento', 'documenti')}
            {party && ` · ${party.kind === 'client' ? 'emessi a' : 'ricevuti da'} ${party.name}`}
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
            {result.data.items.length === 0 && <EmptyList filtered={filtered || party !== null} title={title} />}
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
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <InvoiceTable data={data} direction={direction} caption={caption} showCounterparty pages={summary.pages} />
      <Pagination {...summary} />
      <p className="card-note">
        Dovuto: somma delle rate valide (il totale se non ce ne sono; zero se sono tutte stornate). Residuo: rate valide ancora da {direction === 'issued' ? 'incassare' : 'pagare'}.
        Stato e importi li calcola il sistema dalle rate lette da Fatture in Cloud. La riga di totale somma tutti i documenti
        che corrispondono a periodo, ricerca e filtri{summary.pages > 1 ? ', anche quelli delle altre pagine' : ''}; le note di
        credito si sottraggono e valute diverse restano su righe separate.
      </p>
      {hasCreditNotes && (
        <p className="card-note">
          <Pill tone="high">Nota di credito</Pill> {CREDIT_NOTE_NOTE}
        </p>
      )}
    </>
  );
}
