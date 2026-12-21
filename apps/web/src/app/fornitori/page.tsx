import { type ListResponse, SUPPLIER_KINDS, SUPPLIER_STATUSES, type SupplierResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { BadgeIcon, PlusIcon, SupplierIcon } from '../../components/icons';
import {
  ButtonLink,
  Card,
  type Column,
  DataTable,
  EmptyState,
  FilterLinks,
  IconTile,
  Notice,
  PageHeader,
  Pagination,
  Pill,
  SearchBar,
} from '../../components/ui';
import { MissingEmailDetail } from '../../components/fic-email';
import { WorkPage } from '../../components/work-page';
import { apiGet } from '../../lib/api-data';
import { MISSING_EMAIL_FILTER } from '../../lib/fic-email-labels';
import { SUPPLIER_KIND, SUPPLIER_STATUS } from '../../lib/crm-labels';
import { apiListQuery, type FilterSpec, keepFields, listHref, listPagination, type ListParams, readListParams, type SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Fornitori · Iconweave OS' };

const BASE = '/fornitori';
const FILTERS: readonly FilterSpec[] = [
  { param: 'tipo', apiParam: 'kind', values: SUPPLIER_KINDS },
  { param: 'stato', apiParam: 'status', values: SUPPLIER_STATUSES },
  MISSING_EMAIL_FILTER,
];

/** Tipo con icona: l'agente di vendita si riconosce a colpo d'occhio. */
function SupplierKindBadge({ kind }: { kind: SupplierResponse['kind'] }) {
  const label = SUPPLIER_KIND[kind];
  return <Pill tone={label.tone}>{label.label}</Pill>;
}

/** Con il filtro «Senza email» sotto il nome c'è il motivo. */
const columns = (withReason: boolean): ReadonlyArray<Column<SupplierResponse>> => [
  {
    header: 'Fornitore',
    primary: true,
    cell: (supplier) => (
      <span className="ui-cell-with-icon">
        <IconTile tone={supplier.kind === 'sales_agent' ? 'pink' : 'blue'}>
          {supplier.kind === 'sales_agent' ? <BadgeIcon size={20} /> : <SupplierIcon size={20} />}
        </IconTile>
        <span className="ui-cell-stack">
          <Link href={`/fornitori/${supplier.id}`} className="ui-row-link">
            {supplier.name}
          </Link>
          {withReason && <MissingEmailDetail contact={supplier} linked={supplier.ficSupplierId !== null} href={`/fornitori/${supplier.id}`} />}
        </span>
      </span>
    ),
  },
  { header: 'Tipo', cell: (supplier) => <SupplierKindBadge kind={supplier.kind} /> },
  { header: 'Partita IVA', cell: (supplier) => supplier.vatNumber ?? '—' },
  { header: 'Email', cell: (supplier) => supplier.email ?? '—' },
  { header: 'Stato', cell: (supplier) => <Pill tone={SUPPLIER_STATUS[supplier.status].tone}>{SUPPLIER_STATUS[supplier.status].label}</Pill> },
];

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, FILTERS);
  const result = await apiGet<ListResponse<SupplierResponse>>(`/suppliers${apiListQuery(params, FILTERS)}`);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const { tipo, stato } = params.filters;
  const filtered = Boolean(params.q || tipo || stato || params.filters.email);

  return (
    <WorkPage
      section="fornitori"
      header={
        <PageHeader
          eyebrow="Anagrafiche"
          title="Fornitori"
          meta={<span>Fornitori e agenti umani di vendita.</span>}
          actions={
            <>
              <ButtonLink href="/fornitori/nuovo?tipo=agente">
                <PlusIcon size={18} /> Agente di vendita
              </ButtonLink>
              <ButtonLink href="/fornitori/nuovo" variant="primary">
                <PlusIcon size={18} /> Nuovo fornitore
              </ButtonLink>
            </>
          }
        />
      }
    >
      <Card>
        <div className="ui-toolbar">
          <SearchBar action={BASE} label="Cerca tra i fornitori" placeholder="Nome, partita IVA, codice fiscale o email" value={params.q} keep={keepFields(params, params.filters)} />
          <FilterLinks
            label="Filtra per tipo"
            items={[
              { label: 'Tutti', href: listHref(BASE, params, { filters: { tipo: undefined } }), active: !tipo },
              ...SUPPLIER_KINDS.map((value) => ({
                label: value === 'sales_agent' ? 'Agenti di vendita' : 'Fornitori',
                href: listHref(BASE, params, { filters: { tipo: value } }),
                active: tipo === value,
              })),
            ]}
          />
          <FilterLinks
            label="Filtra per stato"
            items={[
              { label: 'Ogni stato', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !stato },
              ...SUPPLIER_STATUSES.map((value) => ({
                label: value === 'active' ? 'Attivi' : 'Disattivati',
                href: listHref(BASE, params, { filters: { stato: value } }),
                active: stato === value,
              })),
            ]}
          />
          <FilterLinks
            label="Filtra per email"
            items={[
              { label: 'Con e senza email', href: listHref(BASE, params, { filters: { email: undefined } }), active: !params.filters.email },
              { label: 'Senza email', href: listHref(BASE, params, { filters: { email: 'mancante' } }), active: Boolean(params.filters.email) },
            ]}
          />
        </div>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          filtered ? (
            <EmptyState icon={<SupplierIcon size={26} />} title="Nessun fornitore trovato">
              Nessun fornitore corrisponde alla ricerca o ai filtri scelti.
            </EmptyState>
          ) : (
            <>
              <EmptyState icon={<SupplierIcon size={26} />} title="Nessun fornitore">
                Inserisci il primo fornitore, oppure un agente di vendita da collegare alle trattative.
              </EmptyState>
              <div className="ui-empty-actions">
                <ButtonLink href="/fornitori/nuovo" variant="primary">
                  Inserisci il primo fornitore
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

function ListBody({ data, params }: { data: ListResponse<SupplierResponse>; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <DataTable caption="Fornitori" rows={data.items} columns={columns(Boolean(params.filters.email))} rowKey={(supplier) => supplier.id} />
      <Pagination {...summary} />
    </>
  );
}
