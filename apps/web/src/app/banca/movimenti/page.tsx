import type { BankAccountResponse, BankTransactionListResponse, ListResponse } from '@iconweave/contracts';
import { TransactionTotalsFooter, transactionColumns } from '../../../components/bank';
import { FilterForm } from '../../../components/governance';
import { BankIcon } from '../../../components/icons';
import { ButtonLink, Card, DataTable, EmptyState, Notice, PageHeader, Pagination, SearchBar } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { accountLabel } from '../../../lib/bank-labels';
import { transactionFilters } from '../../../lib/bank-params';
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
export const metadata = { title: 'Movimenti bancari · Iconweave OS' };

const BASE = '/banca/movimenti';

export default async function BankTransactionsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const raw = await searchParams;
  const filters = transactionFilters(raw);
  const params = readListParams(raw, filters);
  const [result, accounts] = await Promise.all([
    apiGet<BankTransactionListResponse>(`/bank-transactions${apiListQuery(params, filters)}`),
    apiGet<ListResponse<BankAccountResponse>>(`/bank-accounts?limit=${LOOKUP_LIMIT}`),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const accountList = accounts.kind === 'ok' ? accounts.data.items : [];
  const { conto, caricamento, verso, giroconto, abbinamento, dal, al } = params.filters;
  const filtered = Boolean(params.q || conto || caricamento || verso || giroconto || abbinamento || dal || al);
  const keep = keepFields(params, params.filters);

  return (
    <WorkPage
      section="banca"
      header={
        <PageHeader
          eyebrow="Banca"
          title="Movimenti"
          back={{ href: '/banca', label: 'Banca' }}
          meta={<span>Movimenti contabilizzati degli estratti caricati, dal più recente. In uscita in rosso, con il meno.</span>}
          actions={
            <>
              <ButtonLink href="/banca/giroconti">Giroconti</ButtonLink>
              <ButtonLink href="/banca/riconciliazione">Riconciliazione</ButtonLink>
              <ButtonLink href="/banca/carica" variant="primary">
                Carica un estratto
              </ButtonLink>
            </>
          }
        />
      }
    >
      <Card>
        <div className="ui-toolbar">
          <SearchBar action={BASE} label="Cerca tra i movimenti" placeholder="Controparte, causale o dettagli" value={params.q} keep={keep} />
        </div>
        <FilterForm
          action={BASE}
          label="Filtri dei movimenti"
          active={filtered}
          resetHref={clearedHref(BASE, params)}
          keep={keepFields(params, { q: params.q, caricamento })}
          fields={[
            {
              name: 'conto',
              label: 'Conto',
              value: conto ?? '',
              allLabel: 'Tutti i conti',
              options: accountList.map((account) => ({ value: account.id, label: accountLabel(account) })),
            },
            {
              name: 'verso',
              label: 'Verso',
              value: verso ?? '',
              allLabel: 'Entrate e uscite',
              options: [
                { value: 'incoming', label: 'Entrate' },
                { value: 'outgoing', label: 'Uscite' },
              ],
            },
            {
              name: 'giroconto',
              label: 'Giroconti',
              value: giroconto ?? '',
              allLabel: 'Tutti i movimenti',
              options: [
                { value: 'none', label: 'Esclusi i giroconti confermati' },
                { value: 'confirmed', label: 'Solo i giroconti confermati' },
              ],
            },
            {
              name: 'abbinamento',
              label: 'Fatture',
              value: abbinamento ?? '',
              allLabel: 'Tutti i movimenti',
              options: [
                { value: 'unmatched', label: 'Senza fattura' },
                { value: 'partial', label: 'Abbinati in parte' },
                { value: 'matched', label: 'Abbinati per intero' },
              ],
            },
            { name: 'dal', label: 'Dal giorno', value: dal ?? '', allLabel: '', options: [], type: 'date' },
            { name: 'al', label: 'Al giorno', value: al ?? '', allLabel: '', options: [], type: 'date' },
          ]}
        />
        {caricamento && <Notice tone="info">Solo i movimenti entrati con un caricamento.</Notice>}
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          <EmptyState icon={<BankIcon size={26} />} title={filtered ? 'Nessun movimento trovato' : 'Nessun movimento'}>
            {filtered ? 'Nessun movimento corrisponde alla ricerca o ai filtri scelti.' : 'Carica un estratto conto: i suoi movimenti compariranno qui.'}
          </EmptyState>
        ) : (
          <ListBody data={result.data} params={params} withAccount={!conto} />
        )}
      </Card>
    </WorkPage>
  );
}

function ListBody({ data, params, withAccount }: { data: BankTransactionListResponse; params: ListParams; withAccount: boolean }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  const columns = transactionColumns(withAccount);
  return (
    <>
      <DataTable
        caption="Movimenti bancari"
        rows={data.items}
        columns={columns}
        rowKey={(row) => row.id}
        footer={<TransactionTotalsFooter totals={data.totals} leading={columns.length - 1} shown={data.items.length} />}
      />
      <Pagination {...summary} />
    </>
  );
}
