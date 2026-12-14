// Squadra (puntata 89): l'organigramma dei cinque agenti, il CEO in cima e i quattro reparti sotto, con i legami dei
// sotto-compiti aperti e delle deleghe. Solo lettura di `GET /agents/overview`: nessun comando, nessuna scrittura. Si
// aggiorna da sola con gli eventi di compiti, rapporti e azienda (policy, deleghe, arresto).
import type { AgentOverviewResponse } from '@iconweave/contracts';
import { AgentOverview } from '../../components/agent-overview';
import { LiveTopics } from '../../components/live-updates';
import { Card, Notice, PageHeader } from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { TEAM_HREF, TEAM_NOTE } from '../../lib/agent-overview-labels';
import { apiGet } from '../../lib/api-data';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Squadra · Iconweave OS' };

export default async function TeamPage() {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={TEAM_HREF} />;
  const overview = await apiGet<AgentOverviewResponse>('/agents/overview');
  if (overview.kind === 'unreachable' || overview.kind === 'not-found') return <ServiceUnavailable retryHref={TEAM_HREF} />;

  return (
    <WorkPage section="squadra" header={<PageHeader eyebrow="Giornata" title="Squadra" />}>
      <LiveTopics topics={['tasks', 'reports', 'company']} />
      <Card>
        <p className="card-note">{TEAM_NOTE}</p>
      </Card>
      {overview.kind === 'error' ? <Notice tone="error">{overview.message}</Notice> : <AgentOverview overview={overview.data} />}
    </WorkPage>
  );
}
