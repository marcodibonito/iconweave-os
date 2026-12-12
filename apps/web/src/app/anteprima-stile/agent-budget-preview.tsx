// Tetto per agente con dati dimostrativi (anteprima dello stile, solo in sviluppo; puntata 86): la tabella dei cinque
// agenti (sotto il tetto, all'80%, fermo, tetto zero, senza tetto proprio), il modulo del cambio, la storia e la riga di
// «Da guardare» della Home. Nessuna chiamata all'API: il modulo risponde con un esito dimostrativo.
import { AgentBudgetForm } from '../../components/agent-budget-form';
import { AgentBudgetTable, AgentBudgetVersionsTable } from '../../components/agent-budget';
import { Card, Notice } from '../../components/ui';
import { AGENT_BUDGET_NOTE, agentBudgetSummaryText, agentBudgetWatch } from '../../lib/agent-budget-labels';
import { previewAgentBudget } from './actions';
import { DEMO_AGENT_BUDGET_VERSIONS, DEMO_AGENT_BUDGETS } from './agent-budget-preview-data';

export function AgentBudgetPreview() {
  const watch = agentBudgetWatch(DEMO_AGENT_BUDGETS);
  const summary = agentBudgetSummaryText(DEMO_AGENT_BUDGETS);
  const cfo = DEMO_AGENT_BUDGETS.agents[1];
  const rnd = DEMO_AGENT_BUDGETS.agents[4];
  return (
    <Card title="Tetto per agente (demo)" className="span-12" id="demo-tetto-agenti">
      <div className="sampler">
        <p className="ui-hint">{AGENT_BUDGET_NOTE}</p>
        {watch && (
          <Notice tone={watch.tone === 'danger' ? 'error' : 'info'}>
            Da guardare in Home: {watch.title}. {watch.detail}. {watch.meta}.
          </Notice>
        )}
        {summary && <p className="ui-hint">Riepilogo di Impostazioni: {summary}.</p>}
        <AgentBudgetTable rows={DEMO_AGENT_BUDGETS.agents} />
        {cfo && (
          <details className="agent-budget-edit" open>
            <summary>Cambia il tetto del CFO</summary>
            <AgentBudgetForm row={cfo} generalMonthlyLimitEur={DEMO_AGENT_BUDGETS.generalMonthlyLimitEur} action={previewAgentBudget} />
          </details>
        )}
        {rnd && (
          <details className="agent-budget-edit">
            <summary>Cambia il tetto dell’R&amp;D</summary>
            <AgentBudgetForm row={rnd} generalMonthlyLimitEur={DEMO_AGENT_BUDGETS.generalMonthlyLimitEur} action={previewAgentBudget} />
          </details>
        )}
        <AgentBudgetVersionsTable rows={DEMO_AGENT_BUDGET_VERSIONS} />
      </div>
    </Card>
  );
}
