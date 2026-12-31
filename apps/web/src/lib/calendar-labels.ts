// Nomi in italiano, colori e testi del calendario delle scadenze: stato dell'evento di ogni scadenza, sincronizzazioni,
// esiti, avvisi, errori e stato del collegamento. Stati, esiti e permessi li decidono API e worker: qui si sceglie solo
// come mostrarli, mai si deducono. Mai un valore delle credenziali né l'identificativo vero del calendario: l'API non
// li conosce. Provato in calendar-labels.test.ts.
import {
  CALENDAR_OPERATIONS,
  type CalendarConnectionResponse,
  type CalendarDeadlineStatusResponse,
  type CalendarEventState,
  type CalendarManualChangeKind,
  type CalendarOutcomeCode,
  type CalendarSyncCounts,
  type CalendarSyncRunResponse,
  type CalendarSyncStatus,
  type CalendarSyncTrigger,
  type CalendarWarningCode,
  type RiskLevel,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { findOperationInfo, operationLabel, ruleText } from './governance-labels';
import { SYSTEM_SLEPT_TEXT } from './system-sleep-labels';

// ——— Stato dell'evento di una scadenza ———

export const CALENDAR_EVENT_STATE: Record<CalendarEventState, Label & { filter: string; text: string }> = {
  synced: {
    label: 'Sul calendario',
    tone: 'success',
    filter: 'Allineate',
    text: "L'evento è com'è nello scadenzario.",
  },
  to_write: {
    label: 'Da scrivere',
    tone: 'accent',
    filter: 'Da scrivere',
    text: 'Mai scritto, cambiato nello scadenzario dopo l’ultima scrittura, oppure scrittura in corso: lo scrive la prossima sincronizzazione.',
  },
  uncertain: {
    label: 'Esito incerto',
    tone: 'danger',
    filter: 'Esito incerto',
    text: "L'ultima scrittura è partita ma non si sa se ha avuto effetto. Il sistema non la riprova: alla prossima sincronizzazione legge l'evento, che fa da prova, e chiude l'esito. Intanto nessuna nuova scrittura su questa scadenza.",
  },
  restored: {
    label: 'Ripristinato',
    tone: 'orange',
    filter: 'Ripristinate',
    text: "L'evento era stato cambiato a mano in Google: è stato riportato com'è nello scadenzario.",
  },
  error: {
    label: 'Errore',
    tone: 'danger',
    filter: 'Con errore',
    text: 'La scrittura è stata rifiutata con certezza (nessun effetto) oppure l’identificativo dell’evento è occupato da un evento che non è di questa scadenza.',
  },
};

/** Etichetta dello stato: per una scadenza chiusa o annullata allineata si dice che l'evento è annullato. */
export function eventStateLabel(item: Pick<CalendarDeadlineStatusResponse, 'state' | 'eventExpected'>): Label {
  if (item.state === 'synced' && !item.eventExpected) return { label: 'Evento annullato', tone: 'neutral' };
  return CALENDAR_EVENT_STATE[item.state];
}

/** Ultimo stato scritto con esito certo. */
export function writtenStateText(state: CalendarDeadlineStatusResponse['writtenState']): string {
  if (state === 'present') return 'Evento presente sul calendario';
  if (state === 'absent') return 'Evento annullato sul calendario';
  return 'Mai scritto con esito certo';
}

/** Cose che chiedono attenzione: esiti incerti, modifiche manuali ripristinate, errori. */
export const ATTENTION_STATES = ['uncertain', 'restored', 'error'] as const satisfies readonly CalendarEventState[];
export type AttentionState = (typeof ATTENTION_STATES)[number];

/** Titolo di ciascun gruppo delle cose da guardare. */
export const ATTENTION_TITLE: Record<AttentionState, string> = {
  uncertain: 'Esito incerto',
  restored: 'Modificati a mano in Google e ripristinati',
  error: 'Con errore',
};

export const attentionTotal = (summary: Record<CalendarEventState, number>): number =>
  ATTENTION_STATES.reduce((total, state) => total + summary[state], 0);

/** Modifica fatta a mano in Google e ripristinata, in parole. */
export const CALENDAR_MANUAL_CHANGE: Record<CalendarManualChangeKind, { label: string; text: string }> = {
  moved: { label: 'Spostato a mano', text: 'L’evento era stato spostato a un altro giorno in Google: riportato alla data della scadenza.' },
  modified: { label: 'Modificato a mano', text: 'Il contenuto dell’evento era stato cambiato in Google: riportato com’è nello scadenzario.' },
  deleted: { label: 'Cancellato a mano', text: 'L’evento era stato cancellato in Google mentre la scadenza è aperta: rimesso sul calendario.' },
  reappeared: {
    label: 'Ricomparso a mano',
    text: 'L’evento di una scadenza chiusa o annullata era stato ripristinato in Google: annullato di nuovo.',
  },
};

// ——— Sincronizzazioni ———

export const CALENDAR_SYNC_STATUS: Record<CalendarSyncStatus, Label> = {
  queued: { label: 'In coda', tone: 'accent' },
  running: { label: 'In corso', tone: 'accent' },
  completed: { label: 'Completata', tone: 'success' },
  failed: { label: 'Non completata', tone: 'danger' },
  skipped: { label: 'Saltata', tone: 'neutral' },
};

export const CALENDAR_TRIGGER: Record<CalendarSyncTrigger, string> = {
  manual: 'Avviata dalla dashboard',
  schedule: 'Pianificazione',
  import: 'Dopo un’importazione da Fatture in Cloud',
  resume: 'Ripresa dopo il tetto di scritture',
};

export const isActiveCalendarRun = (status: CalendarSyncStatus): boolean => status === 'queued' || status === 'running';

/** Esito di una sincronizzazione non completata o saltata, in parole. Nomina le variabili, mai i loro valori. */
export const CALENDAR_OUTCOME: Record<CalendarOutcomeCode, string> = {
  NOT_CONFIGURED:
    'Credenziali non configurate: nel .env del worker manca almeno una tra GCAL_CLIENT_ID, GCAL_CLIENT_SECRET, GCAL_REFRESH_TOKEN e GCAL_CALENDAR_ID. Nessuna richiesta inviata.',
  DENIED: 'Sincronizzazione negata dal Governor.',
  UNAUTHORIZED:
    'Google ha rifiutato le credenziali del calendario: consenso scaduto o revocato, oppure client errato. Va rifatto il consenso dal terminale.',
  FORBIDDEN:
    'Google ha negato l’operazione: il consenso non è limitato ai calendari creati dall’app, oppure il calendario non è stato creato da questa app.',
  CALENDAR_NOT_FOUND: 'Il calendario dedicato non si trova più: cancellato, oppure non è quello creato da questa app.',
  RATE_LIMITED: 'Limiti di utilizzo di Google Calendar raggiunti: attesa oltre il tetto o tentativi finiti.',
  NOT_SENT: 'Google Calendar non raggiunto: la richiesta non è partita (rete del computer assente o server non trovato). Nessuna modifica, si riprova al giro dopo.',
  NETWORK: 'Google Calendar non raggiungibile (rete). Ciò che è già stato scritto resta.',
  TIMEOUT: 'Google Calendar non ha risposto in tempo. Ciò che è già stato scritto resta.',
  SERVER_ERROR: 'Errore del servizio Google Calendar. Ciò che è già stato scritto resta.',
  RESPONSE_INVALID: 'Risposta di Google Calendar con una forma inattesa: sincronizzazione interrotta.',
  REQUEST_REJECTED: 'Google Calendar ha respinto la richiesta.',
  UNCERTAIN:
    'Una scrittura ha esito incerto: la sincronizzazione si è fermata. Il sistema non la riprova; la prossima sincronizzazione legge l’evento e chiude l’esito.',
  ALREADY_RUNNING: 'Un’altra sincronizzazione era già in corso.',
  INTERNAL: 'Errore interno del worker.',
  WORKER_STOPPED: 'Il worker si è fermato in ordine durante la sincronizzazione: chiusa subito, senza un nuovo tentativo.',
  WORKER_LOST: 'Il worker ha smesso di dare segni di vita durante la sincronizzazione (arresto imprevisto): chiusa senza un nuovo tentativo.',
  SYSTEM_SLEPT: SYSTEM_SLEPT_TEXT,
};

/** Avvisi della sincronizzazione: non la bloccano, vanno guardati. */
export const CALENDAR_WARNING: Record<CalendarWarningCode, string> = {
  LIMIT_REACHED: 'Tetto di scritture raggiunto: le altre alla prossima sincronizzazione',
  MANUAL_CHANGE_RESTORED: 'Modifica fatta a mano in Google, ripristinata',
  ACTION_UNCERTAIN: 'Scrittura con esito incerto',
  ACTION_RECONCILED: 'Esito incerto chiarito leggendo l’evento',
  RECONCILIATION_INCONCLUSIVE: 'La lettura dell’evento non ha chiarito l’esito',
  ACTION_IN_PROGRESS: 'Scrittura in mano a un’altra sincronizzazione',
  EVENT_ID_CONFLICT: 'Identificativo dell’evento occupato da un altro evento',
  WRITE_FAILED: 'Scrittura rifiutata dal calendario',
  WARNINGS_TRUNCATED: 'Altri avvisi solo contati',
};

/** Avvisi che chiedono di guardare la scadenza (gli altri sono informativi). */
export const isSeriousCalendarWarning = (code: CalendarWarningCode): boolean =>
  code === 'ACTION_UNCERTAIN' || code === 'RECONCILIATION_INCONCLUSIVE' || code === 'EVENT_ID_CONFLICT' || code === 'WRITE_FAILED';

/** Errore registrato su una scadenza (codice del worker o del calendario), in parole. */
const DEADLINE_ERROR: Record<string, string> = {
  EVENT_ID_CONFLICT:
    'L’identificativo dell’evento è occupato da un evento che non è di questa scadenza: il sistema non lo tocca. Va controllato il calendario dedicato.',
  ACTION_CONFLICT: 'La stessa azione era già stata registrata con un contenuto diverso: nessun secondo effetto.',
  WRITE_FAILED: 'Scrittura rifiutata con certezza dal calendario: nessun effetto, si riprova alla prossima sincronizzazione.',
  EVENT_EXISTS: 'Un evento con questo identificativo esiste già nel calendario: nessun nuovo evento.',
  EVENT_NOT_FOUND: 'L’evento da aggiornare non è nel calendario.',
};

export function deadlineErrorText(code: string): string {
  return DEADLINE_ERROR[code] ?? (code in CALENDAR_OUTCOME ? CALENDAR_OUTCOME[code as CalendarOutcomeCode] : `Errore con codice ${code}, senza descrizione nell’interfaccia.`);
}

type CountLabel = { key: keyof CalendarSyncCounts; label: string; one: string; many: string };

/** Conteggi di una sincronizzazione, nell'ordine in cui si mostrano; il plurale serve al riassunto. */
export const CALENDAR_COUNT_LABELS: readonly CountLabel[] = [
  { key: 'deadlinesExamined', label: 'Scadenze esaminate', one: 'scadenza esaminata', many: 'scadenze esaminate' },
  { key: 'eventsCreated', label: 'Eventi creati', one: 'evento creato', many: 'eventi creati' },
  { key: 'eventsUpdated', label: 'Eventi aggiornati', one: 'evento aggiornato', many: 'eventi aggiornati' },
  { key: 'eventsCancelled', label: 'Eventi annullati', one: 'evento annullato', many: 'eventi annullati' },
  { key: 'eventsUnchanged', label: 'Già allineati', one: 'già allineato', many: 'già allineati' },
  {
    key: 'manualChangesRestored',
    label: 'Modifiche manuali ripristinate',
    one: 'modifica manuale ripristinata',
    many: 'modifiche manuali ripristinate',
  },
  { key: 'actionsReconciled', label: 'Esiti incerti chiariti', one: 'esito incerto chiarito', many: 'esiti incerti chiariti' },
  { key: 'actionsUncertain', label: 'Scritture con esito incerto', one: 'scrittura con esito incerto', many: 'scritture con esito incerto' },
  { key: 'writeErrors', label: 'Scritture rifiutate', one: 'scrittura rifiutata', many: 'scritture rifiutate' },
  { key: 'writesDeferred', label: 'Rimandate alla prossima', one: 'rimandata alla prossima', many: 'rimandate alla prossima' },
];

const number = (value: number): string => new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(value);

/** Riassunto dei conteggi: le scadenze esaminate sempre, gli altri solo se non sono zero. */
export function calendarCountsText(run: Pick<CalendarSyncRunResponse, 'counts'>): string {
  return CALENDAR_COUNT_LABELS.filter((item) => item.key === 'deadlinesExamined' || run.counts[item.key] > 0)
    .map((item) => `${number(run.counts[item.key])} ${run.counts[item.key] === 1 ? item.one : item.many}`)
    .join(' · ');
}

/** Esito in una riga: in attesa, motivo se non completata o saltata, conteggi se completata. */
export function calendarRunOutcomeText(run: CalendarSyncRunResponse): string {
  if (run.status === 'queued') return 'In attesa del worker.';
  if (run.outcomeCode !== null) return run.message ?? CALENDAR_OUTCOME[run.outcomeCode];
  return calendarCountsText(run);
}

// ——— Stato del collegamento ———

export interface CalendarIssue {
  kind: 'emergency-stop' | 'permission' | 'not-configured' | 'never-run' | 'unverified' | 'last-failed';
  text: string;
  /** Solo per `permission`: le operazioni da concedere all'agente, con livello e motivo del rifiuto. */
  missing?: Array<{ operationType: string; label: string; level: RiskLevel | null; reason: string }>;
  /** Solo per `permission`: la risorsa da indicare nella concessione. */
  resource?: string;
}

/** Esiti dell'ultima sincronizzazione che non dicono nulla del collegamento (li spiegano altre parti della pagina). */
const NOT_CONNECTION_OUTCOMES: readonly CalendarOutcomeCode[] = ['DENIED', 'ALREADY_RUNNING', 'NOT_CONFIGURED', 'UNCERTAIN', 'WORKER_STOPPED', 'WORKER_LOST', 'SYSTEM_SLEPT'];

/**
 * Problemi del collegamento, detti con ciò che l'API restituisce: arresto di emergenza, permessi dell'agente (con
 * l'elenco esatto di operazioni, livello e risorsa da concedere), credenziali configurate o no (dall'ultima
 * sincronizzazione arrivata al worker), mai provato, ultima non completata.
 */
export function calendarIssues(connection: CalendarConnectionResponse): CalendarIssue[] {
  const issues: CalendarIssue[] = [];
  const denied = connection.permission.checks.filter((check) => !check.allowed);
  if (denied.length > 0 && denied.every((check) => check.ruleCode === 'EMERGENCY_STOP')) {
    issues.push({
      kind: 'emergency-stop',
      text: "L'arresto di emergenza è attivo: il Governor nega letture e scritture del calendario finché il proprietario non lo toglie.",
    });
  } else if (!connection.permission.allowed) {
    // Le operazioni in ordine di CALENDAR_OPERATIONS (prima le letture, poi le scritture): l'elenco da concedere.
    const missing = CALENDAR_OPERATIONS.flatMap((operationType) => {
      const check = denied.find((item) => item.operationType === operationType);
      return check
        ? [
            {
              operationType,
              label: operationLabel(operationType),
              level: findOperationInfo(operationType)?.baseLevel ?? null,
              reason: ruleText(check.ruleCode) ?? check.reason,
            },
          ]
        : [];
    });
    issues.push({
      kind: 'permission',
      text: `L'agente ${connection.agentKey} non ha tutti i permessi per sincronizzare il calendario.`,
      missing,
      resource: connection.resource,
    });
  }
  if (connection.configured === 'no') {
    issues.push({
      kind: 'not-configured',
      text: "Credenziali non configurate: l'ultima sincronizzazione arrivata al worker non le ha trovate nel suo .env.",
    });
  } else if (connection.lastRun === null) {
    issues.push({ kind: 'never-run', text: 'Mai provato: nessuna sincronizzazione finora. Avviala con «Sincronizza ora».' });
  } else if (connection.configured === 'unknown') {
    issues.push({
      kind: 'unverified',
      text: 'Credenziali non ancora provate: nessuna sincronizzazione ha raggiunto Google. Lo si saprà alla prima che arriva al worker.',
    });
  } else if (connection.lastRun.status === 'failed' && connection.lastRun.outcomeCode !== null) {
    const code = connection.lastRun.outcomeCode;
    if (!NOT_CONNECTION_OUTCOMES.includes(code)) {
      issues.push({ kind: 'last-failed', text: `Ultima sincronizzazione non completata: ${CALENDAR_OUTCOME[code]}` });
    }
  }
  return issues;
}

const HEADLINE: Record<CalendarIssue['kind'], Label> = {
  'emergency-stop': { label: 'Arresto di emergenza', tone: 'danger' },
  permission: { label: 'Permessi non concessi', tone: 'warning' },
  'not-configured': { label: 'Credenziali non configurate', tone: 'warning' },
  'never-run': { label: 'Mai provato', tone: 'medium' },
  unverified: { label: 'Credenziali da verificare', tone: 'medium' },
  'last-failed': { label: 'Ultima sincronizzazione non completata', tone: 'warning' },
};

/** Titolo dello stato del collegamento: il primo problema, oppure «Pronto». */
export function calendarHeadline(connection: CalendarConnectionResponse): Label {
  const [first] = calendarIssues(connection);
  return first ? HEADLINE[first.kind] : { label: 'Pronto', tone: 'success' };
}
