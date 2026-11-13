import { LEAD_SOURCES, LEAD_STATUSES, type LeadResponse, type ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { FunnelIcon, PlusIcon } from '../../components/icons';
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
import { LEAD_SOURCE, LEAD_STATUS, leadTitle } from '../../lib/crm-labels';
import { formatDateTime } from '../../lib/format';
import { apiListQuery, type FilterSpec, listHref, type ListParams, pageSummary, readListParams, type SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';
import { CrmTabs } from './crm-tabs';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'CRM · Lead · Iconweave OS' };

const BASE = '/crm';
const FILTERS: readonly FilterSpec[] = [
  { param: 'stato', apiParam: 'status', values: LEAD_STATUSES },
  { param: 'origine', apiParam: 'source', values: LEAD_SOURCES },
];

const columns: ReadonlyArray<Column<LeadResponse>> = [
  {
    header: 'Lead',
    primary: true,
    cell: (lead) => (
      <span className="ui-cell-stack">
        <Link href={`/crm/lead/${lead.id}`} className="ui-row-link">
          {leadTitle(lead)}
        </Link>
        {lead.companyName && lead.contactName && <span className="ui-item-detail">{lead.contactName}</span>}
      </span>
    ),
  },
  { header: 'Stato', cell: (lead) => <Pill tone={LEAD_STATUS[lead.status].tone}>{LEAD_STATUS[lead.status].label}</Pill> },
  { header: 'Origine', cell: (lead) => LEAD_SOURCE[lead.source] },
  { header: 'Contatto', cell: (lead) => lead.email ?? lead.phone ?? '—' },
  { header: 'Ricevuto', cell: (lead) => formatDateTime(lead.receivedAt) },
];

export default async function LeadsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, FILTERS);
  const result = await apiGet<ListResponse<LeadResponse>>(`/leads${apiListQuery(params, FILTERS)}`);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const { stato, origine } = params.filters;
  const filtered = Boolean(params.q || stato || origine);

  return (
    <WorkPage
      section="crm"
      header={
        <PageHeader
          eyebrow="CRM"
          title="Lead"
          meta={<CrmTabs active="lead" />}
          actions={
            <ButtonLink href="/crm/lead/nuovo" variant="primary">
              <PlusIcon size={18} /> Nuovo lead
            </ButtonLink>
          }
        />
      }
    >
      <Card>
        <div className="ui-toolbar">
          <SearchBar action={BASE} label="Cerca tra i lead" placeholder="Nome, azienda o email" value={params.q} keep={params.filters} />
          <FilterLinks
            label="Filtra per stato"
            items={[
              { label: 'Tutti', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !stato },
              ...LEAD_STATUSES.map((value) => ({
                label: LEAD_STATUS[value].label,
                href: listHref(BASE, params, { filters: { stato: value } }),
                active: stato === value,
              })),
            ]}
          />
        </div>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          filtered ? (
            <EmptyState icon={<FunnelIcon size={26} />} title="Nessun lead trovato">
              Nessun lead corrisponde alla ricerca o al filtro scelto.
            </EmptyState>
          ) : (
            <>
              <EmptyState icon={<FunnelIcon size={26} />} title="Nessun lead">
                Inserisci il primo contatto commerciale: lo qualifichi, poi lo converti in cliente con una trattativa.
              </EmptyState>
              <div className="ui-empty-actions">
                <ButtonLink href="/crm/lead/nuovo" variant="primary">
                  Inserisci il primo lead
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

function ListBody({ data, params }: { data: ListResponse<LeadResponse>; params: ListParams }) {
  const summary = pageSummary(data.total, params.page, data.items.length);
  return (
    <>
      <DataTable caption="Lead" rows={data.items} columns={columns} rowKey={(lead) => lead.id} />
      <Pagination
        {...summary}
        prevHref={summary.page > 1 ? listHref(BASE, params, { page: summary.page - 1 }) : null}
        nextHref={summary.page < summary.pages ? listHref(BASE, params, { page: summary.page + 1 }) : null}
      />
    </>
  );
}
