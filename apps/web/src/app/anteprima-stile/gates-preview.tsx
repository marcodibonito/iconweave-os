// Gate e verbali con dati dimostrativi (anteprima dello stile, solo in sviluppo): riquadri dei gate (uno con la
// revisione scaduta), evidenze miste, modulo del verbale, Go limitato con le evidenze confermate, No-Go con le
// condizioni e il verbale stampabile; le evidenze nuove di G4 e G5 (puntata 69) e un verbale di prima con i codici
// ritirati. Nessuna chiamata all'API.
import { GateDecisionForm } from '../../components/gate-decision-form';
import { GateDecisionDocument, GateDecisionData, GateDocumentNote, GateEvidenceList, GateSummaryCard } from '../../components/gates';
import { Card } from '../../components/ui';
import { previewGateDecision } from './actions';
import {
  DEMO_GATE_DETAIL,
  DEMO_GATE_G4_BEFORE,
  DEMO_GATE_G4_DETAIL,
  DEMO_GATE_G4_EVIDENCE,
  DEMO_GATE_G5_EVIDENCE,
  DEMO_GATE_GO_LIMITED,
  DEMO_GATE_NO_GO,
  DEMO_GATE_CROSS_DEPARTMENT_MET,
  DEMO_GATE_INITIATIVE_DELEGATION_MET,
  DEMO_GATE_OTHER_OUTCOMES,
  DEMO_GATE_SUMMARIES,
} from './gates-preview-data';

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
      <Card title="Evidenze nuove di G4: L2, poteri, Sales e interventi (demo)" className="span-12">
        <GateEvidenceList evidence={DEMO_GATE_G4_EVIDENCE} />
      </Card>
      <Card title="Evidenze nuove di G5: arresto durante una chiamata (demo)" className="span-12">
        <GateEvidenceList evidence={DEMO_GATE_G5_EVIDENCE} />
      </Card>
      <Card title="Le stesse evidenze con altri esiti: pochi giudizi, nessuna azione in volo (demo)" className="span-12">
        <GateEvidenceList evidence={DEMO_GATE_OTHER_OUTCOMES} />
      </Card>
      <Card title="Coordinamento tra reparti: una catena coordinata, con l’offerta partita (demo)" className="span-12">
        <GateEvidenceList evidence={DEMO_GATE_CROSS_DEPARTMENT_MET} />
      </Card>
      <Card title="Iniziativa seguita entro delega: un compito del CEO concluso da te (demo)" className="span-12">
        <GateEvidenceList evidence={DEMO_GATE_INITIATIVE_DELEGATION_MET} />
      </Card>
      <Card title="Firma un verbale di G4 con le evidenze nuove da confermare (demo)" className="span-12">
        <GateDecisionForm gate={DEMO_GATE_G4_DETAIL} action={previewGateDecision} today="2026-11-23" />
      </Card>
      <Card title="Verbale di G4 firmato prima, con i codici di allora (demo)" className="span-12">
        <GateDecisionData decision={DEMO_GATE_G4_BEFORE} />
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
