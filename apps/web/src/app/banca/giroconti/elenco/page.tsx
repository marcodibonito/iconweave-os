import type { BankAccountResponse, InternalTransferResponse, ListResponse } from '@iconweave/contracts';
import { FilterForm } from '../../../../components/governance';
import { BankIcon } from '../../../../components/icons';
import { transferColumns } from '../../../../components/internal-transfers';
import { Card, DataTable, EmptyState, Notice, PageHeader, Pagination } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { accountLabel } from '../../../../lib/bank-labels';
import { transferFilters } from '../../../../lib/bank-params';
import { TRANSFER_OUTCOMES, TRANSFER_STATUS } from '../../../../lib/internal-transfer-labels';
import { apiListQuery, clearedHref, keepFields, LOOKUP_LIMIT, listPagination, type ListParams, readListParams, type SearchParams } from '../../../../lib/list-params';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Tutti i giroconti · Iconweave OS' };

const BASE = '/banca/giroconti/elenco';

const first = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

// Tutti i giroconti: confermati, annullati e coppie scartate, dal più recente; «Annulla» sui confermati.
export default async function InternalTransferListPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const raw = await searchParams;
  const filters = transferFilters(raw);
  const params = readListParams(raw, filters);
  const { conto, stato } = params.filters;
  const [result, accounts] = await Promise.all([
    apiGet<ListResponse<InternalTransferResponse>>(`/internal-transfers${apiListQuery(params, filters)}`),
    apiGet<ListResponse<BankAccountResponse>>(`/bank-accounts?limit=${LOOKUP_LIMIT}`),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const accountList = accounts.kind === 'ok' ? accounts.data.items : [];
  const filtered = Boolean(conto || stato);
  const esito = first(raw.esito);
  const outcome = esito !== undefined && Object.hasOwn(TRANSFER_OUTCOMES, esito) ? TRANSFER_OUTCOMES[esito] : undefined;

  return (
    <WorkPage
      section="banca"
      header={<PageHeader eyebrow="Banca" title="Tutti i giroconti" back={{ href: '/banca/giroconti', label: 'Giroconti' }} meta={<span>Confermati, annullati e proposte scartate, dal più recente.</span>} />}
    >
      {outcome && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
      <Card>
        <FilterForm
          action={BASE}
          label="Filtri dei giroconti"
          active={filtered}
          resetHref={clearedHref(BASE, params)}
          keep={keepFields(params, {})}
          fields={[
            {
              name: 'conto',
              label: 'Conto',
              value: conto ?? '',
              allLabel: 'Tutti i conti',
              options: accountList.map((account) => ({ value: account.id, label: accountLabel(account) })),
            },
            {
              name: 'stato',
              label: 'Stato',
              value: stato ?? '',
              allLabel: 'Tutti gli stati',
              options: (['confirmed', 'cancelled', 'discarded'] as const).map((value) => ({ value, label: TRANSFER_STATUS[value].label })),
            },
          ]}
        />
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          <EmptyState icon={<BankIcon size={26} />} title={filtered ? 'Nessun giroconto trovato' : 'Nessun giroconto'}>
            {filtered ? 'Nessun giroconto corrisponde ai filtri scelti.' : 'Conferma una proposta nella pagina dei giroconti: comparirà qui.'}
          </EmptyState>
        ) : (
          <ListBody data={result.data} params={params} />
        )}
      </Card>
    </WorkPage>
  );
}

function ListBody({ data, params }: { data: ListResponse<InternalTransferResponse>; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <DataTable caption="Giroconti" rows={data.items} columns={transferColumns(true)} rowKey={(row) => row.id} />
      <Pagination {...summary} />
    </>
  );
}
