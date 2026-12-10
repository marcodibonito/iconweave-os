// Confini dei permessi con dati dimostrativi (anteprima dello stile, solo in sviluppo; puntata 78): il riepilogo in cima
// a Impostazioni · Agenti e i permessi con i segni «Senza confini» e quelli informativi. Nessuna chiamata all'API, nessun
// comando attivo: la pagina vera non cambia la policy da sola.
import { CapabilityView } from '../../components/governance';
import { Button, Card, Notice } from '../../components/ui';
import { accessSummaryText, capabilityAccessMarks } from '../../lib/access-boundary-labels';
import { ACCESS_PREVIEW, ACCESS_PREVIEW_BOUNDED, ACCESS_PREVIEW_CAPABILITIES, ACCESS_PREVIEW_NOW } from './access-boundary-preview-data';

export function AccessBoundaryPreview() {
  const summary = accessSummaryText(ACCESS_PREVIEW);
  const bounded = accessSummaryText(ACCESS_PREVIEW_BOUNDED);
  return (
    <Card title="Confini dei permessi (demo)" className="span-12">
      <div className="sampler">
        {summary && <Notice tone={summary.tone}>{summary.text}</Notice>}
        {bounded && <Notice tone={bounded.tone}>{bounded.text}</Notice>}
        <div className="gov-caps">
          {/* Il primo aperto per vedere la spiegazione, gli altri chiusi come nella pagina vera. */}
          {ACCESS_PREVIEW_CAPABILITIES.map((capability, index) => (
            <CapabilityView
              key={`${capability.agentKey} ${capability.operationType}`}
              capability={capability}
              now={ACCESS_PREVIEW_NOW}
              defaultOpen={index === 0}
              access={capabilityAccessMarks(ACCESS_PREVIEW, capability.agentKey, capability.operationType)}
              unusedDays={ACCESS_PREVIEW.unusedDays}
              actions={
                <>
                  <Button size="sm" variant="secondary" disabled>
                    Sospendi
                  </Button>
                  <Button size="sm" variant="ghost" disabled>
                    Revoca
                  </Button>
                </>
              }
            />
          ))}
        </div>
      </div>
    </Card>
  );
}
