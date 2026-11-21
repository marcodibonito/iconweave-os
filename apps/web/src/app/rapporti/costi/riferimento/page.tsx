// Riferimento manuale per compito: quanto tempo serve a una persona per lo stesso risultato di un rapporto, con il costo
// orario facoltativo, il campione e il motivo; versioni in sola aggiunta (audit) dichiarate dal proprietario, nessun
// valore proposto. La storia del compito scelto (`?compito=`) segue la regola comune degli elenchi.
import {
  AGENT_REPORT_TASK_KEYS,
  type AgentReportTaskKey,
  type ListResponse,
  type ManualBaselinesResponse,
  type ManualBaselineVersionResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { ManualBaselineForm } from '../../../../components/agent-cost-forms';
import { SparkIcon } from '../../../../components/icons';
import { Card, DataList, EmptyState, FilterLinks, Notice, PageHeader, Pagination, Pill } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { AGENT_COSTS_HREF, BASELINE_OUTCOMES, durationMinutes, MANUAL_BASELINE_HREF, MANUAL_BASELINE_INTRO } from '../../../../lib/agent-cost-labels';
import { reportTask } from '../../../../lib/agent-report-labels';
import { apiGet } from '../../../../lib/api-data';
import { formatDateTime } from '../../../../lib/format';
import { apiListQuery, type FilterSpec, listHref, type ListParams, listPagination, readListParams, type SearchParams } from '../../../../lib/list-params';
import { eurText } from '../../../../lib/model-budget-labels';
import { readOutcome } from '../../../../lib/model-forms';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { saveManualBaseline } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Riferimento manuale · Rapporti · Iconweave OS' };

const BASE = MANUAL_BASELINE_HREF;
const FILTERS: readonly FilterSpec[] = [{ param: 'compito', apiParam: 'taskKey', values: AGENT_REPORT_TASK_KEYS }];
const anchor = (taskKey: string) => `riferimento-${taskKey.replace('.', '-')}`;

export default async function ManualBaselinePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  const params = { ...readListParams(search, FILTERS), q: '' };
  const selected = (params.filters.compito ?? AGENT_REPORT_TASK_KEYS[0]) as AgentReportTaskKey;
  // Il compito è nel percorso dell'API, non nella domanda: la domanda porta solo pagina e quantità.
  const pageQuery = apiListQuery(params);
  const [baselines, versions] = await Promise.all([
    apiGet<ManualBaselinesResponse>('/agent-reports/manual-baselines'),
    apiGet<ListResponse<ManualBaselineVersionResponse>>(`/agent-reports/manual-baselines/${encodeURIComponent(selected)}/versions${pageQuery}`),
  ]);
  if (baselines.kind === 'unreachable' || baselines.kind === 'not-found') return <ServiceUnavailable retryHref={listHref(BASE, params)} />;
  const outcome = readOutcome(BASELINE_OUTCOMES, search.esito);

  return (
    <WorkPage
      section="rapporti"
      header={<PageHeader eyebrow="Giornata · Rapporti · Costo degli agenti" title="Riferimento manuale" back={{ href: AGENT_COSTS_HREF, label: 'Costo degli agenti' }} />}
    >
      {outcome && <Notice tone={BASELINE_OUTCOMES[outcome].tone}>{BASELINE_OUTCOMES[outcome].text}</Notice>}
      <p className="gov-uncertain model-intro">
        <strong>Che cosa fa questa pagina.</strong> {MANUAL_BASELINE_INTRO} Lo usano gli indicatori del{' '}
        <Link href={AGENT_COSTS_HREF}>costo degli agenti</Link>.
      </p>
      {baselines.kind === 'error' ? (
        <Notice tone="error">{baselines.message}</Notice>
      ) : (
        <div className="grid">
          {baselines.data.items.map((state) => {
            const task = reportTask(state.taskKey);
            const current = state.current;
            return (
              <Card
                key={state.taskKey}
                id={anchor(state.taskKey)}
                title={task.title}
                className="span-6"
                action={current ? <Pill tone="neutral">Versione {current.version}</Pill> : <Pill tone="warning">Non dichiarato</Pill>}
              >
                {current === null ? (
                  <p className="card-note">Nessun riferimento: gli indicatori di questo compito non confrontano il lavoro manuale.</p>
                ) : (
                  <DataList
                    items={[
                      { label: 'Per risultato', value: durationMinutes(current.minutesPerResult) },
                      { label: 'Costo orario', value: current.hourlyCost === null ? 'non dichiarato' : eurText(current.hourlyCost) },
                      { label: 'Campione', value: <span className="report-plain">{current.sample}</span> },
                      { label: 'Motivo', value: <span className="report-plain">{current.reason}</span> },
                      { label: 'Dichiarato il', value: formatDateTime(current.createdAt) },
                    ]}
                  />
                )}
                <ManualBaselineForm state={state} taskTitle={task.title} action={saveManualBaseline.bind(null, state.taskKey)} />
                <p className="card-note">
                  <Link href={`${listHref(BASE, params, { filters: { compito: state.taskKey } })}#storia`}>Storia di questo compito</Link>
                </p>
              </Card>
            );
          })}
        </div>
      )}
      <Card title={`Storia: ${reportTask(selected).title}`} id="storia">
        <div className="ui-toolbar">
          <FilterLinks
            label="Storia del compito"
            items={AGENT_REPORT_TASK_KEYS.map((taskKey) => ({
              label: reportTask(taskKey).title,
              href: listHref(BASE, params, { filters: { compito: taskKey } }),
              active: taskKey === selected,
            }))}
          />
        </div>
        {versions.kind !== 'ok' ? (
          <Notice tone="error">{versions.kind === 'error' ? versions.message : 'Storia non disponibile.'}</Notice>
        ) : versions.data.items.length === 0 ? (
          <EmptyState icon={<SparkIcon size={26} />} title="Nessuna versione">
            Il riferimento nasce quando lo dichiari; ogni cambio è una versione nuova, mai una modifica.
          </EmptyState>
        ) : (
          <VersionsBody data={versions.data} params={params} />
        )}
      </Card>
    </WorkPage>
  );
}

function VersionsBody({ data, params }: { data: ListResponse<ManualBaselineVersionResponse>; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <div className="ui-table-wrap ui-card-table">
        <table className="ui-table">
          <caption className="sr-only">Versioni del riferimento manuale, dalla più recente</caption>
          <thead>
            <tr>
              <th scope="col">Versione</th>
              <th scope="col">Per risultato</th>
              <th scope="col">Costo orario</th>
              <th scope="col">Campione</th>
              <th scope="col">Motivo</th>
              <th scope="col">Quando</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((version) => (
              <tr key={version.id}>
                <td data-label="Versione">{version.version}</td>
                <td data-label="Per risultato">{durationMinutes(version.minutesPerResult)}</td>
                <td data-label="Costo orario">{version.hourlyCost === null ? 'non dichiarato' : eurText(version.hourlyCost)}</td>
                <td data-label="Campione" className="report-plain">
                  {version.sample}
                </td>
                <td data-label="Motivo" className="report-plain">
                  {version.reason}
                </td>
                <td data-label="Quando">{formatDateTime(version.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination {...summary} />
    </>
  );
}
