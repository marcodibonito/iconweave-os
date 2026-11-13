import { type ListResponse, OPPORTUNITY_STAGES, type OpportunityResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { FunnelIcon, PlusIcon } from '../../../components/icons';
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
} from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { OPPORTUNITY_STAGE } from '../../../lib/crm-labels';
import { formatDate, formatOptionalAmount } from '../../../lib/format';
import { apiListQuery, type FilterSpec, listHref, type ListParams, pageSummary, readListParams, type SearchParams } from '../../../lib/list-params';
import { clientNames } from '../../../lib/lookups';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { CrmTabs } from '../crm-tabs';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'CRM · Trattative · Iconweave OS' };

const BASE = '/crm/trattative';
const FILTERS: readonly FilterSpec[] = [{ param: 'fase', apiParam: 'stage', values: OPPORTUNITY_STAGES }];

export default async function OpportunitiesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, FILTERS);
  const result = await apiGet<ListResponse<OpportunityResponse>>(`/opportunities${apiListQuery(params, FILTERS)}`);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const { fase } = params.filters;
  const filtered = Boolean(params.q || fase);

  return (
    <WorkPage
      section="crm"
      header={
        <PageHeader
          eyebrow="CRM"
          title="Trattative"
          meta={<CrmTabs active="trattative" />}
          actions={
            <ButtonLink href="/crm/trattative/nuova" variant="primary">
              <PlusIcon size={18} /> Nuova trattativa
            </ButtonLink>
          }
        />
      }
    >
      <Card>
        <div className="ui-toolbar">
          <SearchBar action={BASE} label="Cerca tra le trattative" placeholder="Titolo della trattativa" value={params.q} keep={params.filters} />
          <FilterLinks
            label="Filtra per fase"
            items={[
              { label: 'Tutte', href: listHref(BASE, params, { filters: { fase: undefined } }), active: !fase },
              ...OPPORTUNITY_STAGES.map((value) => ({
                label: OPPORTUNITY_STAGE[value].label,
                href: listHref(BASE, params, { filters: { fase: value } }),
                active: fase === value,
              })),
            ]}
          />
        </div>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          filtered ? (
            <EmptyState icon={<FunnelIcon size={26} />} title="Nessuna trattativa trovata">
              Nessuna trattativa corrisponde alla ricerca o al filtro scelto.
            </EmptyState>
          ) : (
            <>
              <EmptyState icon={<FunnelIcon size={26} />} title="Nessuna trattativa">
                Apri la prima trattativa per un cliente, oppure converti un lead qualificato.
              </EmptyState>
              <div className="ui-empty-actions">
                <ButtonLink href="/crm/trattative/nuova" variant="primary">
                  Apri la prima trattativa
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

async function ListBody({ data, params }: { data: ListResponse<OpportunityResponse>; params: ListParams }) {
  const names = await clientNames(data.items.map((o) => o.clientId));
  const columns: ReadonlyArray<Column<OpportunityResponse>> = [
    {
      header: 'Trattativa',
      primary: true,
      cell: (o) => (
        <Link href={`/crm/trattative/${o.id}`} className="ui-row-link">
          {o.title}
        </Link>
      ),
    },
    { header: 'Cliente', cell: (o) => <Link href={`/clienti/${o.clientId}`}>{names.get(o.clientId) ?? 'Cliente'}</Link> },
    { header: 'Fase', cell: (o) => <Pill tone={OPPORTUNITY_STAGE[o.stage].tone}>{OPPORTUNITY_STAGE[o.stage].label}</Pill> },
    { header: 'Valore stimato', numeric: true, cell: (o) => formatOptionalAmount(o.estimatedValue, o.currency) },
    { header: 'Chiusura prevista', cell: (o) => formatDate(o.expectedCloseDate) },
  ];
  const summary = pageSummary(data.total, params.page, data.items.length);
  return (
    <>
      <DataTable caption="Trattative" rows={data.items} columns={columns} rowKey={(o) => o.id} />
      <Pagination
        {...summary}
        prevHref={summary.page > 1 ? listHref(BASE, params, { page: summary.page - 1 }) : null}
        nextHref={summary.page < summary.pages ? listHref(BASE, params, { page: summary.page + 1 }) : null}
      />
    </>
  );
}
