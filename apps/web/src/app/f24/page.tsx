import { type ListResponse, TAX_PAYMENT_STATUSES, type TaxPaymentResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { PlusIcon, TaxIcon } from '../../components/icons';
import {
  ButtonLink,
  Card,
  type Column,
  DataTable,
  EmptyState,
  FilterLinks,
  Notice,
  PageHeader,
  Pagination,
  Pill,
  SearchBar,
} from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { apiGet } from '../../lib/api-data';
import { referenceLabel, TAX_PAYMENT_STATUS, TAX_PAYMENT_STATUS_FILTER } from '../../lib/accounting-labels';
import { zonedParts } from '../../lib/calendar';
import { formatAmount, formatDate } from '../../lib/format';
import { apiListQuery, type FilterSpec, listHref, type ListParams, pageSummary, readListParams, type SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'F24 · Iconweave OS' };

const BASE = '/f24';
/** Anni ammessi dall'API (2000–2100): quelli mostrati come filtro sono gli ultimi e il prossimo. */
const YEARS = Array.from({ length: 101 }, (_, index) => String(2000 + index));
const FILTERS: readonly FilterSpec[] = [
  { param: 'stato', apiParam: 'status', values: TAX_PAYMENT_STATUSES },
  { param: 'anno', apiParam: 'referenceYear', values: YEARS },
];

export default async function TaxPaymentsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, FILTERS);
  const result = await apiGet<ListResponse<TaxPaymentResponse>>(`/tax-payments${apiListQuery(params, FILTERS)}`);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const status = params.filters.stato;
  const year = params.filters.anno;
  const thisYear = zonedParts(new Date()).year;
  const shownYears = [thisYear + 1, thisYear, thisYear - 1, thisYear - 2].map(String);
  if (year && !shownYears.includes(year)) shownYears.push(year);
  const filtered = Boolean(params.q || status || year);
  const keep: Record<string, string> = {};
  if (status) keep.stato = status;
  if (year) keep.anno = year;

  return (
    <WorkPage
      section="f24"
      header={
        <PageHeader
          eyebrow="Amministrazione"
          title="F24"
          meta={<span>Importi comunicati dal commercialista: il sistema non calcola imposte e non paga.</span>}
          actions={
            <ButtonLink href="/f24/nuovo" variant="primary">
              <PlusIcon size={18} /> Nuovo F24
            </ButtonLink>
          }
        />
      }
    >
      <Card>
        <div className="ui-toolbar">
          <SearchBar action={BASE} label="Cerca tra gli F24" placeholder="Titolo" value={params.q} keep={keep} />
          <FilterLinks
            label="Filtra per stato"
            items={[
              { label: 'Tutti', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !status },
              ...TAX_PAYMENT_STATUSES.map((value) => ({
                label: TAX_PAYMENT_STATUS_FILTER[value],
                href: listHref(BASE, params, { filters: { stato: value } }),
                active: status === value,
              })),
            ]}
          />
          <FilterLinks
            label="Filtra per anno di riferimento"
            items={[
              { label: 'Tutti gli anni', href: listHref(BASE, params, { filters: { anno: undefined } }), active: !year },
              ...shownYears.map((value) => ({ label: value, href: listHref(BASE, params, { filters: { anno: value } }), active: year === value })),
            ]}
          />
        </div>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          filtered ? (
            <EmptyState icon={<TaxIcon size={26} />} title="Nessun F24 trovato">
              Nessun F24 corrisponde alla ricerca o ai filtri scelti.
            </EmptyState>
          ) : (
            <>
              <EmptyState icon={<TaxIcon size={26} />} title="Nessun F24">
                Inserisci l&apos;F24 che ti manda il commercialista: la sua scadenza entra nello scadenzario.
              </EmptyState>
              <div className="ui-empty-actions">
                <ButtonLink href="/f24/nuovo" variant="primary">
                  Inserisci il primo F24
                </ButtonLink>
              </div>
            </>
          )
        ) : (
          <ListBody data={result.data} params={params} />
        )}
      </Card>
    </WorkPage>
  );
}

const columns: ReadonlyArray<Column<TaxPaymentResponse>> = [
  {
    header: 'F24',
    primary: true,
    cell: (t) => (
      <Link href={`/f24/${t.id}`} className="ui-row-link">
        {t.title}
      </Link>
    ),
  },
  { header: 'Riferimento', cell: (t) => referenceLabel(t.referenceYear, t.referencePeriod) },
  { header: 'Scadenza', cell: (t) => formatDate(t.dueOn) },
  { header: 'Importo', numeric: true, cell: (t) => formatAmount(t.amount, t.currency) },
  { header: 'Pagato il', cell: (t) => formatDate(t.paidOn) },
  { header: 'Stato', cell: (t) => <Pill tone={TAX_PAYMENT_STATUS[t.status].tone}>{TAX_PAYMENT_STATUS[t.status].label}</Pill> },
];

function ListBody({ data, params }: { data: ListResponse<TaxPaymentResponse>; params: ListParams }) {
  const summary = pageSummary(data.total, params.page, data.items.length);
  return (
    <>
      <DataTable caption="F24" rows={data.items} columns={columns} rowKey={(t) => t.id} />
      <Pagination
        {...summary}
        prevHref={summary.page > 1 ? listHref(BASE, params, { page: summary.page - 1 }) : null}
        nextHref={summary.page < summary.pages ? listHref(BASE, params, { page: summary.page + 1 }) : null}
      />
    </>
  );
}
