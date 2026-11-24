import type { BankAccountResponse, ListResponse, PaymentMatchResponse } from '@iconweave/contracts';
import { FilterForm } from '../../../../components/governance';
import { BankIcon } from '../../../../components/icons';
import { matchColumns } from '../../../../components/payment-matches';
import { Card, DataTable, EmptyState, Notice, PageHeader, Pagination } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { accountLabel } from '../../../../lib/bank-labels';
import { paymentMatchFilters } from '../../../../lib/bank-params';
import { apiListQuery, clearedHref, keepFields, LOOKUP_LIMIT, listPagination, type ListParams, readListParams, type SearchParams } from '../../../../lib/list-params';
import { MATCH_STATUS, matchOutcome } from '../../../../lib/payment-match-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Abbinamenti · Iconweave OS' };

const BASE = '/banca/riconciliazione/abbinamenti';

const first = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

// Abbinamenti confermati e annullati, dal più recente; «Annulla» con il motivo sui confermati.
export default async function PaymentMatchListPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const raw = await searchParams;
  const filters = paymentMatchFilters(raw);
  const params = readListParams(raw, filters);
  const { stato, verso, conto } = params.filters;
  const [result, accounts] = await Promise.all([
    apiGet<ListResponse<PaymentMatchResponse>>(`/payment-matches${apiListQuery(params, filters)}`),
    apiGet<ListResponse<BankAccountResponse>>(`/bank-accounts?limit=${LOOKUP_LIMIT}`),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const accountList = accounts.kind === 'ok' ? accounts.data.items : [];
  const filtered = Boolean(stato || verso || conto);
  const outcome = matchOutcome(first(raw.esito));

  return (
    <WorkPage
      section="banca"
      header={
        <PageHeader
          eyebrow="Banca"
          title="Abbinamenti"
          back={{ href: '/banca/riconciliazione', label: 'Riconciliazione' }}
          meta={<span>Movimenti collegati alle rate delle fatture, confermati da te; gli annullati restano nella storia con il motivo.</span>}
        />
      }
    >
      {outcome && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
      <Card>
        <FilterForm
          action={BASE}
          label="Filtri degli abbinamenti"
          active={filtered}
          resetHref={clearedHref(BASE, params)}
          keep={keepFields(params, {})}
          fields={[
            {
              name: 'stato',
              label: 'Stato',
              value: stato ?? '',
              allLabel: 'Tutti gli stati',
              options: (['confirmed', 'cancelled'] as const).map((value) => ({ value, label: MATCH_STATUS[value].label })),
            },
            {
              name: 'verso',
              label: 'Fatture',
              value: verso ?? '',
              allLabel: 'Emesse e ricevute',
              options: [
                { value: 'issued', label: 'Emesse (incassi)' },
                { value: 'received', label: 'Ricevute (pagamenti)' },
              ],
            },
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
          <EmptyState icon={<BankIcon size={26} />} title={filtered ? 'Nessun abbinamento trovato' : 'Nessun abbinamento'}>
            {filtered ? 'Nessun abbinamento corrisponde ai filtri scelti.' : 'Conferma una proposta nella pagina della riconciliazione, o abbina a mano dalla scheda di un movimento: comparirà qui.'}
          </EmptyState>
        ) : (
          <ListBody data={result.data} params={params} />
        )}
      </Card>
    </WorkPage>
  );
}

function ListBody({ data, params }: { data: ListResponse<PaymentMatchResponse>; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <DataTable caption="Abbinamenti" rows={data.items} columns={matchColumns(true)} rowKey={(row) => row.id} />
      <Pagination {...summary} />
    </>
  );
}
