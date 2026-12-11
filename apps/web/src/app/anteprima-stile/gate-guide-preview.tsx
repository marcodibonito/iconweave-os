// Guida al verbale con dati dimostrativi (anteprima dello stile, solo in sviluppo): evidenze miste e la stessa guida con
// la lettura non riuscita. Nessuna chiamata all'API; le note scritte qui restano nella scheda come nella pagina vera.
import { GateGuideDocument } from '../../components/gate-guide';
import { Card } from '../../components/ui';
import { DEMO_GATE_GUIDE } from './gate-guide-preview-data';

export function GateGuidePreview() {
  return (
    <>
      <div className="span-12">
        <GateGuideDocument dossier={DEMO_GATE_GUIDE} idPrefix="demo-" />
      </div>
      <Card title="Guida al verbale: lettura non riuscita (demo)" className="span-12">
        <GateGuideDocument dossier={null} error="Le evidenze di oggi non sono disponibili." idPrefix="demo-errore-" />
      </Card>
    </>
  );
}
