// Consuntivo della trattativa e indicatori dell'anno con dati dimostrativi (anteprima dello stile, solo in sviluppo).
// Nessuna chiamata all'API: i componenti ricevono risposte dimostrative.
import { OpportunityOutcomeView, OutcomeIndicatorsView, OutcomeItemsTable } from '../../components/opportunity-outcome';
import { Card } from '../../components/ui';
import { DEMO_OUTCOME_LOST_UNDATED, DEMO_OUTCOME_SUMMARY, DEMO_OUTCOME_WON } from './outcome-preview-data';

export function OutcomePreview() {
  return (
    <>
      <Card title="Consuntivo: trattativa vinta con i costi (demo)" className="span-12">
        <OpportunityOutcomeView outcome={DEMO_OUTCOME_WON} />
      </Card>
      <Card title="Consuntivo: persa senza data di chiusura (demo)" className="span-12">
        <OpportunityOutcomeView outcome={DEMO_OUTCOME_LOST_UNDATED} />
      </Card>
      <Card title="Indicatori dell’anno con dati insufficienti (demo)" className="span-12">
        <OutcomeIndicatorsView summary={DEMO_OUTCOME_SUMMARY} />
        <OutcomeItemsTable summary={DEMO_OUTCOME_SUMMARY} />
      </Card>
    </>
  );
}
