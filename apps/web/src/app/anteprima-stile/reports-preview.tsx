// Scheda «Rapporti» con dati dimostrativi (anteprima dello stile, solo in sviluppo). Nessuna chiamata all'API né a un
// modello: un briefing del mattino completato e uno che non partirebbe per la regione, un rapporto tecnico completato,
// uno negato e uno in preparazione, con testi dichiarati come dimostrativi.
import { ReportFacts, ReportModel, ReportOutcome, ReportPreflight, ReportRequestButton, ReportsTable, ReportText } from '../../components/agent-reports';
import { Card } from '../../components/ui';
import { previewReportRequest } from './actions';
import {
  DEMO_BRIEFING_DONE,
  DEMO_BRIEFING_FACTS,
  DEMO_BRIEFING_OUTPUT,
  DEMO_BRIEFING_PREFLIGHT_DENIED,
  DEMO_REPORT_DENIED,
  DEMO_REPORT_DONE,
  DEMO_REPORT_FACTS,
  DEMO_REPORT_PREFLIGHT,
  DEMO_REPORT_PREFLIGHT_BUDGET,
  DEMO_REPORT_PREFLIGHT_PENDING,
  DEMO_REPORT_RUNNING,
} from './reports-preview-data';

export function ReportsPreview() {
  return (
    <Card title="Rapporti degli agenti (demo)" className="span-12">
      <h3 className="model-subtitle">Briefing del mattino: non partirebbe, voce del CEO negli Stati Uniti (demo)</h3>
      <ReportPreflight preflight={DEMO_BRIEFING_PREFLIGHT_DENIED} />
      <div className="report-request">
        <ReportRequestButton preflight={DEMO_BRIEFING_PREFLIGHT_DENIED} action={previewReportRequest} />
      </div>
      <h3 className="model-subtitle">Briefing del mattino completato (demo)</h3>
      <ReportText output={DEMO_BRIEFING_OUTPUT} taskKey="ceo.briefing" />
      <h3 className="model-subtitle">Dati inviati per il briefing (demo)</h3>
      <ReportFacts input={DEMO_BRIEFING_FACTS as unknown as Record<string, unknown>} inputHash={DEMO_BRIEFING_DONE.inputHash} taskKey="ceo.briefing" />
      <h3 className="model-subtitle">Prima di partire (demo: la conferma non accoda nulla)</h3>
      <ReportPreflight preflight={DEMO_REPORT_PREFLIGHT} />
      <div className="report-request">
        <ReportRequestButton preflight={DEMO_REPORT_PREFLIGHT} action={previewReportRequest} />
      </div>
      <h3 className="model-subtitle">Con un rapporto in preparazione (demo: pulsante spento)</h3>
      <ReportPreflight preflight={DEMO_REPORT_PREFLIGHT_PENDING} />
      <h3 className="model-subtitle">Giorno al tetto di spesa (demo: il rimando porta alla pagina della spesa)</h3>
      <ReportPreflight preflight={DEMO_REPORT_PREFLIGHT_BUDGET} />
      <h3 className="model-subtitle">Elenco (demo)</h3>
      <ReportsTable reports={[DEMO_REPORT_RUNNING, DEMO_BRIEFING_DONE, DEMO_REPORT_DONE, DEMO_REPORT_DENIED]} />
      <h3 className="model-subtitle">Rapporto completato (demo)</h3>
      <ReportText output={DEMO_REPORT_DONE.output ?? { summary: '-', status: 'ok', findings: [], suggestions: [] }} />
      <ReportModel report={DEMO_REPORT_DONE} />
      <h3 className="model-subtitle">Dati inviati al modello (demo)</h3>
      <ReportFacts input={DEMO_REPORT_FACTS as unknown as Record<string, unknown>} inputHash={DEMO_REPORT_DONE.inputHash} />
      <h3 className="model-subtitle">Rapporto negato (demo)</h3>
      <ReportOutcome report={DEMO_REPORT_DENIED} />
      <h3 className="model-subtitle">Rapporto in preparazione (demo)</h3>
      <ReportOutcome report={DEMO_REPORT_RUNNING} />
    </Card>
  );
}
