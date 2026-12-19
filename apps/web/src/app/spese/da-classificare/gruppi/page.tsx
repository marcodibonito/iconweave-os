import type { BankAccountResponse, ExpenseGroupListResponse, ListResponse } from '@iconweave/contracts';
import { GroupTable, ReadLimits, UnclassifiedTabs } from '../../../../components/expense-groups';
import { FilterForm } from '../../../../components/governance';
import { ExpenseIcon } from '../../../../components/icons';
import { ButtonLink, Card, EmptyState, Notice, PageHeader, Pagination } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { formatSignedAmount } from '../../../../lib/commission-labels';
import { accountField, signalField } from '../../../../lib/expense-group-filters';
import { expenseGroupHref, signalCountsText, signalsNote } from '../../../../lib/expense-group-labels';
import { otherCurrenciesText } from '../../../../lib/expense-labels';
import { expenseGroupFilters } from '../../../../lib/expense-params';
import { countLabel } from '../../../../lib/format';
import { apiListQuery, clearedHref, keepFields, listHref, listPagination, type ListParams, LOOKUP_LIMIT, readListParams, type SearchParams } from '../../../../lib/list-params';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Uscite da classificare, a gruppi · Iconweave OS' };

const BASE = '/spese/da-classificare/gruppi';

// Le uscite da classificare che si ripetono con lo stesso testo, raccolte dal codice: si apre un gruppo e si decide una
// volta per tutte le uscite scelte. Gruppi e segnali si calcolano a ogni apertura; nessuna decisione è automatica.
export default async function ExpenseGroupsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const raw = await searchParams;
  const filters = expenseGroupFilters(raw);
  const params = readListParams(raw, filters);
  params.q = '';
  const [result, accounts] = await Promise.all([
    apiGet<ExpenseGroupListResponse>(`/expenses/unclassified/groups${apiListQuery(params, filters)}`),
    apiGet<ListResponse<BankAccountResponse>>(`/bank-accounts?limit=${LOOKUP_LIMIT}`),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const { conto, tipo, segnale } = params.filters;
  const filtered = Boolean(conto || tipo || segnale);

  return (
    <WorkPage
      section="spese"
      header={
        <PageHeader
          eyebrow="Spese"
          title="Uscite da classificare"
          back={{ href: '/spese', label: 'Spese' }}
          meta={<span>Le uscite con lo stesso testo insieme: una decisione per gruppo, sempre tua.</span>}
          actions={
            <>
              <ButtonLink href="/banca/giroconti">Giroconti</ButtonLink>
              <ButtonLink href="/banca/riconciliazione">Riconciliazione</ButtonLink>
            </>
          }
        />
      }
    >
      <UnclassifiedTabs active="groups" />
      {result.kind === 'ok' && <ReadLimits info={result.data} />}
      <Card>
        {result.kind === 'ok' && (
          <>
            <p className="card-note">
              <strong>
                {countLabel(result.data.totals.count, 'uscita', 'uscite')} in {countLabel(result.data.total, 'gruppo', 'gruppi')}, per {formatSignedAmount(result.data.totals.amount)}
              </strong>
              {filtered && ' · con i filtri scelti'}
              {otherCurrenciesText(result.data.totals.otherCurrencies) && <> · {otherCurrenciesText(result.data.totals.otherCurrencies)}</>}
              {result.data.totals.count > 0 && <> · {signalCountsText(result.data.totals).join(' · ')}</>}
            </p>
            <p className="card-note">{signalsNote(result.data)}</p>
          </>
        )}
        <FilterForm
          action={BASE}
          label="Filtri dei gruppi di uscite"
          active={filtered}
          resetHref={clearedHref(BASE, params)}
          keep={keepFields(params, {})}
          fields={[
            accountField(accounts.kind === 'ok' ? accounts.data.items : [], conto),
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
            signalField(segnale),
          ]}
        />
        {result.kind === 'error' ? <Notice tone="error">{result.message}</Notice> : <GroupsBody data={result.data} params={params} filtered={filtered} />}
      </Card>
    </WorkPage>
  );
}

function GroupsBody({ data, params, filtered }: { data: ExpenseGroupListResponse; params: ListParams; filtered: boolean }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  // conto e segnale restano nella pagina del gruppo, così i numeri sono gli stessi della riga (il tipo è già nel gruppo)
  const hrefFor = (key: string) => listHref(expenseGroupHref(key), { ...params, page: 1, filters: {} }, { filters: { conto: params.filters.conto, segnale: params.filters.segnale } });
  return (
    <>
      {data.items.length === 0 ? (
        <EmptyState icon={<ExpenseIcon size={26} />} title={filtered ? 'Nessun gruppo trovato' : 'Nessuna uscita da classificare'}>
          {filtered ? 'Nessuna uscita da classificare con i filtri scelti.' : 'Tutte le uscite senza fattura hanno un esito. Quelle nuove arrivano con i prossimi estratti conto.'}
        </EmptyState>
      ) : (
        <GroupTable data={data} hrefFor={hrefFor} />
      )}
      <Pagination {...summary} />
    </>
  );
}
