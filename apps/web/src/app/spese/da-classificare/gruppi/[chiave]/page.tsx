import { type BankAccountResponse, EXPENSE_GROUP_KEY_PATTERN, type ExpenseCategoriesResponse, type ExpenseGroupDetailResponse, type ListResponse } from '@iconweave/contracts';
import { notFound } from 'next/navigation';
import { GroupIntro, GroupMovements, ReadLimits, UnclassifiedTabs } from '../../../../../components/expense-groups';
import { FilterForm } from '../../../../../components/governance';
import { ButtonLink, Card, Notice, PageHeader, Pagination } from '../../../../../components/ui';
import { WorkPage } from '../../../../../components/work-page';
import { apiGet } from '../../../../../lib/api-data';
import { accountField, signalField } from '../../../../../lib/expense-group-filters';
import { EXPENSE_GROUPS_HREF, expenseGroupHref } from '../../../../../lib/expense-group-labels';
import { categoriesNotice, categoryOptions } from '../../../../../lib/expense-labels';
import { expenseGroupFilters } from '../../../../../lib/expense-params';
import { apiListQuery, clearedHref, keepFields, listPagination, LOOKUP_LIMIT, readListParams, type SearchParams } from '../../../../../lib/list-params';
import { requireOwner } from '../../../../../lib/session';
import { ServiceUnavailable } from '../../../../service-unavailable';
import { classifyGroup } from '../../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Gruppo di uscite · Iconweave OS' };

// Un gruppo di uscite con lo stesso testo: precedente, segnale di ogni uscita e i due moduli. Il tipo sta nella chiave,
// quindi qui si filtra solo per conto e segnale. Nulla è spuntato né compilato all'apertura.
export default async function ExpenseGroupPage({ params: route, searchParams }: { params: Promise<{ chiave: string }>; searchParams: Promise<SearchParams> }) {
  const { chiave } = await route;
  if (!EXPENSE_GROUP_KEY_PATTERN.test(chiave)) notFound();
  const BASE = expenseGroupHref(chiave);
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const raw = await searchParams;
  const filters = expenseGroupFilters(raw).filter((filter) => filter.param !== 'tipo');
  const params = readListParams(raw, filters);
  params.q = '';
  const [result, accounts, categories] = await Promise.all([
    apiGet<ExpenseGroupDetailResponse>(`/expenses/unclassified/groups/${chiave}${apiListQuery(params, filters)}`),
    apiGet<ListResponse<BankAccountResponse>>(`/bank-accounts?limit=${LOOKUP_LIMIT}`),
    apiGet<ExpenseCategoriesResponse>('/expenses/categories'),
  ]);
  if (result.kind === 'not-found') notFound();
  if (result.kind === 'unreachable') return <ServiceUnavailable retryHref={BASE} />;
  const { conto, segnale } = params.filters;
  const notice = categories.kind === 'ok' ? categoriesNotice(categories.data) : 'Le categorie non si leggono in questo momento: riprova tra poco.';
  const summary = result.kind === 'ok' ? listPagination(BASE, params, result.data.total, result.data.items.length) : null;

  return (
    <WorkPage
      section="spese"
      header={
        <PageHeader
          eyebrow="Uscite da classificare"
          title={result.kind === 'ok' ? result.data.group.label : 'Gruppo di uscite'}
          back={{ href: EXPENSE_GROUPS_HREF, label: 'Gruppi' }}
          meta={<span>Scegli le uscite e di’ se sono spese: ognuna nella sua transazione, si annulla dalla sua scheda.</span>}
          actions={<ButtonLink href="/banca/giroconti">Giroconti</ButtonLink>}
        />
      }
    >
      <UnclassifiedTabs active="groups" />
      {notice && <Notice tone="info">{notice}</Notice>}
      {result.kind === 'ok' && <ReadLimits info={result.data} />}
      <Card>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : (
          <>
            <GroupIntro data={result.data} />
            {result.data.group.count > 0 && (
              <FilterForm
                action={BASE}
                label="Filtri delle uscite del gruppo"
                active={Boolean(conto || segnale)}
                resetHref={clearedHref(BASE, params)}
                keep={keepFields(params, {})}
                fields={[accountField(accounts.kind === 'ok' ? accounts.data.items : [], conto), signalField(segnale)]}
              />
            )}
            <GroupMovements
              key={chiave}
              data={result.data}
              categories={categories.kind === 'ok' ? categoryOptions(categories.data) : []}
              expenseAction={(labels) => classifyGroup.bind(null, 'expense', labels)}
              notExpenseAction={(labels) => classifyGroup.bind(null, 'not_expense', labels)}
            />
            {summary && result.data.total > 0 && <Pagination {...summary} />}
          </>
        )}
      </Card>
    </WorkPage>
  );
}
