// Gate e verbali con dati dimostrativi (anteprima dello stile, solo in sviluppo): riquadri dei gate (uno con la
// revisione scaduta), evidenze miste, modulo del verbale, Go limitato con le evidenze confermate, No-Go con le
// condizioni e il verbale stampabile. Nessuna chiamata all'API.
import { GateDecisionForm } from '../../components/gate-decision-form';
import { GateDecisionDocument, GateDecisionData, GateDocumentNote, GateEvidenceList, GateSummaryCard } from '../../components/gates';
import { Card } from '../../components/ui';
import { previewGateDecision } from './actions';
import { DEMO_GATE_DETAIL, DEMO_GATE_GO_LIMITED, DEMO_GATE_NO_GO, DEMO_GATE_SUMMARIES } from './gates-preview-data';

export function GatesPreview() {
  return (
    <>
      <div className="span-12">
        <GateDocumentNote />
      </div>
      {DEMO_GATE_SUMMARIES.map((gate) => (
        <div key={gate.gateKey} className="span-6">
          <GateSummaryCard gate={gate} />
        </div>
      ))}
      <Card title="Evidenze di G1: miste (demo)" className="span-12">
        <GateEvidenceList evidence={DEMO_GATE_DETAIL.evidence} />
      </Card>
      <Card title="Firma un verbale (demo)" className="span-12">
        <GateDecisionForm gate={DEMO_GATE_DETAIL} action={previewGateDecision} today="2026-11-23" />
      </Card>
      <Card title="No-Go con le condizioni (demo)" className="span-12">
        <GateDecisionData decision={DEMO_GATE_NO_GO} />
      </Card>
      <div className="span-12">
        <GateDecisionDocument decision={DEMO_GATE_GO_LIMITED} />
      </div>
    </>
  );
}
