import { DEADLINE_KINDS, type DeadlineResponse, type ListResponse } from '@iconweave/contracts';
import { DeadlineItem, DeadlineList } from '../../components/deadlines';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton } from '../../components/form';
import { DeadlineIcon } from '../../components/icons';
import {
  ButtonLink,
  Card,
  EmptyState,
  FilterLinks,
  Notice,
  PageHeader,
  Pagination,
  SearchBar,
  type StatTile,
  StatTiles,
} from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { apiGet } from '../../lib/api-data';
import { DEADLINE_KIND, DEADLINE_VIEW_TABS } from '../../lib/accounting-labels';
import { deadlineSummary } from '../../lib/accounting-lookups';
import { activeView, deadlineApiQuery, readDeadlineParams } from '../../lib/deadline-params';
import { formatDate } from '../../lib/format';
import { type ListParams, listHref, pageSummary, type SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';
import { createDeadline } from './actions';
import { DeadlineActions, DeadlineFields } from './deadline-actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Scadenze · Iconweave OS' };

const BASE = '/scadenze';

const EMPTY_TEXT: Record<string, { title: string; text: string }> = {
  open: { title: 'Nessuna scadenza aperta', text: 'Le scadenze nascono da contratti, abbonamenti e F24, oppure le inserisci a mano.' },
  due_soon: { title: 'Niente in scadenza', text: 'Nessuna scadenza aperta è entro il suo preavviso.' },
  overdue: { title: 'Nessuna scadenza scaduta', text: 'Tutte le scadenze aperte sono ancora nei tempi.' },
  closed: { title: 'Nessuna scadenza chiusa', text: 'Le scadenze chiuse con la loro evidenza compaiono qui.' },
  cancelled: { title: 'Nessuna scadenza annullata', text: 'Le scadenze annullate compaiono qui.' },
};

export default async function DeadlinesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readDeadlineParams(await searchParams);
  const [result, summary] = await Promise.all([
    apiGet<ListResponse<DeadlineResponse>>(`/deadlines${deadlineApiQuery(params)}`),
    deadlineSummary(params.filters.tipo),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found' || summary.kind === 'unreachable') {
    return <ServiceUnavailable retryHref={BASE} />;
  }
  const view = activeView(params);
  const kind = params.filters.tipo;
  const { dal, al } = params.filters;

  const counts = summary.kind === 'ok' ? summary.data.counts : null;
  const today = summary.kind === 'ok' ? summary.data.today : '';
  const tiles: StatTile[] = counts
    ? [
        {
          label: 'Scadute',
          value: counts.overdue,
          detail: 'Aperte con la data passata',
          href: listHref(BASE, params, { filters: { vista: 'overdue', dal: undefined, al: undefined } }),
          tone: 'danger',
          active: view === 'overdue',
        },
        {
          label: 'In scadenza',
          value: counts.due_soon,
          detail: 'Entro il preavviso',
          href: listHref(BASE, params, { filters: { vista: 'due_soon', dal: undefined, al: undefined } }),
          tone: 'orange',
          active: view === 'due_soon',
        },
        {
          label: 'Aperte',
          value: counts.overdue + counts.due_soon + counts.open,
          detail: `di cui ${counts.open} più avanti`,
          href: listHref(BASE, params, { filters: { vista: undefined, dal: undefined, al: undefined } }),
          tone: 'neutral',
          active: view === 'open' && !dal && !al,
        },
      ]
    : [];

  const keep: Record<string, string> = {};
  for (const [name, value] of Object.entries(params.filters)) if (value) keep[name] = value;

  return (
    <WorkPage
      section="scadenze"
      header={
        <PageHeader
          eyebrow="Amministrazione"
          title="Scadenze"
          meta={today ? <span>Oggi è il {formatDate(today, 'long')}</span> : undefined}
          actions={<NewDeadlineButton />}
        />
      }
    >
      {counts ? (
        <StatTiles label="Conteggi dello scadenzario" items={tiles} />
      ) : (
        <Notice tone="error">Conteggi non disponibili: {summary.kind === 'error' ? summary.message : 'servizio non raggiungibile.'}</Notice>
      )}
      <Card>
        <div className="ui-toolbar">
          <SearchBar action={BASE} label="Cerca tra le scadenze" placeholder="Titolo della scadenza" value={params.q} keep={keep} />
          <FilterLinks
            label="Vista"
            items={DEADLINE_VIEW_TABS.map((tab) => ({
              label: tab.label,
              href: listHref(BASE, params, { filters: { vista: tab.view === 'open' ? undefined : tab.view } }),
              active: view === tab.view,
            }))}
          />
          <FilterLinks
            label="Tipo di scadenza"
            items={[
              { label: 'Tutti i tipi', href: listHref(BASE, params, { filters: { tipo: undefined } }), active: !kind },
              ...DEADLINE_KINDS.filter((value) => ['contract_renewal', 'subscription_renewal', 'f24', 'manual'].includes(value) || value === kind).map(
                (value) => ({
                  label: DEADLINE_KIND[value],
                  href: listHref(BASE, params, { filters: { tipo: value } }),
                  active: kind === value,
                }),
              ),
            ]}
          />
          {(dal || al) && (
            <p className="ui-page-meta">
              <span>
                {dal === al ? `Solo il ${formatDate(dal ?? null, 'long')}` : `Dal ${formatDate(dal ?? null)} al ${formatDate(al ?? null)}`}
              </span>
              <ButtonLink href={listHref(BASE, params, { filters: { dal: undefined, al: undefined } })} size="sm" variant="ghost">
                Togli il filtro per data
              </ButtonLink>
            </p>
          )}
        </div>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          <Empty view={view} filtered={Boolean(params.q || kind || dal || al)} params={params} />
        ) : (
          <ListBody data={result.data} params={params} today={today} view={view} />
        )}
      </Card>
    </WorkPage>
  );
}

