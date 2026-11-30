// Ripresa del lavoro interrotto con dati dimostrativi (anteprima dello stile, solo in sviluppo): quattro casi (rapporto
// fermato da riprendere, rapporto perso già ripreso, sincronizzazione interrotta con un'azione incerta, azione esterna
// incerta da oltre 24 ore), il riepilogo e la sezione della scheda di un rapporto interrotto. «Chiedi di nuovo» risponde
// con un esempio: nulla è accodato.
import { InterruptedReportSection, InterruptedWorkCounts, InterruptedWorkTable } from '../../components/interrupted-work';
import { Card } from '../../components/ui';
import { INTERRUPTED_WORK_INTRO } from '../../lib/interrupted-work-labels';
import { previewResume } from './actions';
import { DEMO_INTERRUPTED_ITEMS, DEMO_INTERRUPTED_REPORT, DEMO_INTERRUPTED_SUMMARY } from './interrupted-work-preview-data';

export function InterruptedWorkPreview() {
  return (
    <>
      <Card title="Ripresa: che cosa trovi qui (demo)" className="span-7">
        <p className="card-note">{INTERRUPTED_WORK_INTRO}</p>
      </Card>
      <Card title="Ripresa: in breve (demo)" className="span-5">
        <InterruptedWorkCounts summary={DEMO_INTERRUPTED_SUMMARY} />
      </Card>
      <Card title="Lavoro interrotto: quattro casi (demo)" className="span-12">
        <InterruptedWorkTable items={DEMO_INTERRUPTED_ITEMS} resumeAction={() => previewResume} caption="Lavoro interrotto dimostrativo" />
      </Card>
      <Card title="Scheda di un rapporto interrotto (demo)" className="span-12">
        <InterruptedReportSection report={DEMO_INTERRUPTED_REPORT} action={previewResume} />
      </Card>
    </>
  );
}
