import type { BankAccountResponse, ListResponse } from '@iconweave/contracts';
import { accountColumns } from '../../components/bank';
import { BankIcon, PlusIcon } from '../../components/icons';
import { ButtonLink, Card, DataTable, EmptyState, FilterLinks, Notice, PageHeader, Pagination, SearchBar } from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { apiGet } from '../../lib/api-data';
import { ACCOUNT_FILTERS } from '../../lib/bank-params';
import { apiListQuery, keepFields, listHref, listPagination, type ListParams, readListParams, type SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Banca · Iconweave OS' };

const BASE = '/banca';

export default async function BankPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, ACCOUNT_FILTERS);
  const result = await apiGet<ListResponse<BankAccountResponse>>(`/bank-accounts${apiListQuery(params, ACCOUNT_FILTERS)}`);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const { stato } = params.filters;
  const filtered = Boolean(params.q || stato);

  return (
    <WorkPage
      section="banca"
      header={
        <PageHeader
          eyebrow="Amministrazione"
          title="Banca"
          meta={<span>Conti dell&apos;azienda ed estratti conto caricati da te (CAMT.053). Nessun collegamento con la banca.</span>}
          actions={
            <>
              <ButtonLink href="/banca/movimenti">Movimenti</ButtonLink>
              <ButtonLink href="/banca/caricamenti">Caricamenti</ButtonLink>
              <ButtonLink href="/banca/conti/nuovo">
                <PlusIcon size={18} /> Nuovo conto
              </ButtonLink>
              <ButtonLink href="/banca/carica" variant="primary">
                Carica un estratto
              </ButtonLink>
            </>
          }
        />
      }
    >
      <Card title="Conti">
        <div className="ui-toolbar">
          <SearchBar action={BASE} label="Cerca tra i conti" placeholder="Nome o IBAN" value={params.q} keep={keepFields(params, params.filters)} />
          <FilterLinks
            label="Filtra per stato"
            items={[
              { label: 'Tutti', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !stato },
              { label: 'Attivi', href: listHref(BASE, params, { filters: { stato: 'true' } }), active: stato === 'true' },
              { label: 'Disattivati', href: listHref(BASE, params, { filters: { stato: 'false' } }), active: stato === 'false' },
            ]}
          />
        </div>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          filtered ? (
            <EmptyState icon={<BankIcon size={26} />} title="Nessun conto trovato">
              Nessun conto corrisponde alla ricerca o al filtro scelto.
            </EmptyState>
          ) : (
            <>
              <EmptyState icon={<BankIcon size={26} />} title="Nessun conto">
                Registra il primo conto con il suo IBAN: poi potrai caricarne gli estratti.
              </EmptyState>
              <div className="ui-empty-actions">
                <ButtonLink href="/banca/conti/nuovo" variant="primary">
                  Registra il primo conto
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

function ListBody({ data, params }: { data: ListResponse<BankAccountResponse>; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <DataTable caption="Conti" rows={data.items} columns={accountColumns} rowKey={(account) => account.id} />
      <Pagination {...summary} />
    </>
  );
}
