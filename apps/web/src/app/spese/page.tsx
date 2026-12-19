import { EXPENSE_ORIGINS, type ExpenseCategoriesResponse, type ExpenseListResponse, type ExpenseSummaryResponse } from '@iconweave/contracts';
import { ExpenseCategoryTotals, ExpenseExclusions, ExpenseMonthBand, expenseColumns, ExpenseTotalsFooter } from '../../components/expenses';
import { FilterForm } from '../../components/governance';
import { ExpenseIcon } from '../../components/icons';
import { ButtonLink, Card, DataTable, EmptyState, Notice, PageHeader, Pagination, SearchBar } from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { apiGet } from '../../lib/api-data';
import {
  CATEGORY_CHOICE_NOTE,
  categoriesNotice,
  categoryFilterNames,
  EXPENSE_ORIGIN_LABEL,
  originFilterNote,
  expenseOutcome,
  expensePeriodTitle,
  otherCurrenciesText,
  UNCATEGORIZED_LABEL,
} from '../../lib/expense-labels';
import { expenseFilters, expenseListQuery, expenseSummaryQuery, UNCATEGORIZED_VALUE } from '../../lib/expense-params';
import { countLabel } from '../../lib/format';
import { currentYear, readInvoicePeriod } from '../../lib/invoice-period';
import { clearedHref, keepFields, listHref, listPagination, type ListParams, readListParams, type SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Spese · Iconweave OS' };

const BASE = '/spese';

// Elenco unico delle spese (puntata 59): fatture e note di credito ricevute da Fatture in Cloud, uscite senza fattura e
// commissioni PayPal classificate dal proprietario, spese inserite a mano. Per mese (fascia) e per categoria; totali in euro su
// tutte le righe filtrate, dall'API, mai ricalcolati qui.
export default async function ExpensesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const raw = await searchParams;
  const filters = expenseFilters(raw);
  const listParams = readListParams(raw, filters);
  const period = readInvoicePeriod(raw, currentYear());
  // il periodo sta nell'indirizzo con gli altri filtri, così pagine, ricerca e filtri lo conservano
  const params: ListParams = {
    ...listParams,
    filters: { ...listParams.filters, anno: String(period.year), ...(period.month === null ? {} : { mese: String(period.month) }) },
  };
  const [result, summary, categories] = await Promise.all([
    apiGet<ExpenseListResponse>(`/expenses${expenseListQuery(params, period)}`),
    apiGet<ExpenseSummaryResponse>(`/expenses/summary${expenseSummaryQuery(params, period.year)}`),
    apiGet<ExpenseCategoriesResponse>('/expenses/categories'),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const outcome = expenseOutcome(typeof raw.esito === 'string' ? raw.esito : undefined);
  const { categoria, origine } = params.filters;
  const filtered = Boolean(params.q || categoria || origine);
  const originNote = originFilterNote(origine);
  const keep = keepFields(params, params.filters);
  const notice = categories.kind === 'ok' ? categoriesNotice(categories.data) : null;
  const names = categories.kind === 'ok' ? categoryFilterNames(categories.data) : [];
  // la categoria scelta resta tra le scelte anche se non è (più) nell'elenco letto
  if (categoria && categoria !== UNCATEGORIZED_VALUE && !names.includes(categoria)) names.push(categoria);
  const hrefFor = (year: number, month: number | null) => listHref(BASE, params, { filters: { anno: String(year), mese: month === null ? undefined : String(month) } });
  const categoryHref = (category: string | null) => listHref(BASE, params, { filters: { categoria: category ?? UNCATEGORIZED_VALUE } });

  return (
    <WorkPage
      section="spese"
      header={
        <PageHeader
          eyebrow="Amministrazione"
          title="Spese"
          meta={<span>Fatture ricevute, uscite senza fattura e spese a mano in un solo elenco, senza doppioni. Note di credito in rosso, con il meno.</span>}
          actions={
            <>
              <ButtonLink href="/spese/da-classificare/gruppi">Da classificare</ButtonLink>
              <ButtonLink href="/spese/categorie">Aliquote presunte</ButtonLink>
              <ButtonLink href="/spese/nuova" variant="primary">
                Nuova spesa
              </ButtonLink>
            </>
          }
        />
      }
    >
      {outcome && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
      {notice && <Notice tone="info">{notice}</Notice>}
      <section className="ui-card inv-band-card" aria-label="Spese per mese">
        {summary.kind === 'ok' ? (
          <ExpenseMonthBand summary={summary.data} selectedMonth={period.month} hrefFor={hrefFor} />
        ) : (
          <Notice tone="error">{summary.kind === 'error' ? summary.message : 'Riepilogo per mese non disponibile.'}</Notice>
        )}
      </section>
      <Card title={expensePeriodTitle(period.year, period.month)}>
        {result.kind === 'ok' && (
          <p className="card-note inv-period-note">
            {countLabel(result.data.totals.count, 'spesa in euro', 'spese in euro')}
            {filtered && ' · con la ricerca e i filtri scelti'}
          </p>
        )}
        <div className="ui-toolbar">
          <SearchBar action={BASE} label="Cerca tra le spese" placeholder="Controparte, numero o descrizione" value={params.q} keep={keep} />
        </div>
        <FilterForm
          action={BASE}
          label="Filtri delle spese"
          active={filtered}
          resetHref={clearedHref(BASE, params)}
          keep={keepFields(params, { q: params.q, anno: params.filters.anno, mese: params.filters.mese })}
          fields={[
            {
              name: 'categoria',
              label: 'Categoria',
              value: categoria ?? '',
              allLabel: 'Tutte le categorie',
              options: [{ value: UNCATEGORIZED_VALUE, label: `${UNCATEGORIZED_LABEL} (fatture senza categoria)` }, ...names.map((name) => ({ value: name, label: name }))],
            },
            {
              name: 'origine',
              label: 'Origine',
              value: origine ?? '',
              allLabel: 'Tutte le origini',
              options: EXPENSE_ORIGINS.map((value) => ({ value, label: EXPENSE_ORIGIN_LABEL[value].filter })),
            },
          ]}
        />
        {originNote && <p className="card-note">{originNote}</p>}
        <p className="card-note">{CATEGORY_CHOICE_NOTE}</p>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : (
          <ListBody data={result.data} params={params} filtered={filtered} />
        )}
      </Card>
      {result.kind === 'ok' && (
        <Card title="Per categoria">
          {result.data.totals.byCategory.length === 0 ? (
            <p className="card-note">Nessuna spesa in euro nel periodo scelto.</p>
          ) : (
            <ExpenseCategoryTotals totals={result.data.totals} categoryHref={categoryHref} />
          )}
        </Card>
      )}
    </WorkPage>
  );
}

function ListBody({ data, params, filtered }: { data: ExpenseListResponse; params: ListParams; filtered: boolean }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  const others = otherCurrenciesText(data.totals.otherCurrencies);
  return (
    <>
      {data.items.length === 0 && (
        <EmptyState icon={<ExpenseIcon size={26} />} title={filtered ? 'Nessuna spesa trovata' : 'Nessuna spesa nel periodo'}>
          {filtered
            ? 'Nessuna spesa corrisponde alla ricerca o ai filtri scelti.'
            : 'Importa le fatture da Fatture in Cloud, classifica le uscite senza fattura o inserisci una spesa a mano.'}
        </EmptyState>
      )}
      {/* la tabella resta anche vuota, con la riga di totale a zero */}
      <DataTable
        caption="Spese"
        rows={data.items}
        columns={expenseColumns}
        rowKey={(line) => line.key}
        footer={<ExpenseTotalsFooter totals={data.totals} shown={data.items.length} />}
      />
      {others && <p className="card-note">{others}</p>}
      <ExpenseExclusions exclusions={data.exclusions} />
      <Pagination {...summary} />
    </>
  );
}
