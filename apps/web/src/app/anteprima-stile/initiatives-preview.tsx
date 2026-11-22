// Iniziative con dati dimostrativi (anteprima dello stile, solo in sviluppo): fascia dei tetti con la ricerca al tetto,
// elenco a schede sotto 56rem, rifiuto per il tetto spiegato in cima, requisiti mancanti, contenuto, evidenze e storia di
// un'iniziativa conclusa con il consuntivo. Nessuna chiamata all'API.
import {
  InitiativeAlternatives,
  InitiativeBlockers,
  InitiativeCapsBand,
  InitiativeContent,
  InitiativeEvidenceList,
  InitiativeHistory,
  InitiativeReport,
  InitiativeRisks,
  InitiativeTable,
} from '../../components/initiatives';
import { Card, Notice } from '../../components/ui';
import { initiativeOutcomeMessage, initiativeWarnings } from '../../lib/initiative-labels';
import { DEMO_INITIATIVE_CAPS, DEMO_INITIATIVE_COMPLETED, DEMO_INITIATIVE_EVALUATING, DEMO_INITIATIVES } from './initiatives-preview-data';

export function InitiativesPreview() {
  const refusal = initiativeOutcomeMessage('tetto-ricerca');
  return (
    <>
      <Card title="Iniziative (demo)" className="span-12">
        <InitiativeCapsBand caps={DEMO_INITIATIVE_CAPS} />
        <InitiativeTable items={DEMO_INITIATIVES} />
      </Card>
      <Card title="Iniziativa in valutazione: requisiti mancanti (demo)" className="span-6">
        {refusal && <Notice tone="error">{refusal.text}</Notice>}
        {initiativeWarnings(DEMO_INITIATIVE_EVALUATING).map((warning) => (
          <Notice key={warning} tone="error">
            {warning}
          </Notice>
        ))}
        <InitiativeBlockers blockers={DEMO_INITIATIVE_EVALUATING.blockers} title="Per «autorizza» manca:" />
      </Card>
      <Card title="Iniziativa conclusa (demo)" className="span-6">
        {initiativeWarnings(DEMO_INITIATIVE_COMPLETED).map((warning) => (
          <Notice key={warning} tone="error">
            {warning}
          </Notice>
        ))}
        <InitiativeContent initiative={DEMO_INITIATIVE_COMPLETED} />
        <h3 className="report-subtitle">Evidenze</h3>
        <InitiativeEvidenceList initiative={DEMO_INITIATIVE_COMPLETED} />
        <h3 className="report-subtitle">Alternative considerate</h3>
        <InitiativeAlternatives initiative={DEMO_INITIATIVE_COMPLETED} />
        <h3 className="report-subtitle">Rischi</h3>
        <InitiativeRisks initiative={DEMO_INITIATIVE_COMPLETED} />
        <h3 className="report-subtitle">Consuntivo</h3>
        <InitiativeReport initiative={DEMO_INITIATIVE_COMPLETED} />
        <h3 className="report-subtitle">Storia</h3>
        <InitiativeHistory transitions={DEMO_INITIATIVE_COMPLETED.transitions} />
      </Card>
    </>
  );
}
