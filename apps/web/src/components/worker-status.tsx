// Stato del worker (puntata 113): fascia in testa alle pagine riservate, nota accanto ai pulsanti che accodano un lavoro.
// Server Components: solo testo e rimandi; i pulsanti non si spengono (la richiesta resta in coda e parte quando il worker
// riparte). Con gli aggiornamenti in tempo reale la fascia sparisce da sola all'avvio del worker (argomento `worker`).
import type { WorkerStatusResponse } from '@iconweave/contracts';
import Link from 'next/link';
import {
  WORKER_COMMAND,
  WORKER_NO_TELEGRAM,
  WORKER_SILENT_NOTE,
  WORKER_STATE_LABEL,
  WORKER_STATUS_HREF,
  WORKER_STOPPED_EFFECTS,
  workerQueueNote,
  workerSinceText,
  workerTitle,
  workerWaitingText,
} from '../lib/worker-status-labels';
import { getWorkerStatus } from '../lib/worker-status-data';
import { Pill } from './ui';

/** Fascia del worker fermo, dai dati passati (la usa anche l'anteprima dello stile). Niente se è in funzione. */
export function WorkerStatusBanner({ status }: { status: WorkerStatusResponse }) {
  const title = workerTitle(status);
  if (title === null) return null;
  return (
    <section className="worker-banner" aria-label={title} data-state={status.state}>
      <p className="conn-head">
        <strong>{title}</strong> <Pill tone={status.state === 'stopped' ? 'warning' : 'danger'}>{WORKER_STATE_LABEL[status.state]}</Pill>
      </p>
      <p>{workerSinceText(status)}</p>
      <p>{WORKER_STOPPED_EFFECTS}</p>
      <p>{workerWaitingText(status)}</p>
      <p>
        Per farlo ripartire lancia <code className="gov-code">{WORKER_COMMAND}</code> nel tuo terminale, nella cartella del progetto.{' '}
        {status.state === 'silent' && `${WORKER_SILENT_NOTE} `}
        {WORKER_NO_TELEGRAM}
      </p>
    </section>
  );
}

/** Fascia in ogni pagina riservata: una lettura per richiesta; se lo stato non si legge, niente fascia. */
export async function WorkerStatusNotice() {
  const status = await getWorkerStatus();
  return status === null ? null : <WorkerStatusBanner status={status} />;
}

/** Nota breve e non bloccante, dai dati passati. Niente se il worker è in funzione. */
export function WorkerQueueNoteText({ status, className }: { status: WorkerStatusResponse; className?: string }) {
  const note = workerQueueNote(status);
  if (note === null) return null;
  return (
    <p className={className ? `worker-queue-note ${className}` : 'worker-queue-note'} role="note">
      {note} <Link href={WORKER_STATUS_HREF}>Stato del worker</Link>
    </p>
  );
}

/** Nota accanto ai pulsanti che accodano un lavoro a mano («Importa ora», «Leggi ora», «Copia adesso»…). */
export async function WorkerQueueNote({ className }: { className?: string } = {}) {
  const status = await getWorkerStatus();
  return status === null ? null : <WorkerQueueNoteText status={status} {...(className ? { className } : {})} />;
}
