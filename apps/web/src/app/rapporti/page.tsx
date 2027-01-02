import {
  AGENT_REPORT_STATUSES,
  AGENT_REPORT_TASK_KEYS,
  type AgentReportListItem,
  type AgentReportPreflightResponse,
  type AgentReportSchedulePreviewResponse,
  type AgentReportScheduleResponse,
  type AgentReportSchedulesResponse,
  AGENT_REPORT_ORIGINS,
  type ListResponse,
  type SchedulableReportTaskKey,
} from '@iconweave/contracts';
import { ReportsEmpty, ReportsTable } from '../../components/agent-reports';
import { LiveTopics } from '../../components/live-updates';
import { ReportSchedulePanel } from '../../components/report-schedules';
import { ReportTaskCard } from '../../components/report-task-card';
import Link from 'next/link';
import { buttonClass, Card, FilterLinks, Notice, PageHeader, Pagination } from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { isActiveReport, REPORT_FILTER_ORDER, REPORT_STATUS, REPORT_TASK_ORDER, reportTask } from '../../lib/agent-report-labels';
import { apiGet } from '../../lib/api-data';
import { type CardRead, readOpenTaskParam, REPORT_TASK_CARD_PARAM, taskCardOpen } from '../../lib/report-task-card';
import { apiListQuery, type FilterSpec, listHref, type ListParams, listPagination, readListParams, type SearchParams } from '../../lib/list-params';
import {
  ORIGIN_FILTER,
  previewApiPath,
  readSchedulePreview,
  readScheduleOutcome,
  REPORT_ORIGIN,
  SCHEDULE_OUTCOMES,
} from '../../lib/report-schedule-labels';
import { AGENT_COSTS_HREF, MANUAL_BASELINE_HREF, VERDICT_FILTER, VERDICT_FILTER_LABEL } from '../../lib/agent-cost-labels';
import { CLAIM_REVIEWS_HREF } from '../../lib/ceo-claims-labels';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';
import {
  requestBriefing,
  requestEveningReport,
  requestTaskPlanning,
  requestSystemReport,
  requestWeeklyReview,
  saveBriefingSchedule,
  saveEveningReportSchedule,
  saveTaskPlanningSchedule,
  saveSystemReportSchedule,
  saveWeeklyReviewSchedule,
} from './actions';
import { WorkerQueueNote } from '../../components/worker-status';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Rapporti · Iconweave OS' };

const BASE = '/rapporti';
const FILTERS: readonly FilterSpec[] = [
  { param: 'compito', apiParam: 'taskKey', values: AGENT_REPORT_TASK_KEYS },
  { param: 'stato', apiParam: 'status', values: AGENT_REPORT_STATUSES },
  ORIGIN_FILTER,
  VERDICT_FILTER,
];

/**
 * Azione di richiesta di ogni compito con una scheda qui: il compito è scritto nella Server Action, non arriva dal browser.
 * La qualificazione di un lead si chiede dalla scheda del lead (`/crm/lead/{id}`).
 */
const REQUEST_ACTIONS = {
  'ceo.briefing': requestBriefing,
  'ceo.task_planning': requestTaskPlanning,
  'ceo.evening_report': requestEveningReport,
  'cto.system_report': requestSystemReport,
  'rnd.weekly_review': requestWeeklyReview,
} as const satisfies Record<
  SchedulableReportTaskKey,
  unknown
>;

/** Salvataggio della pianificazione di ogni compito, con il compito scritto nella Server Action. */
const SCHEDULE_ACTIONS = {
  'ceo.briefing': saveBriefingSchedule,
  'ceo.task_planning': saveTaskPlanningSchedule,
  'ceo.evening_report': saveEveningReportSchedule,
  'cto.system_report': saveSystemReportSchedule,
  'rnd.weekly_review': saveWeeklyReviewSchedule,
} as const satisfies Record<
  SchedulableReportTaskKey,
  unknown
>;

