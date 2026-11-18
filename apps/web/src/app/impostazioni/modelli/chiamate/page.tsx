import { type ListResponse, MODEL_AGENT_KEY_VALUES, MODEL_CALL_STATUSES, type ModelCallResponse, type ModelTaskResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { FilterForm } from '../../../../components/governance';
import { SparkIcon } from '../../../../components/icons';
import { CallStatusPill, ModelsNav } from '../../../../components/models';
import { Card, DataTable, EmptyState, Notice, Pagination, Pill } from '../../../../components/ui';
import { apiGet } from '../../../../lib/api-data';
import { formatDateTime } from '../../../../lib/format';
import { apiListQuery, clearedHref, keepFields, type ListParams, listPagination, readListParams, type SearchParams } from '../../../../lib/list-params';
import { agentText, CALL_STATUS, denyText, regionText } from '../../../../lib/model-labels';
import { callEurText } from '../../../../lib/model-budget-labels';
import { comparisonTaskText } from '../../../../lib/model-comparison-labels';
import { CALL_FILTERS } from '../../../../lib/model-forms';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { SettingsFrame } from '../../settings-frame';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Registro delle chiamate ai modelli · Impostazioni · Iconweave OS' };

const BASE = '/impostazioni/modelli/chiamate';

export default async function ModelCallsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, CALL_FILTERS);
  params.q = '';
  const [calls, tasks] = await Promise.all([
    apiGet<ListResponse<ModelCallResponse>>(`/models/calls${apiListQuery(params, CALL_FILTERS)}`),
    apiGet<ListResponse<ModelTaskResponse>>('/models/tasks'),
  ]);
  if (calls.kind === 'unreachable' || calls.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const taskLabels: Record<string, string> = Object.fromEntries((tasks.kind === 'ok' ? tasks.data.items : []).map((task) => [task.key, task.label]));
  const filtered = Object.keys(params.filters).length > 0;
  const keep = keepFields(params);

  return (
    <SettingsFrame tab="modelli" title="Registro delle chiamate ai modelli" back={{ href: '/impostazioni/modelli', label: 'Modelli degli agenti' }}>
      <ModelsNav active="chiamate" />
      <Card title="Chiamate" className="span-12">
        <p className="card-note">
          Ogni chiamata a un modello, anche quella negata prima di partire, lascia qui una riga: agente, compito, voce, regione, esito,
          token e costo stimato dai prezzi del catalogo (non la fattura del fornitore). Il testo inviato e quello ricevuto non si
          registrano.
        </p>
        <FilterForm
          action={BASE}
          label="Filtri delle chiamate"
          active={filtered}
          resetHref={clearedHref(BASE, params)}
          keep={keep}
          fields={[
            { name: 'agente', label: 'Agente', allLabel: 'Tutti gli agenti', value: params.filters.agente ?? '', options: MODEL_AGENT_KEY_VALUES.map((value) => ({ value, label: agentText(value) })) },
            {
              name: 'compito',
              label: 'Compito',
              allLabel: 'Tutti i compiti',
              value: params.filters.compito ?? '',
              options: Object.entries(taskLabels).map(([value, label]) => ({ value, label })),
            },
            { name: 'esito', label: 'Esito', allLabel: 'Tutti gli esiti', value: params.filters.esito ?? '', options: MODEL_CALL_STATUSES.map((value) => ({ value, label: CALL_STATUS[value].label })) },
            {
              name: 'forzate',
              label: 'Forzate',
              allLabel: 'Forzate e non',
              value: params.filters.forzate ?? '',
              options: [
                { value: 'true', label: 'Solo forzate' },
                { value: 'false', label: 'Solo non forzate' },
              ],
            },
          ]}
        />
        {calls.kind === 'error' ? (
          <Notice tone="error">{calls.message}</Notice>
        ) : calls.data.items.length === 0 ? (
          <EmptyState icon={<SparkIcon size={26} />} title={filtered ? 'Nessuna chiamata con questi filtri' : 'Nessuna chiamata finora'}>
            {filtered
              ? 'Togli i filtri per vederle tutte.'
              : 'È normale: oggi nessun agente chiama ancora un modello. Quando un lavoro lo farà, ogni chiamata comparirà qui.'}
          </EmptyState>
        ) : (
          <CallsBody data={calls.data} params={params} taskLabels={taskLabels} />
        )}
      </Card>
    </SettingsFrame>
  );
}

function CallsBody({ data, params, taskLabels }: { data: ListResponse<ModelCallResponse>; params: ListParams; taskLabels: Readonly<Record<string, string>> }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <DataTable
        rows={data.items}
        rowKey={(row) => row.id}
        caption="Chiamate ai modelli, dalla più recente"
        columns={[
          { header: 'Quando', primary: true, cell: (row) => <Link href={`${BASE}/${row.id}`}>{formatDateTime(row.startedAt)}</Link> },
          { header: 'Agente', cell: (row) => agentText(row.agentKey) },
          { header: 'Compito', cell: (row) => taskLabels[row.taskKey] ?? comparisonTaskText(row.taskKey) ?? row.taskKey },
          {
            header: 'Voce',
            cell: (row) => (row.entry ? `${row.entry.label} · ${regionText(row.region)}${row.attempt === 2 ? ' (riserva)' : ''}` : '—'),
          },
          {
            header: 'Esito',
            cell: (row) => (
              <span className="model-candidate">
                <span>
                  <CallStatusPill status={row.status} /> {row.forced && <Pill tone="orange">Forzata</Pill>}
                </span>
                {row.denyCode && <span className="gov-when-kind">Negata perché {denyText(row.denyCode)}</span>}
              </span>
            ),
          },
          { header: 'Costo stimato', numeric: true, cell: (row) => (row.estimatedCost === null ? '—' : `${row.estimatedCost.replace('.', ',')} ${row.currency ?? ''}`.trim()) },
          { header: 'Sul tetto (euro)', numeric: true, cell: (row) => callEurText(row) },
        ]}
      />
      <Pagination {...summary} />
    </>
  );
}
