// Costo degli agenti con dati dimostrativi (anteprima dello stile, solo in sviluppo): indicatori con dati sufficienti,
// campione insufficiente, riferimento non dichiarato e senza costo orario; giudizio di un rapporto con la storia;
// moduli del giudizio e del riferimento. Nessuna chiamata all'API.
import { AgentCostTable, VerdictHistory, VerdictPill } from '../../components/agent-cost';
import { ManualBaselineForm, VerdictForm } from '../../components/agent-cost-forms';
import { Card } from '../../components/ui';
import { AGENT_COST_NOTE, MIN_SAMPLE_NOTE } from '../../lib/agent-cost-labels';
import { previewManualBaseline, previewVerdict } from './actions';
import { DEMO_AGENT_COSTS, DEMO_BASELINE_EMPTY, DEMO_BASELINE_SET, DEMO_VERDICT_HISTORY } from './agent-cost-preview-data';

export function AgentCostPreview() {
  const current = DEMO_VERDICT_HISTORY[0] ?? null;
  return (
    <>
      <Card title="Costo degli agenti: novembre 2026 (demo)" className="span-12">
        <p className="card-note">
          {AGENT_COST_NOTE} {MIN_SAMPLE_NOTE(DEMO_AGENT_COSTS.minSample)}
        </p>
        <AgentCostTable costs={DEMO_AGENT_COSTS} />
      </Card>
      <Card title="Il tuo giudizio (demo)" className="span-6" action={<VerdictPill verdict={current} />}>
        <VerdictForm current={current} version={current?.version ?? 0} action={previewVerdict} />
        <h3 className="report-subtitle">Storia del giudizio</h3>
        <VerdictHistory history={DEMO_VERDICT_HISTORY} />
      </Card>
      <Card title="Riferimento manuale: non dichiarato (demo)" className="span-6">
        <ManualBaselineForm state={DEMO_BASELINE_EMPTY} taskTitle="Qualificazione del lead" action={previewManualBaseline} />
      </Card>
      <Card title="Riferimento manuale: versione in vigore (demo)" className="span-6">
        <ManualBaselineForm state={DEMO_BASELINE_SET} taskTitle="Briefing del mattino" action={previewManualBaseline} />
      </Card>
    </>
  );
}
