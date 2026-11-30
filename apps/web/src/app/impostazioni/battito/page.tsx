// Battito dei compiti (migrazione 0060): impostazione dell'azienda a versioni in sola aggiunta (spento per difetto,
// nessun intervallo proposto), compiti saltati col motivo, stima informativa del mese e storia delle versioni.
import type { AgentTaskHeartbeatResponse, AgentTaskHeartbeatVersionListResponse } from '@iconweave/contracts';
import { HeartbeatEstimate, HeartbeatSkipped, HeartbeatStatus, HeartbeatVersions } from '../../../components/agent-tasks';
import { HeartbeatForm } from '../../../components/heartbeat-form';
import { Card, Notice, Pagination } from '../../../components/ui';
import { agentTaskOutcomeMessage, AUTONOMY_NOTE, HEARTBEAT_HREF, HEARTBEAT_NOTE } from '../../../lib/agent-task-labels';
import { apiGet } from '../../../lib/api-data';
import { apiListQuery, listPagination, readListParams, type SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { saveAgentTaskHeartbeat } from '../../compiti/actions';
import { ServiceUnavailable } from '../../service-unavailable';
import { SettingsFrame } from '../settings-frame';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Battito · Impostazioni · Iconweave OS' };

const BASE = HEARTBEAT_HREF;

export default async function HeartbeatPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams;
  const params = readListParams(query);
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={HEARTBEAT_HREF} />;
  const [result, versions] = await Promise.all([
    apiGet<AgentTaskHeartbeatResponse>('/tasks/heartbeat'),
    apiGet<AgentTaskHeartbeatVersionListResponse>(`/tasks/heartbeat/versions${apiListQuery(params)}`),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={HEARTBEAT_HREF} />;
  const outcome = agentTaskOutcomeMessage(query.esito);
  const summary = versions.kind === 'ok' ? listPagination(BASE, params, versions.data.total, versions.data.items.length) : null;
  return (
    <SettingsFrame tab="battito" title="Battito dei compiti">
      {outcome && <Notice tone={outcome.key === 'battito-cambiato' ? 'info' : 'success'}>{outcome.text}</Notice>}
      <p className="gov-uncertain model-intro">
        <strong>Che cosa fa il battito.</strong> {HEARTBEAT_NOTE} {AUTONOMY_NOTE}
      </p>
      {result.kind === 'error' ? (
        <Notice tone="error">{result.message}</Notice>
      ) : (
        <div className="grid">
          <Card title="Stato" className="span-6">
            <HeartbeatStatus heartbeat={result.data} />
          </Card>
          <Card title="Cambia il battito" className="span-6">
            <HeartbeatForm heartbeat={result.data} action={saveAgentTaskHeartbeat} />
          </Card>
          <Card title="Stima del mese" className="span-12">
            <HeartbeatEstimate heartbeat={result.data} />
          </Card>
          <Card title="Compiti saltati" className="span-12">
            <HeartbeatSkipped skipped={result.data.skipped} />
          </Card>
          <Card title="Versioni" className="span-12">
            {versions.kind === 'ok' && summary ? (
              <>
                <HeartbeatVersions versions={versions.data.items} />
                <Pagination {...summary} />
              </>
            ) : (
              <Notice tone="error">Le versioni non sono disponibili in questo momento: ricarica la pagina tra poco.</Notice>
            )}
          </Card>
        </div>
      )}
    </SettingsFrame>
  );
}
