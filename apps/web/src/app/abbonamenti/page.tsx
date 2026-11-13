import {
  type ListResponse,
  SUBSCRIPTION_STATUSES,
  type SubscriptionDirection,
  type SubscriptionResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { PlusIcon, RepeatIcon } from '../../components/icons';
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
import { SUBSCRIPTION_DIRECTION, SUBSCRIPTION_PERIOD, SUBSCRIPTION_STATUS, SUBSCRIPTION_STATUS_FILTER } from '../../lib/accounting-labels';
import { formatAmount, formatDate } from '../../lib/format';
import { apiListQuery, type FilterSpec, listHref, type ListParams, pageSummary, readListParams, type SearchParams } from '../../lib/list-params';
import { clientNames, supplierNames } from '../../lib/lookups';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Abbonamenti · Iconweave OS' };

const BASE = '/abbonamenti';
/** Vista: venduti (predefinita, fuori dall'indirizzo) o acquistati. */
const FILTERS: readonly FilterSpec[] = [
  { param: 'verso', apiParam: 'direction', values: ['purchased'] },
  { param: 'stato', apiParam: 'status', values: SUBSCRIPTION_STATUSES },
];

export default async function SubscriptionsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, FILTERS);
  const direction: SubscriptionDirection = params.filters.verso === 'purchased' ? 'purchased' : 'sold';
  const query = apiListQuery(params, FILTERS);
  const result = await apiGet<ListResponse<SubscriptionResponse>>(
    `/subscriptions${query}${direction === 'sold' ? '&direction=sold' : ''}`,
  );
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const status = params.filters.stato;
  const filtered = Boolean(params.q || status);
  const newHref = `/abbonamenti/nuovo?verso=${direction}`;
  const keep: Record<string, string> = {};
  if (params.filters.verso) keep.verso = params.filters.verso;
  if (status) keep.stato = status;

  return (
    <WorkPage
      section="abbonamenti"
      header={
        <PageHeader
          eyebrow="Amministrazione"
          title="Abbonamenti"
          meta={
            <nav className="ui-tabs" aria-label="Viste degli abbonamenti">
              <Link href={listHref(BASE, params, { filters: { verso: undefined } })} className="ui-tab" aria-current={direction === 'sold' ? 'page' : undefined}>
                Venduti ai clienti
              </Link>
              <Link href={listHref(BASE, params, { filters: { verso: 'purchased' } })} className="ui-tab" aria-current={direction === 'purchased' ? 'page' : undefined}>
                Acquistati dai fornitori
              </Link>
            </nav>
          }
          actions={
            <ButtonLink href={newHref} variant="primary">
              <PlusIcon size={18} /> {direction === 'sold' ? 'Nuovo abbonamento venduto' : 'Nuovo abbonamento acquistato'}
            </ButtonLink>
          }
        />
      }
    >
      <Card>
        <div className="ui-toolbar">
          <SearchBar action={BASE} label="Cerca tra gli abbonamenti" placeholder="Nome del servizio" value={params.q} keep={keep} />
          <FilterLinks
            label="Filtra per stato"
            items={[
              { label: 'Tutti', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !status },
              ...SUBSCRIPTION_STATUSES.map((value) => ({
                label: SUBSCRIPTION_STATUS_FILTER[value],
                href: listHref(BASE, params, { filters: { stato: value } }),
                active: status === value,
              })),
            ]}
          />
        </div>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          filtered ? (
            <EmptyState icon={<RepeatIcon size={26} />} title="Nessun abbonamento trovato">
              Nessun abbonamento corrisponde alla ricerca o al filtro scelto.
            </EmptyState>
          ) : (
            <>
              <EmptyState icon={<RepeatIcon size={26} />} title={direction === 'sold' ? 'Nessun abbonamento venduto' : 'Nessun abbonamento acquistato'}>
                {direction === 'sold'
                  ? 'Un abbonamento venduto nasce da un contratto del cliente; il suo rinnovo entra nello scadenzario.'
                  : 'Registra i servizi che paghi periodicamente ai fornitori (hosting, licenze, domini): il rinnovo entra nello scadenzario.'}
              </EmptyState>
              <div className="ui-empty-actions">
                <ButtonLink href={newHref} variant="primary">
                  Registra il primo abbonamento
                </ButtonLink>
              </div>
            </>
          )
        ) : (
          <ListBody data={result.data} params={params} direction={direction} />
        )}
      </Card>
    </WorkPage>
  );
}

async function ListBody({ data, params, direction }: { data: ListResponse<SubscriptionResponse>; params: ListParams; direction: SubscriptionDirection }) {
  const sold = direction === 'sold';
  const names = sold
    ? await clientNames(data.items.flatMap((s) => (s.clientId ? [s.clientId] : [])))
    : await supplierNames(data.items.flatMap((s) => (s.supplierId ? [s.supplierId] : [])));
  const party = (s: SubscriptionResponse) => {
    const id = sold ? s.clientId : s.supplierId;
    if (!id) return '—';
    return <Link href={`${sold ? '/clienti' : '/fornitori'}/${id}`}>{names.get(id) ?? (sold ? 'Cliente' : 'Fornitore')}</Link>;
  };
  const columns: ReadonlyArray<Column<SubscriptionResponse>> = [
    {
      header: 'Servizio',
      primary: true,
      cell: (s) => (
        <Link href={`/abbonamenti/${s.id}`} className="ui-row-link">
          {s.serviceName}
        </Link>
      ),
    },
    { header: sold ? 'Cliente' : 'Fornitore', cell: party },
    { header: 'Periodicità', cell: (s) => SUBSCRIPTION_PERIOD[s.period] },
    { header: 'Canone', numeric: true, cell: (s) => formatAmount(s.amount, s.currency) },
    { header: 'Prossimo rinnovo', cell: (s) => (s.status === 'cancelled' ? '—' : formatDate(s.nextRenewalOn)) },
    { header: 'Stato', cell: (s) => <Pill tone={SUBSCRIPTION_STATUS[s.status].tone}>{SUBSCRIPTION_STATUS[s.status].label}</Pill> },
  ];
  const summary = pageSummary(data.total, params.page, data.items.length);
  return (
    <>
      <DataTable caption={`Abbonamenti ${SUBSCRIPTION_DIRECTION[direction].plural.toLowerCase()}`} rows={data.items} columns={columns} rowKey={(s) => s.id} />
      <Pagination
        {...summary}
        prevHref={summary.page > 1 ? listHref(BASE, params, { page: summary.page - 1 }) : null}
        nextHref={summary.page < summary.pages ? listHref(BASE, params, { page: summary.page + 1 }) : null}
      />
    </>
  );
}
