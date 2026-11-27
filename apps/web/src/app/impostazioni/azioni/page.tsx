import { ACTION_EFFECTS, type ActionResponse, type ListResponse, RISK_LEVELS } from '@iconweave/contracts';
import { ACTIONS_BASE, ActionsTable } from '../../../components/actions';
import { FilterForm, type FilterField } from '../../../components/governance';
import { NoteIcon } from '../../../components/icons';
import { Card, EmptyState, Notice, Pagination } from '../../../components/ui';
import { ACTION_EFFECT, ACTION_STATE, ACTION_STATE_ORDER } from '../../../lib/action-labels';
import { actionApiQuery, hasActionFilters, readActionParams } from '../../../lib/action-params';
import { apiGet } from '../../../lib/api-data';
import { countLabel } from '../../../lib/format';
import { getAgents } from '../../../lib/governance-data';
import { LEVEL, OPERATIONS } from '../../../lib/governance-labels';
import { clearedHref, keepFields, listPagination, type SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { SettingsFrame } from '../settings-frame';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Azioni · Iconweave OS' };

const BASE = ACTIONS_BASE;

export default async function ActionsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readActionParams(await searchParams);
  const [result, agents] = await Promise.all([apiGet<ListResponse<ActionResponse>>(`/actions${actionApiQuery(params)}`), getAgents()]);
  if (result.kind === 'unreachable' || result.kind === 'not-found' || agents.kind === 'unreachable') {
    return <ServiceUnavailable retryHref={BASE} />;
  }
  const filtered = hasActionFilters(params);
  const { filters } = params;
  const agentKeys = agents.kind === 'ok' ? agents.data.items.map((agent) => agent.key) : [];
  const operationTypes = OPERATIONS.map((operation) => operation.type);
  const fields: FilterField[] = [
    {
      name: 'stato',
      label: 'Stato',
      allLabel: 'Tutti gli stati',
      value: filters.stato ?? '',
      options: ACTION_STATE_ORDER.map((state) => ({ value: state, label: ACTION_STATE[state].label })),
    },
    {
      name: 'operazione',
      label: 'Operazione',
      allLabel: 'Tutte le operazioni',
      value: filters.operazione ?? '',
      options: [
        ...OPERATIONS.map((operation) => ({ value: operation.type, label: operation.label })),
        // un tipo tolto dal registro, arrivato dall'indirizzo, resta scelto con il suo codice
        ...(filters.operazione && !operationTypes.includes(filters.operazione) ? [{ value: filters.operazione, label: filters.operazione }] : []),
      ],
    },
    {
      name: 'agente',
      label: 'Agente',
      allLabel: 'Tutti gli agenti',
      value: filters.agente ?? '',
      options: [...new Set([...agentKeys, ...(filters.agente ? [filters.agente] : [])])].map((key) => ({ value: key, label: key })),
    },
    {
      name: 'livello',
      label: 'Livello',
      allLabel: 'Tutti i livelli',
      value: filters.livello ?? '',
      options: RISK_LEVELS.map((level) => ({ value: level, label: `${level} · ${LEVEL[level].name}` })),
    },
    {
      name: 'tipo',
      label: 'Lettura o effetto',
      allLabel: 'Letture ed effetti',
      value: filters.tipo ?? '',
      options: ACTION_EFFECTS.map((effect) => ({ value: effect, label: ACTION_EFFECT[effect] })),
    },
    { name: 'dal', label: 'Dal giorno', value: filters.dal ?? '', allLabel: '', options: [], type: 'date' },
    { name: 'al', label: 'Al giorno', value: filters.al ?? '', allLabel: '', options: [], type: 'date' },
  ];

  return (
    <SettingsFrame
      tab="azioni"
      title="Azioni"
      meta={result.kind === 'ok' ? <span>{countLabel(result.data.total, 'azione', 'azioni')}{filtered ? ' con i filtri scelti' : ''}</span> : undefined}
    >
      <Notice tone="info">
        Ogni azione di un agente come un’unica storia, dalla richiesta all’esito: la decisione del Governor, il consenso se serviva, la
        prenotazione nel registro, la chiamata al servizio e l’eventuale riconciliazione. Da qui non si crea, non si modifica e non si
        riesegue nulla. Le azioni con esito incerto stanno in cima; quelle da oltre 24 ore sono segnate in rosso.
      </Notice>
      <Card title="Tutte le azioni">
        <div className="ui-toolbar">
          <FilterForm action={BASE} fields={fields} resetHref={clearedHref(BASE, params)} active={filtered} label="Filtri delle azioni" keep={keepFields(params)} />
        </div>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          <EmptyState icon={<NoteIcon size={26} />} title={filtered ? 'Nessuna azione con questi filtri' : 'Nessuna azione registrata'}>
            {filtered ? 'Prova a togliere qualche filtro.' : 'Le azioni compariranno quando un agente avrà chiesto di fare qualcosa tramite il Tool Gateway.'}
          </EmptyState>
        ) : (
          <>
            <ActionsTable items={result.data.items} caption="Azioni degli agenti: prima le incerte, poi dalla più recente" />
            <Pagination {...listPagination(BASE, params, result.data.total, result.data.items.length)} />
          </>
        )}
      </Card>
    </SettingsFrame>
  );
}
