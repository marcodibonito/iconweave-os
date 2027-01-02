// Stato del worker (puntata 113) in parole: da quando è fermo, che cosa non succede finché non riparte, il comando da
// lanciare nel proprio terminale, i lavori che lo aspettano. Solo dai dati dell'API (`GET /worker/status`): nessuno stato
// si ricava qui. Computer addormentato o processo caduto non si distinguono: il testo non lo indovina. Logica pura,
// provata in worker-status-labels.test.ts.
import { type WorkerStateValue, type WorkerStatusResponse, workerWaitingTotal } from '@iconweave/contracts';
import { countLabel, formatDateTime } from './format';

/** Comando da lanciare nel proprio terminale, nella cartella del progetto. */
export const WORKER_COMMAND = 'pnpm dev:worker';

/** Rimando dalla riga di «Da guardare» e dalla nota dei pulsanti: il riepilogo delle Impostazioni. */
export const WORKER_STATUS_ANCHOR = 'worker';
export const WORKER_STATUS_HREF = `/impostazioni#${WORKER_STATUS_ANCHOR}`;

/** Che cosa non succede finché il worker non lavora. */
export const WORKER_STOPPED_EFFECTS =
  'Finché non riparte non succede nulla di ciò che fa il worker: niente letture di Fatture in Cloud, della posta e del calendario, niente copie di backup, niente battito dei compiti né rapporti degli agenti, e i consensi approvati non partono. Le richieste fatte a mano restano in coda.';

/** Perché Telegram tace. */
export const WORKER_NO_TELEGRAM = 'Nessun avviso Telegram può dirtelo: è il worker a mandarli.';

/** Nota per lo stato silenzioso: il computer addormentato riprende da solo. */
export const WORKER_SILENT_NOTE = 'Se il computer era addormentato, il worker riprende da solo al risveglio.';

export const WORKER_STATE_LABEL: Readonly<Record<WorkerStateValue, string>> = {
  running: 'In funzione',
  stopped: 'Fermo',
  silent: 'Senza segni di vita',
  never: 'Mai avviato',
};

/** Titolo della fascia e della riga della Home; null se il worker è in funzione. */
export function workerTitle(status: WorkerStatusResponse): string | null {
  switch (status.state) {
    case 'running':
      return null;
    case 'stopped':
      return 'Il worker è fermo';
    case 'silent':
      return 'Il worker non dà segni di vita';
    case 'never':
      return 'Il worker non è mai partito';
  }
}

/** Da quando, in parole. */
export function workerSinceText(status: WorkerStatusResponse): string {
  switch (status.state) {
    case 'running':
      return `In funzione dal ${formatDateTime(status.since)}.`;
    case 'stopped':
      return `Si è fermato in modo ordinato il ${formatDateTime(status.since)}.`;
    case 'silent':
      return `Ultimo segno di vita il ${formatDateTime(status.since)}, da oltre ${countLabel(status.lostAfterSeconds, 'secondo', 'secondi')}: il computer può essersi addormentato o il processo essersi fermato, dai dati non si distingue.`;
    case 'never':
      return 'Nessun avvio del worker è registrato.';
  }
}

/** Lavori che aspettano il worker, per tipo; vuoto se non ce n'è nessuno. */
export function workerWaitingParts(status: WorkerStatusResponse): string[] {
  const w = status.waiting;
  const runs = (row: { queued: number; running: number }) => row.queued + row.running;
  const parts: Array<[number, string, string]> = [
    [runs(w.imports), 'importazione da Fatture in Cloud', 'importazioni da Fatture in Cloud'],
    [runs(w.mail), 'lettura della posta', 'letture della posta'],
    [runs(w.calendar), 'sincronizzazione del calendario', 'sincronizzazioni del calendario'],
    [runs(w.reports), 'rapporto degli agenti', 'rapporti degli agenti'],
    [runs(w.backups), 'copia o prova di ripristino', 'copie o prove di ripristino'],
    [runs(w.retention), 'pulizia della conservazione', 'pulizie della conservazione'],
    [w.approvedNotStarted, 'consenso approvato non ancora partito', 'consensi approvati non ancora partiti'],
  ];
  return parts.filter(([n]) => n > 0).map(([n, one, many]) => countLabel(n, one, many));
}

/** Frase dei lavori in attesa. */
export function workerWaitingText(status: WorkerStatusResponse): string {
  const parts = workerWaitingParts(status);
  return parts.length === 0 ? 'Nessun lavoro in attesa per ora.' : `Aspettano il worker: ${parts.join(', ')}.`;
}

/** Riga di «Da guardare» in Home: solo se il worker non è in funzione. */
export function workerWatch(status: WorkerStatusResponse): { title: string; detail: string; meta: string } | null {
  const title = workerTitle(status);
  if (title === null) return null;
  const waiting = workerWaitingTotal(status.waiting);
  return {
    title,
    detail: `${waiting === 0 ? 'Nessun lavoro in attesa' : `${countLabel(waiting, 'lavoro aspetta', 'lavori aspettano')}`}; lancia ${WORKER_COMMAND} nel tuo terminale`,
    meta: status.since === null ? 'Nessun avvio registrato' : `${status.state === 'stopped' ? 'Fermo dal' : 'Ultimo segno di vita il'} ${formatDateTime(status.since)}`,
  };
}

/** Riga del riepilogo di Impostazioni. */
export function workerSummaryText(status: WorkerStatusResponse | null): string {
  if (status === null) return 'Non disponibile';
  const base = `${WORKER_STATE_LABEL[status.state]}: ${workerSinceText(status)}`;
  const starts = status.state === 'never' ? '' : ` ${countLabel(status.startsLast24h, 'avvio', 'avvii')} nelle ultime 24 ore.`;
  return `${base}${starts}${status.state === 'running' ? '' : ` ${workerWaitingText(status)}`}`;
}

/** Nota accanto ai pulsanti che accodano un lavoro: null se il worker è in funzione. */
export function workerQueueNote(status: WorkerStatusResponse): string | null {
  if (status.state === 'running') return null;
  const why = status.state === 'stopped' ? 'è fermo' : status.state === 'silent' ? 'non dà segni di vita' : 'non è mai partito';
  return `Il worker ${why}: la richiesta resterà in coda finché non riparte.`;
}
