import type { CommissionPaymentResponse, ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { CommissionTabs } from '../../../components/commissions';
import { FilterForm, type FilterField } from '../../../components/governance';
import { CommissionIcon } from '../../../components/icons';
import { ButtonLink, Card, type Column, DataTable, EmptyState, Notice, PageHeader, Pagination } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { type ApiRead, apiGet } from '../../../lib/api-data';
import { agentOptions, salesAgents } from '../../../lib/commission-lookups';
import { commissionApiQuery, hasCommissionFilters, PAYMENT_LIST, readCommissionParams } from '../../../lib/commission-params';
import { countLabel, formatAmount, formatDate } from '../../../lib/format';
import { listHref, type ListParams, pageSummary, type SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Pagamenti delle provvigioni · Iconweave OS' };

const BASE = '/provvigioni/pagamenti';

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readCommissionParams(await searchParams, PAYMENT_LIST);
  const [result, agents] = await Promise.all([
    apiGet<ListResponse<CommissionPaymentResponse>>(`/commission-payments${commissionApiQuery(params, PAYMENT_LIST)}`),
    salesAgents(),
  ]);
  const down = (read: ApiRead<unknown>) => read.kind === 'unreachable' || read.kind === 'not-found';
  if (down(result) || down(agents)) return <ServiceUnavailable retryHref={BASE} />;
  const filtered = hasCommissionFilters(params);
  const fields: FilterField[] = [
    {
      name: 'agente',
      label: 'Agente',
      allLabel: 'Tutti gli agenti',
      value: params.filters.agente ?? '',
      options: agentOptions(agents.kind === 'ok' ? agents.data.items : []),
    },
    { name: 'dal', label: 'Pagati dal', allLabel: '', value: params.filters.dal ?? '', options: [], type: 'date' },
    { name: 'al', label: 'al', allLabel: '', value: params.filters.al ?? '', options: [], type: 'date' },
  ];
  const newHref = params.filters.agente ? `${BASE}/nuovo?agente=${encodeURIComponent(params.filters.agente)}` : `${BASE}/nuovo`;

  return (
    <WorkPage
      section="provvigioni"
      header={
        <PageHeader
          eyebrow="Provvigioni"
          title="Pagamenti"
          meta={<CommissionTabs active="pagamenti" />}
          actions={
            <ButtonLink href={newHref} variant="primary">
              Registra un pagamento
            </ButtonLink>
          }
        />
      }
    >
      <Card>
        <p className="card-note">
          Pagamenti già eseguiti da te, fuori dal sistema, e registrati qui con la prova. Il sistema non paga nessuno; un pagamento
          registrato non si annulla.
        </p>
        <FilterForm action={BASE} fields={fields} resetHref={BASE} active={filtered} label="Filtri dei pagamenti" />
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.kind !== 'ok' ? null : result.data.items.length === 0 ? (
          <EmptyState icon={<CommissionIcon size={26} />} title={filtered ? 'Nessun pagamento trovato' : 'Nessun pagamento registrato'}>
            {filtered
              ? 'Nessun pagamento corrisponde ai filtri scelti.'
              : 'Quando paghi un agente, registra qui il pagamento con la prova e le righe liquidabili che copre.'}
          </EmptyState>
        ) : (
          <PaymentsTable data={result.data} params={params} />
        )}
      </Card>
    </WorkPage>
  );
}

function PaymentsTable({ data, params }: { data: ListResponse<CommissionPaymentResponse>; params: ListParams }) {
  const columns: ReadonlyArray<Column<CommissionPaymentResponse>> = [
    {
      header: 'Pagamento',
      primary: true,
      cell: (payment) => (
        <Link href={`${BASE}/${encodeURIComponent(payment.id)}`} className="ui-row-link">
          {formatDate(payment.paidOn)}
        </Link>
      ),
    },
    { header: 'Agente', cell: (payment) => <Link href={`/fornitori/${encodeURIComponent(payment.supplierId)}`}>{payment.supplierName}</Link> },
    { header: 'Prova', cell: (payment) => <span className="ui-break">{payment.proofRef}</span> },
    { header: 'Righe', cell: (payment) => countLabel(payment.items.length, 'riga', 'righe') },
    { header: 'Importo', numeric: true, cell: (payment) => formatAmount(payment.amount, payment.currency) },
  ];
  const summary = pageSummary(data.total, params.page, data.items.length);
  return (
    <>
      <DataTable caption="Pagamenti registrati" rows={data.items} columns={columns} rowKey={(payment) => payment.id} />
      <Pagination
        {...summary}
        prevHref={summary.page > 1 ? listHref(BASE, params, { page: summary.page - 1 }) : null}
        nextHref={summary.page < summary.pages ? listHref(BASE, params, { page: summary.page + 1 }) : null}
      />
    </>
  );
}
