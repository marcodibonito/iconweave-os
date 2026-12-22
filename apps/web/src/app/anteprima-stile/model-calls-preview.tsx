// Registro delle chiamate ai modelli con «Attribuita a» (anteprima dello stile, solo in sviluppo; puntata 76): rapporto,
// confronto, «Nessuno» in evidenza; dalla puntata 106 la chiamata «Interrotta» con quanto addebitato. La stessa tabella della pagina vera, a schede nel riquadro stretto.
import { ModelCallsTable } from '../../components/models';
import { Card } from '../../components/ui';
import { CALL_ATTRIBUTION_NONE_TEXT } from '../../lib/model-call-attribution-labels';
import { CALL_OUTCOME } from '../../lib/model-labels';
import { DEMO_MODEL_CALL_TASKS, DEMO_MODEL_CALLS } from './model-calls-preview-data';

export function ModelCallsPreview() {
  return (
    <>
      <Card title="Chiamate ai modelli: a chi appartengono (demo)" className="span-12">
        <p className="card-note">{CALL_ATTRIBUTION_NONE_TEXT}</p>
        <p className="card-note">Interrotta: {CALL_OUTCOME.interrupted.text}</p>
        <ModelCallsTable rows={DEMO_MODEL_CALLS} taskLabels={DEMO_MODEL_CALL_TASKS} />
      </Card>
      <Card title="Chiamate ai modelli in un riquadro stretto (demo)" className="span-5">
        <ModelCallsTable rows={DEMO_MODEL_CALLS.slice(0, 3)} taskLabels={DEMO_MODEL_CALL_TASKS} />
      </Card>
    </>
  );
}
