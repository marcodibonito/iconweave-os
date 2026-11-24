import type { BankAccountResponse, BankStatementImportResponse, ListResponse } from '@iconweave/contracts';
import { importColumns } from '../../../components/bank';
import { FilterForm } from '../../../components/governance';
import { BankIcon } from '../../../components/icons';
import { ButtonLink, Card, DataTable, EmptyState, Notice, PageHeader, Pagination } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { accountLabel } from '../../../lib/bank-labels';
import { importFilters } from '../../../lib/bank-params';
import {
  apiListQuery,
  clearedHref,
  keepFields,
  listPagination,
  type ListParams,
  LOOKUP_LIMIT,
  readListParams,
  type SearchParams,
} from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Caricamenti degli estratti · Iconweave OS' };

const BASE = '/banca/caricamenti';

export default async function BankImportsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const raw = await searchParams;
  const filters = importFilters(raw);
  const params = readListParams(raw, filters);
  const [result, accounts] = await Promise.all([
    apiGet<ListResponse<BankStatementImportResponse>>(`/bank-statements${apiListQuery(params, filters)}`),
    apiGet<ListResponse<BankAccountResponse>>(`/bank-accounts?limit=${LOOKUP_LIMIT}`),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const accountList = accounts.kind === 'ok' ? accounts.data.items : [];
  const { conto } = params.filters;

  return (
    <WorkPage
      section="banca"
      header={
        <PageHeader
          eyebrow="Banca"
          title="Caricamenti"
          back={{ href: '/banca', label: 'Banca' }}
          meta={<span>Storia degli estratti caricati, dal più recente: uno per estratto contenuto nel file.</span>}
          actions={
            <ButtonLink href="/banca/carica" variant="primary">
              Carica un estratto
            </ButtonLink>
          }
        />
      }
    >
      <Card>
        <FilterForm
          action={BASE}
          label="Filtri dei caricamenti"
          active={Boolean(conto)}
          resetHref={clearedHref(BASE, params)}
          keep={keepFields(params)}
          fields={[
            {
              name: 'conto',
              label: 'Conto',
              value: conto ?? '',
              allLabel: 'Tutti i conti',
              options: accountList.map((account) => ({ value: account.id, label: accountLabel(account) })),
            },
          ]}
        />
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          <EmptyState icon={<BankIcon size={26} />} title={conto ? 'Nessun caricamento per questo conto' : 'Nessun caricamento'}>
            {conto ? 'Questo conto non ha ancora estratti caricati.' : 'Carica il primo estratto conto in formato CAMT.053.'}
          </EmptyState>
        ) : (
          <ListBody data={result.data} params={params} />
        )}
      </Card>
    </WorkPage>
  );
}

function ListBody({ data, params }: { data: ListResponse<BankStatementImportResponse>; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <DataTable caption="Caricamenti" rows={data.items} columns={importColumns} rowKey={(row) => row.id} />
      <Pagination {...summary} />
    </>
  );
}
