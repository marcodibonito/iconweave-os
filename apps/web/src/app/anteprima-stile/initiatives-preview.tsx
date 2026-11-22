// Iniziative con dati dimostrativi (anteprima dello stile, solo in sviluppo): fascia dei tetti con la ricerca al tetto,
// elenco a schede sotto 56rem, rifiuto per il tetto spiegato in cima, requisiti mancanti, contenuto, evidenze e storia di
// un'iniziativa conclusa con il consuntivo (costo diverso dal diario); diario aperto oltre il costo massimo con nota,
// risultato e spesa stornata, diario chiuso. Nessuna chiamata all'API.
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
import { InitiativeJournalTable, InitiativeSpendingSummary } from '../../components/initiative-journal';
import { JournalEntryForm, ReportCostField } from '../../components/initiative-journal-form';
import { Card, Notice } from '../../components/ui';
import { journalClosedText, romeToday } from '../../lib/initiative-journal-labels';
import { initiativeOutcomeMessage, initiativeWarnings } from '../../lib/initiative-labels';
import { previewSubmit } from './actions';
import {
  DEMO_INITIATIVE_CAPS,
  DEMO_INITIATIVE_COMPLETED,
  DEMO_INITIATIVE_EVALUATING,
  DEMO_INITIATIVES,
  DEMO_JOURNAL,
  DEMO_SPENDING_OVER,
} from './initiatives-preview-data';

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
        <h3 className="report-subtitle">Diario (chiuso)</h3>
        <InitiativeSpendingSummary spending={DEMO_INITIATIVE_COMPLETED.spending} stopRule={DEMO_INITIATIVE_COMPLETED.stopRule} />
        <p className="card-note">{journalClosedText(DEMO_INITIATIVE_COMPLETED.status)}</p>
        <InitiativeJournalTable items={DEMO_JOURNAL.slice(3)} />
      </Card>
      <Card title="Diario oltre il costo massimo (demo)" className="span-12">
        <InitiativeSpendingSummary spending={DEMO_SPENDING_OVER} stopRule={DEMO_INITIATIVES[0]?.stopRule ?? null} />
        <JournalEntryForm action={previewSubmit} today={romeToday()} />
        <InitiativeJournalTable items={DEMO_JOURNAL} reverseAction={() => previewSubmit} />
        <h3 className="report-subtitle">Chiusura con il consuntivo: costo diverso dal diario</h3>
        <div className="ui-form-grid">
          <ReportCostField spentEur={DEMO_SPENDING_OVER.spentEur} />
        </div>
        <p className="card-note">{journalClosedText('EVALUATING')}</p>
      </Card>
    </>
  );
}
