import type { ListResponse, ModelAssignmentHistoryItem, ModelAssignmentsResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PlainText } from '../../../../components/approvals';
import { ClockIcon } from '../../../../components/icons';
import { AgentForcedBand, ModelsNav, OverrideStatusPill } from '../../../../components/models';
import { Card, DataTable, EmptyState, Notice, Pagination } from '../../../../components/ui';
import { apiGet } from '../../../../lib/api-data';
import { formatDateTime } from '../../../../lib/format';
import { apiListQuery, type ListParams, listPagination, readListParams, type SearchParams } from '../../../../lib/list-params';
import { agentText, AUTHOR_TEXT, EFFORT_TEXT, entryName } from '../../../../lib/model-labels';
import { isModelAgentKey } from '../../../../lib/model-forms';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { SettingsFrame } from '../../settings-frame';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Storia del modello di un agente · Impostazioni · Iconweave OS' };

export default async function ModelAgentHistoryPage({ params: route, searchParams }: { params: Promise<{ agente: string }>; searchParams: Promise<SearchParams> }) {
  const { agente } = await route;
  if (!isModelAgentKey(agente)) notFound();
  const BASE = `/impostazioni/modelli/${agente}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams);
  params.q = '';
  const [history, assignments] = await Promise.all([
    apiGet<ListResponse<ModelAssignmentHistoryItem>>(`/models/assignments/${agente}/history${apiListQuery(params)}`),
    apiGet<ModelAssignmentsResponse>('/models/assignments'),
  ]);
  if (history.kind === 'not-found') notFound();
  if (history.kind === 'unreachable') return <ServiceUnavailable retryHref={BASE} />;
  const item = assignments.kind === 'ok' ? assignments.data.items.find((candidate) => candidate.agent.key === agente) : undefined;
  const name = item?.agent.name ?? agentText(agente);

  return (
    <SettingsFrame tab="modelli" title={`Storia del modello · ${name}`} back={{ href: `/impostazioni/modelli#agente-${agente}`, label: 'Modelli degli agenti' }}>
      <ModelsNav active={null} />
      {item && <AgentForcedBand item={item} />}
      <Card title="Versioni" className="span-12">
        <p className="card-note">
          Ogni cambio di modello è una versione nuova, in sola aggiunta: le versioni vecchie non si modificano. Accanto a ciascuna, le
          forzature nate con essa (quelle riusate da una versione precedente stanno con quella).
        </p>
        {history.kind === 'error' ? (
          <Notice tone="error">{history.message}</Notice>
        ) : history.data.items.length === 0 ? (
          <EmptyState icon={<ClockIcon size={26} />} title="Nessuna versione">
            Non hai ancora scelto un modello per questo agente: lo fai dalla <Link href={`/impostazioni/modelli#agente-${agente}`}>scheda dell&apos;agente</Link>.
          </EmptyState>
        ) : (
          <HistoryBody data={history.data} params={params} base={BASE} taskLabels={Object.fromEntries((item?.tasks ?? []).map((task) => [task.taskKey, task.label]))} />
        )}
      </Card>
    </SettingsFrame>
  );
}

function HistoryBody({
  data,
  params,
  base,
  taskLabels,
}: {
  data: ListResponse<ModelAssignmentHistoryItem>;
  params: ListParams;
  base: string;
  taskLabels: Readonly<Record<string, string>>;
}) {
  const BASE = base;
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <DataTable
        rows={data.items}
        rowKey={(row) => row.id}
        caption="Versioni dell'assegnazione, dalla più recente"
        columns={[
          { header: 'Versione', primary: true, cell: (row) => String(row.version) },
          { header: 'Principale', cell: (row) => entryName(row.primary) },
          { header: 'Riserva', cell: (row) => (row.fallback ? entryName(row.fallback) : 'Nessuna') },
          { header: 'Ragionamento', cell: (row) => EFFORT_TEXT[row.effort] },
          { header: 'Chi e quando', cell: (row) => `${AUTHOR_TEXT}, ${formatDateTime(row.createdAt)}` },
          {
            header: 'Forzature nate qui',
            cell: (row) =>
              row.overrides.length === 0 ? (
                'Nessuna'
              ) : (
                <ul className="model-band-list">
                  {row.overrides.map((override) => (
                    <li key={override.id}>
                      <OverrideStatusPill status={override.status} /> {taskLabels[override.taskKey] ?? override.taskKey}, fino al {formatDateTime(override.expiresAt)}: <PlainText value={override.reason} />
                    </li>
                  ))}
                </ul>
              ),
          },
        ]}
      />
      <Pagination {...summary} />
    </>
  );
}
