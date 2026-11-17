import {
  type ListResponse,
  MODEL_EFFORT_VALUES,
  type ModelAgentAssignmentResponse,
  type ModelAssignmentsResponse,
  type ModelCatalogEntryResponse,
  type ModelConnectionResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import type { Option } from '../../../components/form';
import { ModelAssignmentForm } from '../../../components/model-assignment-form';
import { AgentForcedBand, AgentTasksTable, ModelConnections, ModelOverrideBands, ModelsIntro, ModelsNav, ModelStopBand } from '../../../components/models';
import { Card, DataList, Notice, Pill } from '../../../components/ui';
import { apiGet } from '../../../lib/api-data';
import { formatDateTime } from '../../../lib/format';
import { LOOKUP_LIMIT, type SearchParams } from '../../../lib/list-params';
import { AUTHOR_TEXT, EFFORT_TEXT, entryName, regionText, ROUTE_TEXT } from '../../../lib/model-labels';
import { ASSIGNMENT_OUTCOMES, readOutcome } from '../../../lib/model-forms';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { SettingsFrame } from '../settings-frame';
import { saveModelAssignment } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Modelli · Impostazioni · Iconweave OS' };

const BASE = '/impostazioni/modelli';

const EFFORT_OPTIONS: Option[] = MODEL_EFFORT_VALUES.map((value) => ({ value, label: EFFORT_TEXT[value] }));

export default async function ModelsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  const [assignments, catalog, connection] = await Promise.all([
    apiGet<ModelAssignmentsResponse>('/models/assignments'),
    apiGet<ListResponse<ModelCatalogEntryResponse>>(`/models/catalog?limit=${LOOKUP_LIMIT}`),
    apiGet<ModelConnectionResponse>('/models/connection'),
  ]);
  if (assignments.kind === 'unreachable' || assignments.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const outcome = readOutcome(ASSIGNMENT_OUTCOMES, search.esito);
  const data = assignments.kind === 'ok' ? assignments.data : null;

  return (
    <SettingsFrame
      tab="modelli"
      title="Modelli degli agenti"
      meta={
        data ? (
          <>
            {data.forcedActive > 0 && <Pill tone="orange">{data.forcedActive === 1 ? '1 forzatura attiva' : `${data.forcedActive} forzature attive`}</Pill>}
            <span>Un modello per agente, scelto da te</span>
          </>
        ) : undefined
      }
    >
      <ModelsNav active="agenti" />
      {outcome && <Notice tone={ASSIGNMENT_OUTCOMES[outcome].tone}>{ASSIGNMENT_OUTCOMES[outcome].text}</Notice>}
      <ModelsIntro />
      {data === null ? (
        <Notice tone="error">{assignments.kind === 'error' ? assignments.message : 'Assegnazioni non disponibili.'}</Notice>
      ) : (
        <>
          {data.emergencyStopActive && <ModelStopBand />}
          <ModelOverrideBands assignments={data} />
          <div className="grid">
            {data.items.map((item) => (
              <AgentCard key={item.agent.key} item={item} catalog={catalog.kind === 'ok' ? catalog.data.items : null} catalogError={catalog.kind === 'error' ? catalog.message : null} />
            ))}
          </div>
        </>
      )}
      <div className="grid">
        <Card title="Collegamenti ai modelli" className="span-12">
          {connection.kind === 'ok' ? (
            <ModelConnections connection={connection.data} />
          ) : (
            <Notice tone="error">{connection.kind === 'error' ? connection.message : 'Stato dei collegamenti non disponibile.'}</Notice>
          )}
        </Card>
      </div>
    </SettingsFrame>
  );
}

/** Voci da scegliere: le attive, più quelle disattivate che l'agente usa ancora (segnate), così il modulo le mostra. */
function entryOptions(catalog: readonly ModelCatalogEntryResponse[], item: ModelAgentAssignmentResponse): Option[] {
  const inUse = new Set([item.current?.primary.id, item.current?.fallback?.id].filter((id): id is string => id !== undefined));
  return catalog
    .filter((entry) => entry.active || inUse.has(entry.id))
    .map((entry) => ({
      value: entry.id,
      label: `${entry.label} · ${ROUTE_TEXT[entry.route]} · ${regionText(entry.region)}${entry.active ? '' : ' (disattivata)'}`,
    }));
}

function AgentCard({
  item,
  catalog,
  catalogError,
}: {
  item: ModelAgentAssignmentResponse;
  catalog: readonly ModelCatalogEntryResponse[] | null;
  catalogError: string | null;
}) {
  const current = item.current;
  const options = catalog ? entryOptions(catalog, item) : [];
  return (
    <Card
      title={item.agent.name}
      className="span-12 model-agent"
      action={item.agent.active ? undefined : <Pill tone="neutral">Agente disattivato</Pill>}
    >
      <span id={`agente-${item.agent.key}`} className="model-anchor" />
      <AgentForcedBand item={item} />
      <DataList
        items={[
          { label: 'Modello principale', value: current ? `${entryName(current.primary)} (${ROUTE_TEXT[current.primary.route]})` : 'Nessuno: le chiamate sarebbero negate' },
          {
            label: 'Modello di riserva',
            value: current ? (current.fallback ? `${entryName(current.fallback)} (${ROUTE_TEXT[current.fallback.route]})` : 'Nessuna riserva') : '—',
          },
          { label: 'Livello di ragionamento', value: current ? EFFORT_TEXT[current.effort] : '—' },
          {
            label: 'Versione',
            value: current ? (
              <>
                {current.version}, salvata da {AUTHOR_TEXT.toLowerCase()} il {formatDateTime(current.createdAt)} ·{' '}
                <Link href={`${BASE}/${item.agent.key}`}>Storia delle versioni</Link>
              </>
            ) : (
              'Nessuna: non hai ancora scelto un modello per questo agente'
            ),
          },
        ]}
      />
      <h3 className="model-subtitle">Compiti</h3>
      <AgentTasksTable item={item} />
      <h3 className="model-subtitle">Cambia modello</h3>
      {catalog === null ? (
        <Notice tone="error">{catalogError ?? 'Catalogo non disponibile: senza le voci il modello non si può cambiare.'}</Notice>
      ) : options.length === 0 ? (
        <p className="card-note">
          Il catalogo non ha voci attive: <Link href={`${BASE}/catalogo`}>aggiungine una nel catalogo</Link>, poi torna qui.
        </p>
      ) : (
        <ModelAssignmentForm
          key={item.version}
          agentName={item.agent.name}
          version={item.version}
          primaryId={current?.primary.id ?? null}
          fallbackId={current?.fallback?.id ?? null}
          effort={current?.effort ?? null}
          entries={options}
          efforts={EFFORT_OPTIONS}
          action={saveModelAssignment.bind(null, item.agent.key)}
        />
      )}
    </Card>
  );
}
