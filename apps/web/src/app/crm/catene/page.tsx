import { COMMERCIAL_CHAIN_STATUSES, type CommercialChainListItem, type ListResponse, type OpportunityResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { FunnelIcon } from '../../../components/icons';
import { LiveTopics } from '../../../components/live-updates';
import { Card, type Column, DataTable, EmptyState, FilterLinks, Notice, PageHeader, Pagination, Pill } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { CHAIN_STATUS, CHAINS_HREF, chainShortStatus, opportunityChainHref, readyLink, stopReason } from '../../../lib/commercial-chain-labels';
import { formatDateTime } from '../../../lib/format';
import { apiListQuery, type FilterSpec, listHref, listPagination, type ListParams, readListParams, type SearchParams } from '../../../lib/list-params';
import { eurText } from '../../../lib/model-budget-labels';
import { isUuid } from '../../../lib/outbound-email-labels';
import { readByIds } from '../../../lib/read-by-ids';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { CrmTabs } from '../crm-tabs';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'CRM · Catene commerciali · Iconweave OS' };

const BASE = CHAINS_HREF;
const STATUS_FILTER: FilterSpec = { param: 'stato', apiParam: 'status', values: COMMERCIAL_CHAIN_STATUSES };

/** Filtri: lo stato e, se l'indirizzo ne porta una ben formata, la trattativa. */
function chainFilters(search: SearchParams): FilterSpec[] {
  const raw = search.trattativa;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value !== undefined && isUuid(value) ? [STATUS_FILTER, { param: 'trattativa', apiParam: 'opportunityId', values: [value] }] : [STATUS_FILTER];
}

export default async function ChainsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  const filters = chainFilters(search);
  const params = readListParams(search, filters);
  // L'API non ha ricerca testuale.
  params.q = '';
  const result = await apiGet<ListResponse<CommercialChainListItem>>(`/commercial-chains${apiListQuery(params, filters)}`);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const { stato, trattativa } = params.filters;

  return (
    <WorkPage section="crm" header={<PageHeader eyebrow="CRM" title="Catene commerciali" meta={<CrmTabs active="catene" />} />}>
      <LiveTopics topics={['reports']} />
      <Card>
        <p className="card-note">
          Ogni catena prepara un’offerta per il consenso a partire da una trattativa: rapporti degli agenti e versione in bozza. Nulla parte verso il cliente; si
          avvia dalla scheda della trattativa.
        </p>
        <div className="ui-toolbar">
          <FilterLinks
            label="Filtra per stato"
            items={[
              { label: 'Tutte', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !stato },
              ...COMMERCIAL_CHAIN_STATUSES.map((value) => ({
                label: CHAIN_STATUS[value].label,
                href: listHref(BASE, params, { filters: { stato: value } }),
                active: stato === value,
              })),
            ]}
          />
        </div>
        {trattativa && (
          <p className="card-note">
            Solo le catene della <Link href={`/crm/trattative/${encodeURIComponent(trattativa)}`}>trattativa scelta</Link>.{' '}
            <Link href={listHref(BASE, params, { filters: { trattativa: undefined } })}>Mostra tutte</Link>
          </p>
        )}
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          <EmptyState icon={<FunnelIcon size={26} />} title="Nessuna catena">
            {stato || trattativa ? 'Nessuna catena corrisponde al filtro scelto.' : 'Nessuna catena avviata finora: si avvia dalla scheda di una trattativa aperta.'}
          </EmptyState>
        ) : (
          <ListBody data={result.data} params={params} />
        )}
      </Card>
    </WorkPage>
  );
}

async function ListBody({ data, params }: { data: ListResponse<CommercialChainListItem>; params: ListParams }) {
  const opportunities = await readByIds<OpportunityResponse>(apiGet, data.items.map((item) => item.opportunityId), '/opportunities', (id) => `/opportunities/${id}`);
  const columns: ReadonlyArray<Column<CommercialChainListItem>> = [
    {
      header: 'Trattativa',
      primary: true,
      cell: (item) => (
        <Link href={opportunityChainHref(item.opportunityId)} className="ui-row-link">
          {opportunities.get(item.opportunityId)?.title ?? 'Trattativa'}
        </Link>
      ),
    },
    {
      header: 'Stato',
      cell: (item) => (
        <span className="ui-cell-stack">
          <Pill tone={CHAIN_STATUS[item.status].tone}>{CHAIN_STATUS[item.status].label}</Pill>
          <span className="ui-cell-detail">{item.status === 'stopped' ? stopReason(item)?.title : chainShortStatus(item)}</span>
        </span>
      ),
    },
    { header: 'Avviata', cell: (item) => formatDateTime(item.startedAt) },
    { header: 'Impegnato', numeric: true, cell: (item) => `${eurText(item.committedEur)} su ${eurText(item.capEur)}` },
    {
      header: 'Versione',
      cell: (item) => {
        const ready = readyLink(item);
        if (ready) return <Link href={ready.href}>{ready.label}</Link>;
        return item.proposalVersion !== null ? `Versione ${item.proposalVersion}` : '—';
      },
    },
  ];
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <DataTable caption="Catene commerciali" rows={data.items} columns={columns} rowKey={(item) => item.id} />
      <Pagination {...summary} />
    </>
  );
}
