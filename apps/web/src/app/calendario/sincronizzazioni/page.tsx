import { CALENDAR_SYNC_STATUSES, type CalendarConnectionResponse, type CalendarSyncRunResponse, type ListResponse } from '@iconweave/contracts';
import { ConnectionBanner } from '../../../components/connections';
import { LiveTopics } from '../../../components/live-updates';
import { CalendarRunsTable, CalendarTabs, ConnectionStatus, SyncButton } from '../../../components/calendar';
import { CalendarIcon } from '../../../components/icons';
import { Card, EmptyState, FilterLinks, Notice, PageHeader, Pagination } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { getConnections } from '../../../lib/connection-data';
import { MISSED_READ_NOTE } from '../../../lib/data-age-labels';
import { CALENDAR_SYNC_STATUS } from '../../../lib/calendar-labels';
import { apiListQuery, type FilterSpec, listHref, type ListParams, listPagination, readListParams, type SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { WorkerQueueNote } from '../../../components/worker-status';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sincronizzazioni del calendario · Iconweave OS' };

const BASE = '/calendario/sincronizzazioni';
const FILTERS: readonly FilterSpec[] = [{ param: 'stato', apiParam: 'status', values: CALENDAR_SYNC_STATUSES }];

export default async function CalendarRunsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, FILTERS);
  const [runs, connection, connections] = await Promise.all([
    apiGet<ListResponse<CalendarSyncRunResponse>>(`/calendar/sync-runs${apiListQuery(params, FILTERS)}`),
    apiGet<CalendarConnectionResponse>('/calendar/connection'),
    getConnections(),
  ]);
  if (runs.kind === 'unreachable' || runs.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const activeRun = connection.kind === 'ok' ? connection.data.activeRun : null;
  const status = params.filters.stato;

  return (
    <WorkPage
      section="calendario"
      header={
        <PageHeader
          eyebrow="Giornata · scadenze sul calendario dedicato"
          title="Sincronizzazioni del calendario"
          back={{ href: '/calendario', label: 'Calendario' }}
          meta={<CalendarTabs active="runs" />}
          actions={connection.kind === 'ok' ? <SyncButton activeRun={activeRun} /> : undefined}
        />
      }
    >
      <LiveTopics topics={['calendar']} />
      <ConnectionBanner connections={connections} only={['calendar']} />
      {activeRun && (
        <Notice tone="info">
          Sincronizzazione {activeRun.status === 'running' ? 'in corso' : 'in coda'}: la pagina si aggiorna da sola quando cambia qualcosa.
        </Notice>
      )}
      <div className="grid">
        <Card title="Stato del collegamento" className="span-6">
          {connection.kind === 'ok' ? (
            <ConnectionStatus connection={connection.data} />
          ) : (
            <Notice tone="error">Stato del collegamento non disponibile: riprova più tardi.</Notice>
          )}
        </Card>

        <Card title="Come funziona" className="span-6">
          <p className="card-note">
            «Sincronizza ora» accoda soltanto: scrive il worker, passando dal Governor e dal Tool Gateway, a nome dell&apos;agente cfo e con i
            permessi concessi dal proprietario. Ogni scadenza aperta è un evento di giornata intera sul solo calendario dedicato, senza invitati;
            una scadenza chiusa o annullata ne annulla l&apos;evento. Il verso è uno solo, dallo scadenzario al calendario: ciò che si cambia a mano
            in Google si ripristina e si segnala. Il sistema non legge gli appuntamenti personali.
          </p>
          <p className="card-note">
            Oltre a quella manuale, il worker sincronizza agli orari pianificati e dopo ogni importazione da Fatture in Cloud. Una scrittura con esito
            incerto non si riprova: alla sincronizzazione successiva il worker legge l&apos;evento, che fa da prova, e chiude l&apos;esito. Le
            credenziali e l&apos;identificativo del calendario li conosce solo il worker: qui non compaiono.
          </p>
          <p className="card-note">{MISSED_READ_NOTE}</p>
          <WorkerQueueNote />
        </Card>

        <Card title="Registro delle sincronizzazioni" className="span-12">
          <div className="ui-toolbar">
            <FilterLinks
              label="Filtra per stato"
              items={[
                { label: 'Tutte', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !status },
                ...CALENDAR_SYNC_STATUSES.map((value) => ({
                  label: CALENDAR_SYNC_STATUS[value].label,
                  href: listHref(BASE, params, { filters: { stato: value } }),
                  active: status === value,
                })),
              ]}
            />
          </div>
          {runs.kind === 'error' ? (
            <Notice tone="error">{runs.message}</Notice>
          ) : runs.data.items.length === 0 ? (
            <EmptyState icon={<CalendarIcon size={26} />} title={status ? 'Nessuna sincronizzazione con questo stato' : 'Nessuna sincronizzazione'}>
              {status
                ? 'Togli il filtro per vedere tutte le sincronizzazioni.'
                : 'Il calendario non è ancora stato sincronizzato. Il registro si riempie a ogni sincronizzazione, manuale o automatica.'}
            </EmptyState>
          ) : (
            <RunsBody runs={runs.data} params={params} />
          )}
        </Card>
      </div>
    </WorkPage>
  );
}

function RunsBody({ runs, params }: { runs: ListResponse<CalendarSyncRunResponse>; params: ListParams }) {
  const summary = listPagination(BASE, params, runs.total, runs.items.length);
  return (
    <>
      <CalendarRunsTable runs={runs.items} caption="Registro delle sincronizzazioni" />
      <Pagination {...summary} />
    </>
  );
}
