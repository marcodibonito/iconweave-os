import { INITIATIVE_KINDS, INITIATIVE_ORIGINS, INITIATIVE_STATUSES, type InitiativeListResponse } from '@iconweave/contracts';
import { InitiativeIcon, PlusIcon } from '../../components/icons';
import { InitiativeCapsBand, InitiativeTable } from '../../components/initiatives';
import { ButtonLink, Card, EmptyState, FilterLinks, Notice, PageHeader, Pagination } from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { LatestWeeklyReviewView } from '../../components/weekly-review';
import { apiGet } from '../../lib/api-data';
import { INITIATIVE_BASE, INITIATIVE_KIND, INITIATIVE_ORIGIN, INITIATIVE_STATUS } from '../../lib/initiative-labels';
import { apiListQuery, type FilterSpec, listHref, listPagination, type ListParams, readListParams, type SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { readLatestWeeklyReview } from '../../lib/weekly-review-data';
import { ServiceUnavailable } from '../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Iniziative · Iconweave OS' };

const BASE = INITIATIVE_BASE;
const FILTERS: readonly FilterSpec[] = [
  { param: 'stato', apiParam: 'status', values: INITIATIVE_STATUSES },
  { param: 'tipo', apiParam: 'kind', values: INITIATIVE_KINDS },
  { param: 'origine', apiParam: 'origin', values: INITIATIVE_ORIGINS },
];

export default async function InitiativesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, FILTERS);
  params.q = '';
  const [result, review] = await Promise.all([apiGet<InitiativeListResponse>(`/initiatives${apiListQuery(params, FILTERS)}`), readLatestWeeklyReview()]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const { stato, tipo, origine } = params.filters;
  const filtered = Boolean(stato || tipo || origine);

  return (
    <WorkPage
      section="iniziative"
      header={
        <PageHeader
          eyebrow="Giornata"
          title="Iniziative"
          actions={
            <ButtonLink href={`${BASE}/nuova`} variant="primary">
              <PlusIcon size={18} /> Nuova iniziativa
            </ButtonLink>
          }
        />
      }
    >
      {result.kind === 'ok' && (
        <Card>
          <InitiativeCapsBand caps={result.data.caps} />
        </Card>
      )}
      <Card title="Ultima rassegna della ricerca">
        <LatestWeeklyReviewView latest={review.ok ? review.data : null} now={new Date()} />
      </Card>
      <Card>
        <div className="ui-toolbar">
          <FilterLinks
            label="Filtra per stato"
            items={[
              { label: 'Ogni stato', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !stato },
              ...INITIATIVE_STATUSES.map((status) => ({
                label: INITIATIVE_STATUS[status].label,
                href: listHref(BASE, params, { filters: { stato: status } }),
                active: stato === status,
              })),
            ]}
          />
          <FilterLinks
            label="Filtra per tipo"
            items={[
              { label: 'Ogni tipo', href: listHref(BASE, params, { filters: { tipo: undefined } }), active: !tipo },
              ...INITIATIVE_KINDS.map((kind) => ({ label: INITIATIVE_KIND[kind], href: listHref(BASE, params, { filters: { tipo: kind } }), active: tipo === kind })),
            ]}
          />
          <FilterLinks
            label="Filtra per origine"
            items={[
              { label: 'Ogni origine', href: listHref(BASE, params, { filters: { origine: undefined } }), active: !origine },
              ...INITIATIVE_ORIGINS.map((origin) => ({
                label: INITIATIVE_ORIGIN[origin],
                href: listHref(BASE, params, { filters: { origine: origin } }),
                active: origine === origin,
              })),
            ]}
          />
        </div>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          filtered ? (
            <EmptyState icon={<InitiativeIcon size={26} />} title="Nessuna iniziativa trovata">
              Nessuna iniziativa corrisponde ai filtri scelti.
            </EmptyState>
          ) : (
            <>
              <EmptyState icon={<InitiativeIcon size={26} />} title="Nessuna iniziativa">
                Un’iniziativa è un’ipotesi da provare, con obiettivo, alternative, costo massimo, scadenza e regola di stop.
              </EmptyState>
              <div className="ui-empty-actions">
                <ButtonLink href={`${BASE}/nuova`} variant="primary">
                  Scrivi la prima iniziativa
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

function ListBody({ data, params }: { data: InitiativeListResponse; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <InitiativeTable items={data.items} />
      <Pagination {...summary} />
    </>
  );
}
