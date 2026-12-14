// Organigramma degli agenti con dati dimostrativi (anteprima dello stile, solo in sviluppo; puntata 89): il CEO con
// proposte e sotto-compiti, un agente fermo per il tetto, uno con messaggi in attesa, uno senza modello. Nessuna
// chiamata all'API.
import { AgentOverview } from '../../components/agent-overview';
import { Card } from '../../components/ui';
import { TEAM_NOTE } from '../../lib/agent-overview-labels';
import { DEMO_TEAM } from './team-preview-data';

export function TeamPreview() {
  return (
    <Card title="Squadra degli agenti (demo)" className="span-12" id="demo-squadra">
      <div className="sampler">
        <p className="ui-hint">{TEAM_NOTE}</p>
        <AgentOverview overview={DEMO_TEAM} />
      </div>
    </Card>
  );
}
