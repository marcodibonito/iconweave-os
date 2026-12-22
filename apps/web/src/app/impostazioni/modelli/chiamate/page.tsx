import { type ListResponse, MODEL_AGENT_KEY_VALUES, MODEL_CALL_ATTRIBUTION_KINDS, MODEL_CALL_OUTCOME_FILTERS, type ModelCallResponse, type ModelTaskResponse } from '@iconweave/contracts';
import { FilterForm } from '../../../../components/governance';
import { SparkIcon } from '../../../../components/icons';
import { ModelCallsTable, ModelsNav } from '../../../../components/models';
import { Card, EmptyState, Notice, Pagination } from '../../../../components/ui';
import { apiGet } from '../../../../lib/api-data';
import { apiListQuery, clearedHref, keepFields, type ListParams, listPagination, readListParams, type SearchParams } from '../../../../lib/list-params';
import { agentText, CALL_OUTCOME } from '../../../../lib/model-labels';
import { CALL_ATTRIBUTION_FILTER_TEXT } from '../../../../lib/model-call-attribution-labels';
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
          registrano. «Attribuita a» dice il rapporto o il confronto a cui la chiamata appartiene dalla partenza; «Nessuno» è un
          costo che non appartiene a nessun compito. «Interrotta» è una chiamata chiusa dal sistema perché il lavoro a cui
          apparteneva si è fermato durante la chiamata: non è stata ripetuta e le si addebita tutta la prenotazione.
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
            { name: 'esito', label: 'Esito', allLabel: 'Tutti gli esiti', value: params.filters.esito ?? '', options: MODEL_CALL_OUTCOME_FILTERS.map((value) => ({ value, label: CALL_OUTCOME[value].label })) },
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
            {
              name: 'attribuzione',
              label: 'Attribuita a',
              allLabel: 'Tutte',
              value: params.filters.attribuzione ?? '',
              options: MODEL_CALL_ATTRIBUTION_KINDS.map((value) => ({ value, label: CALL_ATTRIBUTION_FILTER_TEXT[value] })),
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
      <ModelCallsTable rows={data.items} taskLabels={taskLabels} />
      <Pagination {...summary} />
    </>
  );
}
