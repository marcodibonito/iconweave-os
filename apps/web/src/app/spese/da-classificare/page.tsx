import type { BankAccountResponse, ExpenseCategoriesResponse, ListResponse, UnclassifiedListResponse } from '@iconweave/contracts';
import { ExpenseSelection } from '../../../components/expense-batch';
import { UnclassifiedTabs } from '../../../components/expense-groups';
import { unclassifiedColumns } from '../../../components/expenses';
import { FilterForm } from '../../../components/governance';
import { ExpenseIcon } from '../../../components/icons';
import { ButtonLink, Card, DataTable, EmptyState, Notice, PageHeader, Pagination } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { accountLabel } from '../../../lib/bank-labels';
import { type BatchMovement, batchMovementLabel, categoriesNotice, categoryOptions, CATEGORY_CHOICE_NOTE, otherCurrenciesText } from '../../../lib/expense-labels';
import { unclassifiedFilters } from '../../../lib/expense-params';
import { countLabel } from '../../../lib/format';
import { apiListQuery, clearedHref, keepFields, listPagination, type ListParams, LOOKUP_LIMIT, readListParams, type SearchParams } from '../../../lib/list-params';
import { formatSignedAmount } from '../../../lib/commission-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { classifyBatch } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Uscite da classificare · Iconweave OS' };

const BASE = '/spese/da-classificare';

// Uscite di banca e PayPal senza fattura, non abbinate e fuori dai giroconti, che il proprietario non ha ancora
// classificato. Le sceglie con le caselle (nessuna spuntata all'apertura) e dice se sono spese, con la categoria, o no,
// con il motivo. Nessuna regola e nessun modello propone la categoria.
export default async function UnclassifiedPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const raw = await searchParams;
  const filters = unclassifiedFilters(raw);
  const params = readListParams(raw, filters);
  const [result, accounts, categories] = await Promise.all([
    apiGet<UnclassifiedListResponse>(`/expenses/unclassified${apiListQuery(params, filters)}`),
    apiGet<ListResponse<BankAccountResponse>>(`/bank-accounts?limit=${LOOKUP_LIMIT}`),
    apiGet<ExpenseCategoriesResponse>('/expenses/categories'),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const { conto, tipo } = params.filters;
  const filtered = Boolean(conto || tipo);
  const accountList = accounts.kind === 'ok' ? accounts.data.items : [];
  const notice = categories.kind === 'ok' ? categoriesNotice(categories.data) : 'Le categorie non si leggono in questo momento: riprova tra poco.';
  const options = categories.kind === 'ok' ? categoryOptions(categories.data) : [];

  return (
    <WorkPage
      section="spese"
      header={
        <PageHeader
          eyebrow="Spese"
          title="Uscite da classificare"
          back={{ href: '/spese', label: 'Spese' }}
          meta={<span>Uscite e commissioni PayPal senza fattura: dici tu quali sono spese e di quale categoria.</span>}
          actions={<ButtonLink href="/banca/riconciliazione">Riconciliazione</ButtonLink>}
        />
      }
    >
      <UnclassifiedTabs active="single" />
      {notice && <Notice tone="info">{notice}</Notice>}
      <Card>
        {result.kind === 'ok' && (
          <p className="card-note">
            <strong>
              {countLabel(result.data.totals.count, 'uscita in euro da classificare', 'uscite in euro da classificare')}, per {formatSignedAmount(result.data.totals.amount)}
            </strong>
            {filtered && ' · con i filtri scelti'}
            {otherCurrenciesText(result.data.totals.otherCurrencies) && <> · {otherCurrenciesText(result.data.totals.otherCurrencies)}</>}
          </p>
        )}
        <p className="card-note">
          {CATEGORY_CHOICE_NOTE} Le uscite abbinate a una fattura, quelle nei giroconti e i pagamenti delle spese a mano non sono qui: sono già
          contate o non sono spese.
        </p>
        <FilterForm
          action={BASE}
          label="Filtri delle uscite da classificare"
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
              name: 'tipo',
              label: 'Tipo',
              value: tipo ?? '',
              allLabel: 'Uscite e commissioni PayPal',
              options: [
                { value: 'transaction', label: 'Solo le uscite' },
                { value: 'fee', label: 'Solo le commissioni PayPal' },
              ],
            },
          ]}
        />
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : (
          <ListBody data={result.data} params={params} filtered={filtered} options={options} />
        )}
      </Card>
    </WorkPage>
  );
}

function ListBody({ data, params, filtered, options }: { data: UnclassifiedListResponse; params: ListParams; filtered: boolean; options: ReadonlyArray<{ value: string; label: string }> }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  const items: BatchMovement[] = data.items.map((row) => ({ id: row.transactionId, amount: row.amount, currency: row.currency, label: batchMovementLabel(row) }));
  const labels = Object.fromEntries(items.map((item) => [item.id, item.label]));
  return (
    <ExpenseSelection
      items={items}
      categories={options}
      expenseAction={classifyBatch.bind(null, 'expense', labels)}
      notExpenseAction={classifyBatch.bind(null, 'not_expense', labels)}
    >
      {data.items.length === 0 ? (
        <EmptyState icon={<ExpenseIcon size={26} />} title={filtered ? 'Nessuna uscita trovata' : 'Nessuna uscita da classificare'}>
          {filtered ? 'Nessuna uscita da classificare con i filtri scelti.' : 'Tutte le uscite senza fattura hanno un esito. Quelle nuove arrivano con i prossimi estratti conto.'}
        </EmptyState>
      ) : (
        <DataTable caption="Uscite da classificare" rows={data.items} columns={unclassifiedColumns(true)} rowKey={(row) => row.transactionId} />
      )}
      <Pagination {...summary} />
    </ExpenseSelection>
  );
}
