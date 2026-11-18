import {
  AGENT_REPORT_STATUSES,
  AGENT_REPORT_TASK_KEYS,
  type AgentReportListItem,
  type AgentReportPreflightResponse,
  type AgentReportTaskKey,
  type ListResponse,
} from '@iconweave/contracts';
import { ReportPreflight, ReportRequestButton, ReportsEmpty, ReportsTable } from '../../components/agent-reports';
import { AutoRefresh } from '../../components/auto-refresh';
import { Card, FilterLinks, Notice, PageHeader, Pagination } from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { isActiveReport, REPORT_STATUS, REPORT_TASK_ORDER, reportTask } from '../../lib/agent-report-labels';
import { apiGet, type ApiRead } from '../../lib/api-data';
import { apiListQuery, type FilterSpec, listHref, type ListParams, listPagination, readListParams, type SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';
import { requestBriefing, requestSystemReport } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Rapporti · Iconweave OS' };

const BASE = '/rapporti';
const FILTERS: readonly FilterSpec[] = [
  { param: 'compito', apiParam: 'taskKey', values: AGENT_REPORT_TASK_KEYS },
  { param: 'stato', apiParam: 'status', values: AGENT_REPORT_STATUSES },
];

/** Azione di richiesta di ogni compito: il compito è scritto nella Server Action, non arriva dal browser. */
const REQUEST_ACTIONS = { 'ceo.briefing': requestBriefing, 'cto.system_report': requestSystemReport } as const satisfies Record<AgentReportTaskKey, unknown>;

export default async function ReportsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, FILTERS);
  params.q = '';
  const [reports, ...preflights] = await Promise.all([
    apiGet<ListResponse<AgentReportListItem>>(`/agent-reports${apiListQuery(params, FILTERS)}`),
    ...REPORT_TASK_ORDER.map((taskKey) => apiGet<AgentReportPreflightResponse>(`/agent-reports/preflight?taskKey=${encodeURIComponent(taskKey)}`)),
  ]);
  if (reports.kind === 'unreachable' || reports.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const status = params.filters.stato;
  const task = params.filters.compito;
  // Si aggiorna finché un rapporto è in coda o in preparazione (anche uno mostrato nell'elenco).
  const refreshing =
    preflights.some((preflight) => preflight.kind === 'ok' && preflight.data.pending !== null) ||
    (reports.kind === 'ok' && reports.data.items.some((report) => isActiveReport(report.status)));

  return (
    <WorkPage
      section="rapporti"
      header={<PageHeader eyebrow="Giornata · scritti dagli agenti, letti da te" title="Rapporti" />}
    >
      <AutoRefresh active={refreshing} />
      <div className="grid">
        {REPORT_TASK_ORDER.map((taskKey, index) => (
          <TaskCard key={taskKey} taskKey={taskKey} preflight={preflights[index]} />
        ))}
        {refreshing && (
          <p className="card-note span-12" role="status">
            La pagina si aggiorna da sola ogni pochi secondi finché un rapporto è in coda o in preparazione.
          </p>
        )}

        <Card title="Rapporti chiesti" className="span-12">
          <div className="ui-toolbar">
            <FilterLinks
              label="Filtra per rapporto"
              items={[
                { label: 'Tutti', href: listHref(BASE, params, { filters: { compito: undefined } }), active: !task },
                ...REPORT_TASK_ORDER.map((value) => ({
                  label: reportTask(value).title,
                  href: listHref(BASE, params, { filters: { compito: value } }),
                  active: task === value,
                })),
              ]}
            />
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
            <ReportsEmpty filtered={Boolean(status) || Boolean(task)} />
          ) : (
            <ReportsBody reports={reports.data} params={params} />
          )}
        </Card>
      </div>
    </WorkPage>
  );
}

/** Scheda di un compito: che cosa fa, chi lo scriverebbe e dove, che cosa parte, quanto costa, e il suo pulsante. */
function TaskCard({ taskKey, preflight }: { taskKey: AgentReportTaskKey; preflight: ApiRead<AgentReportPreflightResponse> | undefined }) {
  const task = reportTask(taskKey);
  return (
    <Card title={task.title} className="span-12">
      <p className="card-note">{task.intro}</p>
      {preflight?.kind === 'ok' ? (
        <>
          <ReportPreflight preflight={preflight.data} />
          <div className="report-request">
            <ReportRequestButton preflight={preflight.data} action={REQUEST_ACTIONS[taskKey]} />
          </div>
        </>
      ) : (
        <Notice tone="error">Non riesco a sapere ora chi scriverebbe {task.the}: riprova più tardi.</Notice>
      )}
    </Card>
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
