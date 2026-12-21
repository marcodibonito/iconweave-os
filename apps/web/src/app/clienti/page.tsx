import { CLIENT_STATUSES, type ClientResponse, type ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { ClientsIcon, PlusIcon } from '../../components/icons';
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
import { MissingEmailDetail } from '../../components/fic-email';
import { WorkPage } from '../../components/work-page';
import { apiGet } from '../../lib/api-data';
import { MISSING_EMAIL_FILTER } from '../../lib/fic-email-labels';
import { CLIENT_KIND, CLIENT_STATUS, CLIENT_STATUS_FILTER } from '../../lib/crm-labels';
import { formatDay } from '../../lib/format';
import { apiListQuery, type FilterSpec, keepFields, listHref, listPagination, readListParams, type SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Clienti · Iconweave OS' };

const BASE = '/clienti';
const FILTERS: readonly FilterSpec[] = [{ param: 'stato', apiParam: 'status', values: CLIENT_STATUSES }, MISSING_EMAIL_FILTER];

/** Con il filtro «Senza email» sotto il nome c'è il motivo. */
const columns = (withReason: boolean): ReadonlyArray<Column<ClientResponse>> => [
  {
    header: 'Cliente',
    primary: true,
    cell: (client) => (
      <span className="ui-cell-stack">
        <Link href={`/clienti/${client.id}`} className="ui-row-link">
          {client.name}
        </Link>
        {withReason && <MissingEmailDetail contact={client} linked={client.ficClientId !== null} href={`/clienti/${client.id}`} />}
      </span>
    ),
  },
  { header: 'Tipo', cell: (client) => CLIENT_KIND[client.kind] },
  { header: 'Partita IVA', cell: (client) => client.vatNumber ?? '—' },
  { header: 'Città', cell: (client) => (client.city ? `${client.city}${client.province ? ` (${client.province})` : ''}` : '—') },
  { header: 'Stato', cell: (client) => <Pill tone={CLIENT_STATUS[client.status].tone}>{CLIENT_STATUS[client.status].label}</Pill> },
  { header: 'Inserito', cell: (client) => formatDay(client.createdAt) },
];

export default async function ClientsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, FILTERS);
  const result = await apiGet<ListResponse<ClientResponse>>(`/clients${apiListQuery(params, FILTERS)}`);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;

  const status = params.filters.stato;
  const filtered = Boolean(params.q || status || params.filters.email);

  return (
    <WorkPage
      section="clienti"
      header={
        <PageHeader
          eyebrow="Anagrafiche"
          title="Clienti"
          actions={
            <ButtonLink href="/clienti/nuovo" variant="primary">
              <PlusIcon size={18} /> Nuovo cliente
            </ButtonLink>
          }
        />
      }
    >
      <Card>
        <div className="ui-toolbar">
          <SearchBar action={BASE} label="Cerca tra i clienti" placeholder="Nome, partita IVA, codice fiscale o email" value={params.q} keep={keepFields(params, params.filters)} />
          <FilterLinks
            label="Filtra per stato"
            items={[
              { label: 'Tutti', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !status },
              ...CLIENT_STATUSES.map((value) => ({
                label: CLIENT_STATUS_FILTER[value],
                href: listHref(BASE, params, { filters: { stato: value } }),
                active: status === value,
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
            <EmptyState icon={<ClientsIcon size={26} />} title="Nessun cliente trovato">
              Nessun cliente corrisponde alla ricerca o ai filtri scelti.
            </EmptyState>
          ) : (
            <>
              <EmptyState icon={<ClientsIcon size={26} />} title="Nessun cliente">
                Inserisci il primo cliente: potrai aggiungere i referenti e aprire le trattative dalla sua scheda.
              </EmptyState>
              <div className="ui-empty-actions">
                <ButtonLink href="/clienti/nuovo" variant="primary">
                  Inserisci il primo cliente
                </ButtonLink>
              </div>
            </>
          )
        ) : (
          <ListBody data={result.data} params={params} />
        )}
        {result.kind === 'ok' && result.data.items.length === 0 && params.page > 1 && (
          <div className="ui-empty-actions">
            <ButtonLink href={listHref(BASE, params, { page: 1 })}>Torna alla prima pagina</ButtonLink>
          </div>
        )}
      </Card>
    </WorkPage>
  );
}

function ListBody({ data, params }: { data: ListResponse<ClientResponse>; params: ReturnType<typeof readListParams> }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <DataTable caption="Clienti" rows={data.items} columns={columns(Boolean(params.filters.email))} rowKey={(client) => client.id} />
      <Pagination {...summary} />
    </>
  );
}
