// Anteprima del worker fermo (solo in sviluppo, puntata 113): la fascia delle pagine riservate nei quattro stati (in
// funzione non mostra nulla) e la nota accanto ai pulsanti che accodano un lavoro, con dati dimostrativi.
import { WorkerQueueNoteText, WorkerStatusBanner } from '../../components/worker-status';
import { Card } from '../../components/ui';
import { WORKER_STATE_LABEL, workerSummaryText } from '../../lib/worker-status-labels';
import { DEMO_WORKER_STATUSES } from './worker-status-preview-data';

export function WorkerStatusPreview() {
  return (
    <>
      <Card title="Worker fermo: fascia delle pagine riservate (demo)" className="span-12">
        <div className="conn-list">
          <WorkerStatusBanner status={DEMO_WORKER_STATUSES.stopped} />
          <WorkerStatusBanner status={DEMO_WORKER_STATUSES.silent} />
          <WorkerStatusBanner status={DEMO_WORKER_STATUSES.never} />
          <p className="card-note">In funzione: nessuna fascia.</p>
        </div>
      </Card>
      <Card title="Nota accanto ai pulsanti e riepilogo di Impostazioni (demo)" className="span-12">
        <div className="conn-list">
          <WorkerQueueNoteText status={DEMO_WORKER_STATUSES.stopped} />
          {(['running', 'stopped', 'silent', 'never'] as const).map((state) => (
            <p key={state} className="card-note">
              <strong>{WORKER_STATE_LABEL[state]}</strong> · {workerSummaryText(DEMO_WORKER_STATUSES[state])}
            </p>
          ))}
        </div>
      </Card>
    </>
  );
}
