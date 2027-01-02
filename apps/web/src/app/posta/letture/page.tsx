import { type ListResponse, MAIL_PURPOSES, MAIL_RUN_STATUSES, type MailConnectionResponse, type MailRunResponse } from '@iconweave/contracts';
import { ConnectionBanner } from '../../../components/connections';
import { LiveTopics } from '../../../components/live-updates';
import { MailIcon } from '../../../components/icons';
import { MailRunsTable, MailTabs, ReadButton, ReadStatus } from '../../../components/mail';
import { Card, EmptyState, FilterLinks, Notice, PageHeader, Pagination } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { getConnections } from '../../../lib/connection-data';
import { MISSED_READ_NOTE } from '../../../lib/data-age-labels';
import { apiListQuery, type FilterSpec, listHref, type ListParams, listPagination, readListParams, type SearchParams } from '../../../lib/list-params';
import { MAIL_PURPOSE, MAIL_RUN_STATUS } from '../../../lib/mail-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { WorkerQueueNote } from '../../../components/worker-status';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Letture della posta · Iconweave OS' };

const BASE = '/posta/letture';
const FILTERS: readonly FilterSpec[] = [
  { param: 'stato', apiParam: 'status', values: MAIL_RUN_STATUSES },
  { param: 'scopo', apiParam: 'purpose', values: MAIL_PURPOSES },
];

export default async function MailReadsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, FILTERS);
  const [runs, connection, connections] = await Promise.all([
    apiGet<ListResponse<MailRunResponse>>(`/mail/imports${apiListQuery(params, FILTERS)}`),
    apiGet<MailConnectionResponse>('/mail/connection'),
    getConnections(),
  ]);
  if (runs.kind === 'unreachable' || runs.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const activeRuns = connection.kind === 'ok' ? connection.data.reads.flatMap((read) => (read.activeRun ? [read.activeRun] : [])) : [];
  const status = params.filters.stato;
  const purpose = params.filters.scopo;

  return (
    <WorkPage
      section="posta"
      header={
        <PageHeader
          eyebrow="Giornata · posta in sola lettura"
          title="Letture della posta"
          meta={<MailTabs active="reads" />}
          actions={connection.kind === 'ok' ? <ReadButton activeRuns={activeRuns} /> : undefined}
        />
      }
    >
      <LiveTopics topics={['mail']} />
      <ConnectionBanner connections={connections} only={['mail']} />
      {activeRuns.length > 0 && (
        <Notice tone="info">
          {activeRuns.length === 1 ? 'Una lettura è' : 'Due letture sono'} in coda o in corso: la pagina si aggiorna da sola quando cambia qualcosa.
        </Notice>
      )}
      <div className="grid">
        {connection.kind === 'ok' ? (
          connection.data.reads.map((read) => (
            <Card key={read.purpose} title={MAIL_PURPOSE[read.purpose].label} className="span-6">
              <ReadStatus read={read} connection={connection.data} />
            </Card>
          ))
        ) : (
          <Card title="Stato delle letture" className="span-12">
            <Notice tone="error">Stato delle letture non disponibile: riprova più tardi.</Notice>
          </Card>
        )}

        <Card title="Come funziona" className="span-12">
          <p className="card-note">
            &quot;Leggi ora&quot; accoda soltanto: legge il worker, una pagina di messaggi alla volta, passando dal Governor e dal Tool Gateway, con
            i permessi concessi a ciascun agente. Una casella sola, in sola lettura: nessun messaggio viene inviato, spostato o cancellato. Le
            credenziali le conosce solo il worker: qui non compaiono, e nemmeno l&apos;indirizzo della casella.
          </p>
          <p className="card-note">{MISSED_READ_NOTE}</p>
          <WorkerQueueNote />
        </Card>

        <Card title="Registro delle letture" className="span-12">
          <div className="ui-toolbar">
            <FilterLinks
              label="Filtra per stato"
              items={[
                { label: 'Tutte', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !status },
                ...MAIL_RUN_STATUSES.map((value) => ({
                  label: MAIL_RUN_STATUS[value].label,
                  href: listHref(BASE, params, { filters: { stato: value } }),
                  active: status === value,
                })),
              ]}
            />
            <FilterLinks
              label="Filtra per lettura"
              items={[
                { label: 'Entrambe', href: listHref(BASE, params, { filters: { scopo: undefined } }), active: !purpose },
                ...MAIL_PURPOSES.map((value) => ({
                  label: MAIL_PURPOSE[value].label,
                  href: listHref(BASE, params, { filters: { scopo: value } }),
                  active: purpose === value,
                })),
              ]}
            />
          </div>
          {runs.kind === 'error' ? (
            <Notice tone="error">{runs.message}</Notice>
          ) : runs.data.items.length === 0 ? (
            <EmptyState icon={<MailIcon size={26} />} title={status || purpose ? 'Nessuna lettura con questi filtri' : 'Nessuna lettura'}>
              {status || purpose
                ? 'Togli i filtri per vedere tutte le letture.'
                : 'La posta non è ancora stata letta. Il registro si riempie a ogni lettura, manuale o pianificata.'}
            </EmptyState>
          ) : (
            <RunsBody runs={runs.data} params={params} />
          )}
        </Card>
      </div>
    </WorkPage>
  );
}

function RunsBody({ runs, params }: { runs: ListResponse<MailRunResponse>; params: ListParams }) {
  const summary = listPagination(BASE, params, runs.total, runs.items.length);
  return (
    <>
      <MailRunsTable runs={runs.items} caption="Registro delle letture" />
      <Pagination {...summary} />
    </>
  );
}
