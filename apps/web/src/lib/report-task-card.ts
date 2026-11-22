// Scheda comprimibile di un compito in `/rapporti` (22/11/2026): regole pure di quando si apre da sola e di che cosa
// dice la riga chiusa. Solo dai dati dell'API e dall'indirizzo, mai calcoli di dominio.
import {
  type AgentReportPreflightResponse,
  type AgentReportScheduleResponse,
  type AgentReportTaskKey,
  isAgentReportScheduleTask,
  type SchedulableReportTaskKey,
} from '@iconweave/contracts';
import { REPORT_STATUS } from './agent-report-labels';
import type { Label } from './crm-labels';
import { scheduleAnchor } from './report-schedule-labels';

/**
 * Parametro d'indirizzo con il compito la cui scheda va aperta (`?scheda=<compito>`). Lo portano gli esiti della
 * pianificazione e i rimandi da altre pagine: l'ancora `#pianificazione-…` non arriva al server, il parametro sì.
 */
export const REPORT_TASK_CARD_PARAM = 'scheda';

/** Compito della scheda da aprire, solo se è un compito con una scheda qui; altrimenti null. */
export function readOpenTaskParam(value: string | string[] | undefined): SchedulableReportTaskKey | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return isAgentReportScheduleTask(raw) ? raw : null;
}

/** Rimando alla pianificazione di un compito con la sua scheda aperta. */
export const reportTaskCardHref = (taskKey: SchedulableReportTaskKey): string =>
  `/rapporti?${REPORT_TASK_CARD_PARAM}=${encodeURIComponent(taskKey)}#${scheduleAnchor(taskKey)}`;

/** Lettura dell'API ridotta a quel che serve qui. */
export type CardRead<T> = { kind: 'ok'; data: T } | { kind: 'failed' };

export interface TaskCardFacts {
  taskKey: SchedulableReportTaskKey;
  preflight: CardRead<AgentReportPreflightResponse>;
  /** Pianificazione del compito; `failed` se l'elenco non si è letto o non contiene il compito. */
  schedule: CardRead<AgentReportScheduleResponse>;
  /** Compito dell'anteprima della pianificazione chiesta nell'indirizzo (`?pianifica=`), anche se non valida. */
  previewTaskKey: AgentReportTaskKey | null;
  /** Compito di `?scheda=` (esito di una pianificazione, rimando da un'altra pagina). */
  openTaskKey: SchedulableReportTaskKey | null;
}

/**
 * La scheda si apre da sola con un rapporto in corso, con l'anteprima o l'esito della sua pianificazione, con il rimando
 * che la nomina e con una lettura non riuscita; altrimenti resta chiusa.
 */
export function taskCardOpen(facts: TaskCardFacts): boolean {
  if (facts.preflight.kind !== 'ok' || facts.schedule.kind !== 'ok') return true;
  if (facts.preflight.data.pending !== null) return true;
  return facts.previewTaskKey === facts.taskKey || facts.openTaskKey === facts.taskKey;
}

/** Etichette della riga chiusa, nell'ordine: richiesta (o rapporto in corso), poi pianificazione. */
export function taskCardStatus(facts: Pick<TaskCardFacts, 'preflight' | 'schedule'>): Label[] {
  const labels: Label[] = [];
  if (facts.preflight.kind !== 'ok') {
    labels.push({ label: 'Verifica non riuscita', tone: 'danger' });
  } else if (facts.preflight.data.pending !== null) {
    labels.push({ label: `Rapporto ${REPORT_STATUS[facts.preflight.data.pending.status].label.toLowerCase()}`, tone: 'medium' });
  } else {
    labels.push(facts.preflight.data.canStart ? { label: 'Può partire', tone: 'success' } : { label: 'Richiesta spenta', tone: 'warning' });
  }
  if (facts.schedule.kind !== 'ok') labels.push({ label: 'Pianificazione non letta', tone: 'danger' });
  else labels.push(facts.schedule.data.enabled ? { label: 'Pianificazione accesa', tone: 'success' } : { label: 'Pianificazione spenta', tone: 'neutral' });
  return labels;
}

/** Identificativo dell'elemento puntato dall'ancora dell'indirizzo (`#…`), o null se manca o non si decodifica. */
export function hashTargetId(hash: string): string | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (raw === '') return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}
