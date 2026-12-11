// Catena commerciale con dati dimostrativi (anteprima dello stile, solo in sviluppo): anteprima con ostacoli e avvisi,
// modulo dell'avvio, catena in corso con «Annulla la catena», pronta per il consenso, ferma per il tetto, ferma per il
// margine non calcolabile, annullata. Nessuna chiamata all'API: i moduli rispondono con l'esito dimostrativo.
import { ChainPreviewView, ChainProgressView } from '../../components/commercial-chain';
import { CancelChainForm } from '../../components/commercial-chain-forms';
import { Card } from '../../components/ui';
import { cancelConfirmText } from '../../lib/commercial-chain-labels';
import { previewSubmit } from './actions';
import {
  DEMO_CHAIN_CANCELLED,
  DEMO_CHAIN_PREVIEW_BLOCKED,
  DEMO_CHAIN_PREVIEW_READY,
  DEMO_CHAIN_READY,
  DEMO_CHAIN_RUNNING,
  DEMO_CHAIN_STOPPED_CAP,
  DEMO_CHAIN_STOPPED_MARGIN,
  DEMO_OPPORTUNITY_ID,
} from './commercial-chain-preview-data';

export function CommercialChainPreview() {
  return (
    <>
      <Card title="Catena commerciale: anteprima con ostacoli (demo)" className="span-12">
        <ChainPreviewView preview={DEMO_CHAIN_PREVIEW_BLOCKED} opportunityId={DEMO_OPPORTUNITY_ID} action={previewSubmit} />
      </Card>
      <Card title="Catena commerciale: anteprima e modulo dell’avvio (demo)" className="span-12">
        <ChainPreviewView preview={DEMO_CHAIN_PREVIEW_READY} opportunityId={DEMO_OPPORTUNITY_ID} action={previewSubmit} />
      </Card>
      <Card title="Catena commerciale in corso (demo)" className="span-12">
        <ChainProgressView
          chain={DEMO_CHAIN_RUNNING}
          events={DEMO_CHAIN_RUNNING.events}
          cancel={<CancelChainForm action={previewSubmit} confirmText={cancelConfirmText(DEMO_CHAIN_RUNNING)} />}
        />
      </Card>
      <Card title="Catena commerciale pronta per il consenso (demo)" className="span-12">
        <ChainProgressView chain={DEMO_CHAIN_READY} events={DEMO_CHAIN_READY.events} />
      </Card>
      <Card title="Catena ferma per il tetto (demo)" className="span-12">
        <ChainProgressView chain={DEMO_CHAIN_STOPPED_CAP} events={DEMO_CHAIN_STOPPED_CAP.events} />
      </Card>
      <Card title="Catena ferma per il margine non calcolabile (demo)" className="span-12">
        <ChainProgressView chain={DEMO_CHAIN_STOPPED_MARGIN} events={DEMO_CHAIN_STOPPED_MARGIN.events} />
      </Card>
      <Card title="Catena annullata (demo)" className="span-12">
        <ChainProgressView chain={DEMO_CHAIN_CANCELLED} events={DEMO_CHAIN_CANCELLED.events} />
      </Card>
    </>
  );
}
