import { AGENT_REPORT_STATUSES, type AgentReportListItem, type AgentReportPreflightResponse, type ListResponse } from '@iconweave/contracts';
import { ReportPreflight, ReportRequestButton, ReportsEmpty, ReportsTable } from '../../components/agent-reports';
import { AutoRefresh } from '../../components/auto-refresh';
import { Card, FilterLinks, Notice, PageHeader, Pagination } from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { isActiveReport, REPORT_STATUS, SYSTEM_REPORT_TASK } from '../../lib/agent-report-labels';
import { apiGet } from '../../lib/api-data';
import { apiListQuery, type FilterSpec, listHref, type ListParams, listPagination, readListParams, type SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';
import { requestSystemReport } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Rapporti · Iconweave OS' };

const BASE = '/rapporti';
const FILTERS: readonly FilterSpec[] = [{ param: 'stato', apiParam: 'status', values: AGENT_REPORT_STATUSES }];

export default async function ReportsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, FILTERS);
  params.q = '';
  const [reports, preflight] = await Promise.all([
    apiGet<ListResponse<AgentReportListItem>>(`/agent-reports${apiListQuery(params, FILTERS)}`),
    apiGet<AgentReportPreflightResponse>(`/agent-reports/preflight?taskKey=${SYSTEM_REPORT_TASK}`),
  ]);
  if (reports.kind === 'unreachable' || reports.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const status = params.filters.stato;
  // Si aggiorna finché un rapporto è in coda o in preparazione (anche uno mostrato nell'elenco).
  const refreshing =
    (preflight.kind === 'ok' && preflight.data.pending !== null) || (reports.kind === 'ok' && reports.data.items.some((report) => isActiveReport(report.status)));

  return (
    <WorkPage
      section="rapporti"
      header={<PageHeader eyebrow="Giornata · scritti dagli agenti, letti da te" title="Rapporti" />}
    >
      <AutoRefresh active={refreshing} />
      <div className="grid">
        <Card title="Rapporto tecnico del CTO" className="span-12">
          <p className="card-note">
            Il CTO riceve un riassunto dello stato del sistema (collegamenti, registro delle azioni, consensi, notifiche, modelli,
            scadenze) fatto solo di conteggi, stati e codici, e scrive un rapporto da leggere. Il rapporto non decide nulla: i
            controlli restano quelli deterministici del sistema.
          </p>
          {preflight.kind === 'ok' ? (
            <>
              <ReportPreflight preflight={preflight.data} />
              <div className="report-request">
                <ReportRequestButton preflight={preflight.data} action={requestSystemReport} />
              </div>
            </>
          ) : (
            <Notice tone="error">Non riesco a sapere ora chi scriverebbe il rapporto: riprova più tardi.</Notice>
          )}
          {refreshing && (
            <p className="card-note" role="status">
              La pagina si aggiorna da sola ogni pochi secondi finché un rapporto è in coda o in preparazione.
            </p>
          )}
        </Card>

        <Card title="Rapporti chiesti" className="span-12">
          <div className="ui-toolbar">
            <FilterLinks
              label="Filtra per stato"
              items={[
                { label: 'Tutti', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !status },
                ...AGENT_REPORT_STATUSES.map((value) => ({
                  label: REPORT_STATUS[value].label,
                  href: listHref(BASE, params, { filters: { stato: value } }),
                  active: status === value,
                })),
              ]}
            />
          </div>
          {reports.kind === 'error' ? (
            <Notice tone="error">{reports.message}</Notice>
          ) : reports.data.items.length === 0 ? (
            <ReportsEmpty filtered={Boolean(status)} />
          ) : (
            <ReportsBody reports={reports.data} params={params} />
          )}
        </Card>
      </div>
    </WorkPage>
  );
}

function ReportsBody({ reports, params }: { reports: ListResponse<AgentReportListItem>; params: ListParams }) {
  const summary = listPagination(BASE, params, reports.total, reports.items.length);
  return (
    <>
      <ReportsTable reports={reports.items} />
      <Pagination {...summary} />
    </>
  );
}
