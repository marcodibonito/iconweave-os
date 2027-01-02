import { type FicConnectionResponse, type FicWriteConnectionResponse, IMPORT_STATUSES, type ImportRunResponse, type ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { ConnectionBanner } from '../../../components/connections';
import { LiveTopics } from '../../../components/live-updates';
import { ContactReadsStatus } from '../../../components/fic-email';
import { FicWriteStatus } from '../../../components/fic-payments';
import { InvoiceIcon } from '../../../components/icons';
import { ConnectionStatus, ImportButton, ImportRunsTable, ImportStatusPill, importOutcomeText, InvoiceTabs } from '../../../components/invoices';
import { Card, DataList, EmptyState, FilterLinks, Notice, PageHeader, Pagination } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { getConnections } from '../../../lib/connection-data';
import { MISSED_READ_NOTE } from '../../../lib/data-age-labels';
import { formatDateTime } from '../../../lib/format';
import { IMPORT_STATUS, IMPORT_TRIGGER } from '../../../lib/invoice-labels';
import { apiListQuery, type FilterSpec, listHref, type ListParams, listPagination, readListParams, type SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { WorkerQueueNote } from '../../../components/worker-status';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Importazioni · Iconweave OS' };

const BASE = '/fatture/importazioni';
const FILTERS: readonly FilterSpec[] = [{ param: 'stato', apiParam: 'status', values: IMPORT_STATUSES }];

export default async function ImportsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, FILTERS);
  const [runs, connection, ficWrite, connections] = await Promise.all([
    apiGet<ListResponse<ImportRunResponse>>(`/imports${apiListQuery(params, FILTERS)}&source=fatture_in_cloud`),
    apiGet<FicConnectionResponse>('/imports/fatture-in-cloud/connection'),
    apiGet<FicWriteConnectionResponse>('/fic/write-connection'),
    getConnections(),
  ]);
  if (runs.kind === 'unreachable' || runs.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const activeRun = connection.kind === 'ok' ? connection.data.activeRun : null;
  const shown = activeRun ?? (connection.kind === 'ok' ? connection.data.lastRun : null);
  const status = params.filters.stato;

  return (
    <WorkPage
      section="fatture"
      header={
        <PageHeader
          eyebrow="Amministrazione · lette da Fatture in Cloud"
          title="Importazioni"
          meta={<InvoiceTabs active="imports" />}
          actions={connection.kind === 'ok' ? <ImportButton activeRun={activeRun} /> : undefined}
        />
      }
    >
      <LiveTopics topics={['imports', 'ledger']} />
      <ConnectionBanner connections={connections} only={['fatture_in_cloud', 'fic_write']} />
      <div className="grid">
        <Card title="Collegamento a Fatture in Cloud" className="span-7">
          {connection.kind === 'ok' ? (
            <ConnectionStatus connection={connection.data} />
          ) : (
            <Notice tone="error">Stato del collegamento non disponibile: riprova più tardi.</Notice>
          )}
          {connection.kind === 'ok' && <ContactReadsStatus connection={connection.data} />}
          <p className="card-note">
            &quot;Importa ora&quot; accoda soltanto: legge il worker, una pagina alla volta, passando dal Governor e dal Tool Gateway.
            Fatture e rate non si cancellano mai; i documenti che il servizio non restituisce più vengono segnalati.
          </p>
          <p className="card-note">{MISSED_READ_NOTE}</p>
          <WorkerQueueNote />
        </Card>

        <Card title={activeRun ? 'Importazione attiva' : 'Ultima importazione'} className="span-5">
          {connection.kind !== 'ok' ? (
            <p className="card-note">Non disponibile.</p>
          ) : shown ? (
            <RunSummary run={shown} />
          ) : (
            <EmptyState icon={<InvoiceIcon size={26} />} title="Nessuna importazione">
              Avvia la prima con &quot;Importa ora&quot;.
            </EmptyState>
          )}
          {activeRun && (
            <p className="card-note" role="status">
              La pagina si aggiorna da sola, appena cambia qualcosa, finché l&apos;importazione è {activeRun.status === 'queued' ? 'in coda' : 'in corso'}.
            </p>
          )}
        </Card>

        <Card title="Scrittura su Fatture in Cloud" className="span-12">
          <p className="card-note">
            Oltre alla lettura, il sistema sa registrare su Fatture in Cloud soltanto l&apos;incasso, il pagamento o lo storno di una rata, uno alla volta e
            solo dopo il tuo consenso sulla richiesta. Usa un token distinto da quello della lettura. Non esegue pagamenti e non emette documenti.
          </p>
          <FicWriteStatus connection={ficWrite.kind === 'ok' ? ficWrite.data : null} />
        </Card>

        <Card title="Registro delle importazioni" className="span-12">
          <div className="ui-toolbar">
            <FilterLinks
              label="Filtra per stato"
              items={[
                { label: 'Tutte', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !status },
                ...IMPORT_STATUSES.map((value) => ({
                  label: IMPORT_STATUS[value].label,
                  href: listHref(BASE, params, { filters: { stato: value } }),
                  active: status === value,
                })),
              ]}
            />
          </div>
          {runs.kind === 'error' ? (
            <Notice tone="error">{runs.message}</Notice>
          ) : runs.data.items.length === 0 ? (
            <EmptyState icon={<InvoiceIcon size={26} />} title={status ? 'Nessuna importazione con questo stato' : 'Nessuna importazione'}>
              {status ? 'Togli il filtro per vedere tutte le importazioni.' : 'Il registro si riempie a ogni importazione, manuale o pianificata.'}
            </EmptyState>
          ) : (
            <RunsBody runs={runs.data} params={params} />
          )}
        </Card>
      </div>
    </WorkPage>
  );
}

function RunsBody({ runs, params }: { runs: ListResponse<ImportRunResponse>; params: ListParams }) {
  const summary = listPagination(BASE, params, runs.total, runs.items.length);
  return (
    <>
      <ImportRunsTable runs={runs.items} caption="Registro delle importazioni" />
      <Pagination {...summary} />
    </>
  );
}

function RunSummary({ run }: { run: ImportRunResponse }) {
  return (
    <DataList
      items={[
        { label: 'Stato', value: <ImportStatusPill run={run} /> },
        { label: 'Origine', value: IMPORT_TRIGGER[run.trigger] },
        { label: 'Richiesta', value: formatDateTime(run.requestedAt) },
        { label: 'Iniziata', value: run.startedAt && formatDateTime(run.startedAt) },
        { label: 'Finita', value: run.finishedAt && formatDateTime(run.finishedAt) },
        { label: 'Esito', value: importOutcomeText(run) },
        {
          label: 'Dettaglio',
          value: (
            <Link href={`/fatture/importazioni/${encodeURIComponent(run.id)}`} className="ui-row-link">
              Apri l&apos;importazione
            </Link>
          ),
        },
      ]}
    />
  );
}
