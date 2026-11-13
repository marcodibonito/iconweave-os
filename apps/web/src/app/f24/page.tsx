import { type ListResponse, TAX_PAYMENT_SOURCES, TAX_PAYMENT_STATUSES, type TaxPaymentResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { PlusIcon, TaxIcon } from '../../components/icons';
import {
  ButtonLink,
  Card,
  type Column,
  DataTable,
  EmptyState,
  FilterLinks,
  Notice,
  PageHeader,
  Pagination,
  Pill,
  SearchBar,
} from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { apiGet } from '../../lib/api-data';
import {
  referenceLabel,
  TAX_PAYMENT_SOURCE_FILTER,
  TAX_PAYMENT_STATUS_FILTER,
  taxPaymentGaps,
  taxPaymentStatusLabel,
} from '../../lib/accounting-labels';
import { zonedParts } from '../../lib/calendar';
import { countLabel, formatAmount, formatDate } from '../../lib/format';
import { apiListQuery, type FilterSpec, listHref, type ListParams, pageSummary, readListParams, type SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'F24 · Iconweave OS' };

const BASE = '/f24';
/** Anni ammessi dall'API (2000–2100): quelli mostrati come filtro sono gli ultimi e il prossimo. */
const YEARS = Array.from({ length: 101 }, (_, index) => String(2000 + index));
const FILTERS: readonly FilterSpec[] = [
  { param: 'stato', apiParam: 'status', values: TAX_PAYMENT_STATUSES },
  { param: 'anno', apiParam: 'referenceYear', values: YEARS },
  { param: 'origine', apiParam: 'source', values: TAX_PAYMENT_SOURCES },
];

export default async function TaxPaymentsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, FILTERS);
  const [result, drafts] = await Promise.all([
    apiGet<ListResponse<TaxPaymentResponse>>(`/tax-payments${apiListQuery(params, FILTERS)}`),
    apiGet<ListResponse<TaxPaymentResponse>>('/tax-payments?status=draft&limit=1'),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const status = params.filters.stato;
  const year = params.filters.anno;
  const source = params.filters.origine;
  const draftCount = drafts.kind === 'ok' ? drafts.data.total : 0;
  const thisYear = zonedParts(new Date()).year;
  const shownYears = [thisYear + 1, thisYear, thisYear - 1, thisYear - 2].map(String);
  if (year && !shownYears.includes(year)) shownYears.push(year);
  const filtered = Boolean(params.q || status || year || source);
  const keep: Record<string, string> = {};
  if (status) keep.stato = status;
  if (year) keep.anno = year;
  if (source) keep.origine = source;

  return (
    <WorkPage
      section="f24"
      header={
        <PageHeader
          eyebrow="Amministrazione"
          title="F24"
          meta={<span>Importi comunicati dal commercialista: il sistema non calcola imposte e non paga.</span>}
          actions={
            <ButtonLink href="/f24/nuovo" variant="primary">
              <PlusIcon size={18} /> Nuovo F24
            </ButtonLink>
          }
        />
      }
    >
      {draftCount > 0 && status !== 'draft' && (
        <Notice tone="info">
          {countLabel(draftCount, 'bozza da confermare', 'bozze da confermare')}, preparate dalla lettura della posta: controllale sul PDF
          originale.{' '}
          <Link href={listHref(BASE, { q: '', page: 1, filters: {} }, { filters: { stato: 'draft' } })}>Mostra le bozze</Link>
        </Notice>
      )}
      <Card>
        <div className="ui-toolbar">
          <SearchBar action={BASE} label="Cerca tra gli F24" placeholder="Titolo" value={params.q} keep={keep} />
          <FilterLinks
            label="Filtra per stato"
            items={[
              { label: 'Tutti', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !status },
              ...TAX_PAYMENT_STATUSES.map((value) => ({
                label: TAX_PAYMENT_STATUS_FILTER[value],
                href: listHref(BASE, params, { filters: { stato: value } }),
                active: status === value,
              })),
            ]}
          />
          <FilterLinks
            label="Filtra per anno di riferimento"
            items={[
              { label: 'Tutti gli anni', href: listHref(BASE, params, { filters: { anno: undefined } }), active: !year },
              ...shownYears.map((value) => ({ label: value, href: listHref(BASE, params, { filters: { anno: value } }), active: year === value })),
            ]}
          />
          <FilterLinks
            label="Filtra per origine"
            items={[
              { label: 'Ogni origine', href: listHref(BASE, params, { filters: { origine: undefined } }), active: !source },
              ...TAX_PAYMENT_SOURCES.map((value) => ({
                label: TAX_PAYMENT_SOURCE_FILTER[value],
                href: listHref(BASE, params, { filters: { origine: value } }),
                active: source === value,
              })),
            ]}
          />
        </div>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          filtered ? (
            <EmptyState icon={<TaxIcon size={26} />} title="Nessun F24 trovato">
              Nessun F24 corrisponde alla ricerca o ai filtri scelti.
            </EmptyState>
          ) : (
            <>
              <EmptyState icon={<TaxIcon size={26} />} title="Nessun F24">
                Inserisci l&apos;F24 che ti manda il commercialista: la sua scadenza entra nello scadenzario. Gli F24 arrivati per email
                compaiono qui come bozze dopo una lettura della posta.
              </EmptyState>
              <div className="ui-empty-actions">
                <ButtonLink href="/f24/nuovo" variant="primary">
                  Inserisci il primo F24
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

/** Dato mancante di una bozza: lo si dice, non lo si nasconde con un trattino. */
const toFill = <Pill tone="warning">Da compilare</Pill>;

const columns: ReadonlyArray<Column<TaxPaymentResponse>> = [
  {
    header: 'F24',
    primary: true,
    cell: (t) => (
      <span className="ui-cell-stack">
        <Link href={`/f24/${t.id}`} className="ui-row-link">
          {t.title}
        </Link>
        {t.source === 'email' && <span className="ui-item-detail ui-break mail-text">Da email · {t.documentRef ?? 'allegato senza nome'}</span>}
      </span>
    ),
  },
  { header: 'Riferimento', cell: (t) => referenceLabel(t.referenceYear, t.referencePeriod) },
  { header: 'Scadenza', cell: (t) => (t.dueOn === null && taxPaymentGaps(t).length > 0 ? toFill : formatDate(t.dueOn)) },
  { header: 'Importo', numeric: true, cell: (t) => (t.amount === null ? toFill : formatAmount(t.amount, t.currency)) },
  { header: 'Pagato il', cell: (t) => formatDate(t.paidOn) },
  {
    header: 'Stato',
    cell: (t) => {
      const label = taxPaymentStatusLabel(t);
      return <Pill tone={label.tone}>{label.label}</Pill>;
    },
  },
];

function ListBody({ data, params }: { data: ListResponse<TaxPaymentResponse>; params: ListParams }) {
  const summary = pageSummary(data.total, params.page, data.items.length);
  return (
    <>
      <DataTable caption="F24" rows={data.items} columns={columns} rowKey={(t) => t.id} />
      <Pagination
        {...summary}
        prevHref={summary.page > 1 ? listHref(BASE, params, { page: summary.page - 1 }) : null}
        nextHref={summary.page < summary.pages ? listHref(BASE, params, { page: summary.page + 1 }) : null}
      />
    </>
  );
}