export default async function ReportsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  const params = readListParams(search, FILTERS);
  params.q = '';
  const outcome = readScheduleOutcome(search.esito);
  const previewRequest = readSchedulePreview(search);
  const openTaskKey = readOpenTaskParam(search[REPORT_TASK_CARD_PARAM]);
  const [reports, schedules, preview, ...preflights] = await Promise.all([
    apiGet<ListResponse<AgentReportListItem>>(`/agent-reports${apiListQuery(params, FILTERS)}`),
    apiGet<AgentReportSchedulesResponse>('/agent-reports/schedules'),
    previewRequest.kind === 'ok'
      ? apiGet<AgentReportSchedulePreviewResponse>(previewApiPath(previewRequest.taskKey, previewRequest.time, previewRequest.weekdays))
      : Promise.resolve(null),
    ...REPORT_TASK_ORDER.map((taskKey) => apiGet<AgentReportPreflightResponse>(`/agent-reports/preflight?taskKey=${encodeURIComponent(taskKey)}`)),
  ]);
  if (reports.kind === 'unreachable' || reports.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const status = params.filters.stato;
  const task = params.filters.compito;
  const origin = params.filters.origine;
  const verdict = params.filters.giudizio;
  const previewFor = (taskKey: SchedulableReportTaskKey): { data: AgentReportSchedulePreviewResponse | null; error: string | null } => {
    if (previewRequest.kind === 'none' || previewRequest.taskKey !== taskKey) return { data: null, error: null };
    if (previewRequest.kind === 'invalid') return { data: null, error: previewRequest.message };
    if (preview?.kind === 'ok') return { data: preview.data, error: null };
    return { data: null, error: 'Non riesco a calcolare adesso la prossima esecuzione e la stima: riprova più tardi.' };
  };
  // Si aggiorna finché un rapporto è in coda o in preparazione (anche uno mostrato nell'elenco).
  const refreshing =
    preflights.some((preflight) => preflight.kind === 'ok' && preflight.data.pending !== null) ||
    (reports.kind === 'ok' && reports.data.items.some((report) => isActiveReport(report.status)));

  return (
    <WorkPage
      section="rapporti"
      header={
        <PageHeader
          eyebrow="Giornata · scritti dagli agenti, letti da te"
          title="Rapporti"
          actions={
            <>
              <Link href={AGENT_COSTS_HREF} className={buttonClass('secondary', 'sm')}>
                Costo degli agenti
              </Link>
              <Link href={CLAIM_REVIEWS_HREF} className={buttonClass('secondary', 'sm')}>
                Riscontri del CEO
              </Link>
              <Link href={MANUAL_BASELINE_HREF} className={buttonClass('ghost', 'sm')}>
                Riferimento manuale
              </Link>
            </>
          }
        />
      }
    >
      <LiveTopics topics={['reports']} />
      <div className="grid">
        {outcome && (
          <div className="span-12">
            <Notice tone={SCHEDULE_OUTCOMES[outcome].tone}>{SCHEDULE_OUTCOMES[outcome].text}</Notice>
          </div>
        )}
        <WorkerQueueNote className="span-12" />
        {REPORT_TASK_ORDER.map((taskKey, index) => {
          const found = schedules.kind === 'ok' ? schedules.data.items.find((item) => item.taskKey === taskKey) : undefined;
          const schedule: CardRead<AgentReportScheduleResponse> = found ? { kind: 'ok', data: found } : { kind: 'failed' };
          const read = preflights[index];
          const preflight: CardRead<AgentReportPreflightResponse> = read?.kind === 'ok' ? { kind: 'ok', data: read.data } : { kind: 'failed' };
          const own = previewFor(taskKey);
          const open = taskCardOpen({
            taskKey,
            preflight,
            schedule,
            previewTaskKey: previewRequest.kind === 'none' ? null : previewRequest.taskKey,
            openTaskKey,
          });
          return (
            <ReportTaskCard key={taskKey} taskKey={taskKey} preflight={preflight} schedule={schedule} open={open} action={REQUEST_ACTIONS[taskKey]}>
              {schedule.kind === 'ok' ? (
                <ReportSchedulePanel
                  schedule={schedule.data}
                  preflight={preflight.kind === 'ok' ? preflight.data : null}
                  preview={own.data}
                  previewError={own.error}
                  action={SCHEDULE_ACTIONS[taskKey]}
                />
              ) : (
                <Notice tone="error">Non riesco a leggere ora la pianificazione: riprova più tardi.</Notice>
              )}
            </ReportTaskCard>
          );
        })}
        {refreshing && (
          <p className="card-note span-12" role="status">
            La pagina si aggiorna da sola, appena cambia qualcosa, finché un rapporto è in coda o in preparazione.
          </p>
        )}

        <Card title="Rapporti" className="span-12">
          <div className="ui-toolbar">
            <FilterLinks
              label="Filtra per rapporto"
              items={[
                { label: 'Tutti', href: listHref(BASE, params, { filters: { compito: undefined } }), active: !task },
                ...REPORT_FILTER_ORDER.map((value) => ({
                  label: reportTask(value).title,
                  href: listHref(BASE, params, { filters: { compito: value } }),
                  active: task === value,
                })),
              ]}
            />
            <FilterLinks
              label="Filtra per origine"
              items={[
                { label: 'Tutti', href: listHref(BASE, params, { filters: { origine: undefined } }), active: !origin },
                ...AGENT_REPORT_ORIGINS.map((value) => ({
                  label: REPORT_ORIGIN[value].label,
                  href: listHref(BASE, params, { filters: { origine: value } }),
                  active: origin === value,
                })),
              ]}
            />
            <FilterLinks
              label="Filtra per giudizio"
              items={[
                { label: 'Tutti', href: listHref(BASE, params, { filters: { giudizio: undefined } }), active: !verdict },
                ...VERDICT_FILTER.values.map((value) => ({
                  label: VERDICT_FILTER_LABEL[value as keyof typeof VERDICT_FILTER_LABEL],
                  href: listHref(BASE, params, { filters: { giudizio: value } }),
                  active: verdict === value,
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
            <ReportsEmpty filtered={Boolean(status) || Boolean(task) || Boolean(origin) || Boolean(verdict)} />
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