function NewDeadlineButton() {
  return (
    <DialogButton label="Nuova scadenza" variant="primary" size="md" title="Nuova scadenza" description="Scadenza inserita a mano, senza un record di origine.">
      <ActionForm action={createDeadline} spec="deadlineCreate" label="Nuova scadenza">
        <DeadlineFields />
        <FormActions>
          <SubmitButton>Registra la scadenza</SubmitButton>
          <DialogCancel />
        </FormActions>
      </ActionForm>
    </DialogButton>
  );
}

function Empty({ view, filtered, params }: { view: string; filtered: boolean; params: ListParams }) {
  const text = EMPTY_TEXT[view] ?? { title: 'Nessuna scadenza', text: '' };
  if (filtered) {
    return (
      <>
        <EmptyState icon={<DeadlineIcon size={26} />} title="Nessuna scadenza trovata">
          Nessuna scadenza di questa vista corrisponde alla ricerca o ai filtri scelti.
        </EmptyState>
        <div className="ui-empty-actions">
          <ButtonLink href={listHref(BASE, params, { q: '', filters: { tipo: undefined, dal: undefined, al: undefined } })}>Togli ricerca e filtri</ButtonLink>
        </div>
      </>
    );
  }
  return (
    <>
      <EmptyState icon={<DeadlineIcon size={26} />} title={text.title}>
        {text.text}
      </EmptyState>
      {view === 'open' && (
        <div className="ui-empty-actions">
          <NewDeadlineButton />
        </div>
      )}
    </>
  );
}

function ListBody({ data, params, today, view }: { data: ListResponse<DeadlineResponse>; params: ListParams; today: string; view: string }) {
  const summary = pageSummary(data.total, params.page, data.items.length);
  // Vista "aperte": l'API ordina per data, quindi le scadute vengono per prime; qui si separano con un titolo.
  const overdue = view === 'open' ? data.items.filter((d) => d.state === 'overdue') : [];
  const rest = view === 'open' ? data.items.filter((d) => d.state !== 'overdue') : data.items;
  const row = (deadline: DeadlineResponse) => (
    <DeadlineItem key={deadline.id} deadline={deadline} today={today} actions={<DeadlineActions deadline={deadline} />} />
  );
  return (
    <>
      {overdue.length > 0 && (
        <>
          <h2 className="dl-group-title">Scadute</h2>
          <DeadlineList label="Scadenze scadute">{overdue.map(row)}</DeadlineList>
          {rest.length > 0 && <h2 className="dl-group-title">Da scadere</h2>}
        </>
      )}
      {rest.length > 0 && <DeadlineList label="Scadenze">{rest.map(row)}</DeadlineList>}
      <Pagination
        {...summary}
        prevHref={summary.page > 1 ? listHref(BASE, params, { page: summary.page - 1 }) : null}
        nextHref={summary.page < summary.pages ? listHref(BASE, params, { page: summary.page + 1 }) : null}
      />
    </>
  );
}
