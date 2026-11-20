import type { ServiceCatalogItemResponse, ServiceCatalogListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { NoteIcon, PlusIcon } from '../../../components/icons';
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
} from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { formatAmount } from '../../../lib/format';
import { apiListQuery, type FilterSpec, keepFields, listHref, listPagination, type ListParams, readListParams, type SearchParams } from '../../../lib/list-params';
import {
  activeLabel,
  CATALOG_BASE,
  CATALOG_NOTE,
  isLocked,
  KIND_FILTER_OPTIONS,
  kindLabel,
  kindMissingNote,
  serviceItemHref,
  unitLabel,
} from '../../../lib/service-catalog-labels';
import { VAT_FILTER_OPTIONS, vatLabel, vatMissingNote } from '../../../lib/vat-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { CrmTabs } from '../crm-tabs';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'CRM · Listino · Iconweave OS' };

const BASE = CATALOG_BASE;
const FILTERS: readonly FilterSpec[] = [
  { param: 'attive', apiParam: 'active', values: ['true', 'false'] },
  { param: 'tipo', apiParam: 'kind', values: ['product', 'work', 'missing'] },
  { param: 'iva', apiParam: 'vat', values: VAT_FILTER_OPTIONS.map((option) => option.value) },
];

export default async function CatalogPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={CATALOG_BASE} />;
  const params = readListParams(await searchParams, FILTERS);
  const result = await apiGet<ServiceCatalogListResponse>(`/service-catalog${apiListQuery(params, FILTERS)}`);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={CATALOG_BASE} />;
  const { attive, tipo, iva } = params.filters;
  const filtered = Boolean(params.q || attive || tipo || iva);
  const missingNote = result.kind === 'ok' ? kindMissingNote(result.data.kindMissing) : null;
  const vatNote = result.kind === 'ok' ? vatMissingNote(result.data.vatMissing) : null;

  return (
    <WorkPage
      section="crm"
      header={
        <PageHeader
          eyebrow="CRM"
          title="Listino dei servizi"
          meta={<CrmTabs active="listino" />}
          actions={
            <ButtonLink href={`${CATALOG_BASE}/nuova`} variant="primary">
              <PlusIcon size={18} /> Nuova voce
            </ButtonLink>
          }
        />
      }
    >
      <Card>
        <p className="card-note">{CATALOG_NOTE}</p>
        {missingNote && (
          <Notice tone="info">
            {missingNote}{' '}
            {tipo !== 'missing' && <Link href={listHref(CATALOG_BASE, params, { filters: { tipo: 'missing' } })}>Mostra le voci da indicare</Link>}
          </Notice>
        )}
        {vatNote && (
          <Notice tone="info">
            {vatNote}{' '}
            {iva !== 'missing' && <Link href={listHref(CATALOG_BASE, params, { filters: { iva: 'missing' } })}>Mostra le voci senza aliquota</Link>}
          </Notice>
        )}
        <div className="ui-toolbar">
          <SearchBar action={CATALOG_BASE} label="Cerca nel listino" placeholder="Codice o descrizione" value={params.q} keep={keepFields(params, params.filters)} />
          <FilterLinks
            label="Filtra per stato"
            items={[
              { label: 'Tutte', href: listHref(CATALOG_BASE, params, { filters: { attive: undefined } }), active: !attive },
              { label: 'Attive', href: listHref(CATALOG_BASE, params, { filters: { attive: 'true' } }), active: attive === 'true' },
              { label: 'Non attive', href: listHref(CATALOG_BASE, params, { filters: { attive: 'false' } }), active: attive === 'false' },
            ]}
          />
          <FilterLinks
            label="Filtra per tipo"
            items={[
              { label: 'Ogni tipo', href: listHref(CATALOG_BASE, params, { filters: { tipo: undefined } }), active: !tipo },
              ...KIND_FILTER_OPTIONS.map((option) => ({
                label: option.label,
                href: listHref(CATALOG_BASE, params, { filters: { tipo: option.value } }),
                active: tipo === option.value,
              })),
            ]}
          />
          <FilterLinks
            label="Filtra per IVA"
            items={[
              { label: 'Ogni aliquota', href: listHref(CATALOG_BASE, params, { filters: { iva: undefined } }), active: !iva },
              ...VAT_FILTER_OPTIONS.map((option) => ({
                label: option.label,
                href: listHref(CATALOG_BASE, params, { filters: { iva: option.value } }),
                active: iva === option.value,
              })),
            ]}
          />
        </div>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          filtered ? (
            <EmptyState icon={<NoteIcon size={26} />} title="Nessuna voce trovata">
              Nessuna voce corrisponde alla ricerca o al filtro scelto.
            </EmptyState>
          ) : (
            <>
              <EmptyState icon={<NoteIcon size={26} />} title="Listino vuoto">
                Scrivi le voci che vendi, con il prezzo: servono alle righe delle offerte e alle bozze del CMO.
              </EmptyState>
              <div className="ui-empty-actions">
                <ButtonLink href={`${CATALOG_BASE}/nuova`} variant="primary">
                  Scrivi la prima voce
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

function ListBody({ data, params }: { data: ServiceCatalogListResponse; params: ListParams }) {
  const columns: ReadonlyArray<Column<ServiceCatalogItemResponse>> = [
    {
      header: 'Codice',
      primary: true,
      cell: (item) => (
        <Link href={serviceItemHref(item.id)} className="ui-row-link">
          {item.code}
        </Link>
      ),
    },
    { header: 'Descrizione', cell: (item) => item.description },
    {
      header: 'Tipo',
      cell: (item) => <Pill tone={kindLabel(item.kind).tone}>{kindLabel(item.kind).label}</Pill>,
    },
    {
      header: 'IVA',
      cell: (item) => <Pill tone={vatLabel(item.vatRate, item.vatNature).tone}>{vatLabel(item.vatRate, item.vatNature).label}</Pill>,
    },
    { header: 'Unità', cell: (item) => unitLabel(item.unit) },
    { header: 'Importo', numeric: true, cell: (item) => formatAmount(item.unitAmount, item.currency) },
    {
      header: 'Stato',
      cell: (item) => (
        <>
          <Pill tone={activeLabel(item.active).tone}>{activeLabel(item.active).label}</Pill>
          {isLocked(item) && <span className="ui-item-detail"> · usata in offerta</span>}
        </>
      ),
    },
  ];
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <DataTable caption="Voci del listino" rows={data.items} columns={columns} rowKey={(item) => item.id} />
      <Pagination {...summary} />
    </>
  );
}
