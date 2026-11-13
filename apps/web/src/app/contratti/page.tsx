import { CONTRACT_STATUSES, type ContractResponse, type ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { ContractIcon, PlusIcon } from '../../components/icons';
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
import { CONTRACT_KIND, CONTRACT_STATUS, CONTRACT_STATUS_FILTER } from '../../lib/accounting-labels';
import { formatDate, formatOptionalAmount } from '../../lib/format';
import { apiListQuery, type FilterSpec, listHref, type ListParams, pageSummary, readListParams, type SearchParams } from '../../lib/list-params';
import { clientNames } from '../../lib/lookups';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Contratti · Iconweave OS' };

const BASE = '/contratti';
const FILTERS: readonly FilterSpec[] = [{ param: 'stato', apiParam: 'status', values: CONTRACT_STATUSES }];

export default async function ContractsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, FILTERS);
  const result = await apiGet<ListResponse<ContractResponse>>(`/contracts${apiListQuery(params, FILTERS)}`);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const status = params.filters.stato;
  const filtered = Boolean(params.q || status);

  return (
    <WorkPage
      section="contratti"
      header={
        <PageHeader
          eyebrow="Amministrazione"
          title="Contratti"
          actions={
            <ButtonLink href="/contratti/nuovo" variant="primary">
              <PlusIcon size={18} /> Nuovo contratto
            </ButtonLink>
          }
        />
      }
    >
      <Card>
        <div className="ui-toolbar">
          <SearchBar action={BASE} label="Cerca tra i contratti" placeholder="Codice o titolo" value={params.q} keep={status ? { stato: status } : {}} />
          <FilterLinks
            label="Filtra per stato"
            items={[
              { label: 'Tutti', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !status },
              ...CONTRACT_STATUSES.map((value) => ({
                label: CONTRACT_STATUS_FILTER[value],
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
            <EmptyState icon={<ContractIcon size={26} />} title="Nessun contratto trovato">
              Nessun contratto corrisponde alla ricerca o al filtro scelto.
            </EmptyState>
          ) : (
            <>
              <EmptyState icon={<ContractIcon size={26} />} title="Nessun contratto">
                Registra il primo contratto con un cliente: con la data di fine, la sua scadenza entra nello scadenzario.
              </EmptyState>
              <div className="ui-empty-actions">
                <ButtonLink href="/contratti/nuovo" variant="primary">
                  Registra il primo contratto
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

async function ListBody({ data, params }: { data: ListResponse<ContractResponse>; params: ListParams }) {
  const names = await clientNames(data.items.map((contract) => contract.clientId));
  const columns: ReadonlyArray<Column<ContractResponse>> = [
    {
      header: 'Contratto',
      primary: true,
      cell: (contract) => (
        <span className="ui-cell-stack">
          <Link href={`/contratti/${contract.id}`} className="ui-row-link">
            {contract.title}
          </Link>
          <span className="ui-item-detail">{contract.code}</span>
        </span>
      ),
    },
    {
      header: 'Cliente',
      cell: (contract) => <Link href={`/clienti/${contract.clientId}`}>{names.get(contract.clientId) ?? 'Cliente'}</Link>,
    },
    { header: 'Tipo', cell: (contract) => CONTRACT_KIND[contract.kind] },
    { header: 'Fine', cell: (contract) => formatDate(contract.endsOn) },
    { header: 'Importo', numeric: true, cell: (contract) => formatOptionalAmount(contract.totalAmount, contract.currency) },
    { header: 'Stato', cell: (contract) => <Pill tone={CONTRACT_STATUS[contract.status].tone}>{CONTRACT_STATUS[contract.status].label}</Pill> },
  ];
  const summary = pageSummary(data.total, params.page, data.items.length);
  return (
    <>
      <DataTable caption="Contratti" rows={data.items} columns={columns} rowKey={(contract) => contract.id} />
      <Pagination
        {...summary}
        prevHref={summary.page > 1 ? listHref(BASE, params, { page: summary.page - 1 }) : null}
        nextHref={summary.page < summary.pages ? listHref(BASE, params, { page: summary.page + 1 }) : null}
      />
    </>
  );
}
