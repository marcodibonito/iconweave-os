// Dossier del Go/No-Go con dati dimostrativi (anteprima dello stile, solo in sviluppo): nessun verbale, verbali misti
// ed evidenze cambiate dopo il verbale. Nessuna chiamata all'API.
import { GoNoGoDocument, GoNoGoGatesTable } from '../../components/go-no-go';
import { Card } from '../../components/ui';
import { DEMO_GO_NO_GO_CHANGED, DEMO_GO_NO_GO_MIXED, DEMO_GO_NO_GO_NONE } from './go-no-go-preview-data';

export function GoNoGoPreview() {
  return (
    <>
      <Card title="Go/No-Go: nessun verbale (demo)" className="span-12">
        <GoNoGoGatesTable gates={DEMO_GO_NO_GO_NONE.gates} />
      </Card>
      <Card title="Go/No-Go: evidenze cambiate dopo il verbale (demo)" className="span-12">
        <GoNoGoGatesTable gates={DEMO_GO_NO_GO_CHANGED.gates} />
      </Card>
      <div className="span-12">
        <GoNoGoDocument dossier={DEMO_GO_NO_GO_MIXED} />
      </div>
    </>
  );
}
