import { type ConnectionKey, connectionSeriesSubject } from './connection-rules.js';
import { addDays, BUSINESS_TIME_ZONE, romeDate } from './deadline-rules.js';
import { OVERRIDE_RENEW_WINDOW_DAYS } from './model-rules.js';

// Regole pure delle notifiche Telegram al proprietario (puntata 22). Dai fatti (conteggi e identificativi di ciò che
// aspetta) agli avvisi dovuti con la loro chiave; silenzio notturno e ora di consegna nel fuso Europe/Rome;
// raggruppamento in un solo messaggio; riepilogo del mattino; ripresa dopo un errore transitorio.
// I testi sono frasi fisse in italiano: dipendono solo dai tipi e dai numeri, mai da un nome, un importo, un indirizzo,
// un oggetto o un identificativo. L'unico testo variabile è l'indirizzo pubblico dell'interfaccia, validato a parte.
// Telegram notifica e basta: niente di ciò che arriva da Telegram entra in queste regole (regole 3 e 11).

/** Tipi di avviso. `test` è l'avviso di prova chiesto dal proprietario. */
export const NOTIFICATION_KINDS = [
  'approval_pending',
  'action_uncertain',
  'action_uncertain_24h',
  'import_failed',
  'mail_failed',
  'calendar_failed',
  'emergency_stop_activated',
  'emergency_stop_released',
  'digest',
  'test',
  'model_budget_threshold',
  'agent_report_ready',
  'agent_report_failed',
  'model_override_expiring',
  'backup_failed',
  'agent_budget_threshold',
  'task_proposal_pending',
  'task_closure_pending',
  'task_questions_open',
  'task_heartbeat_stopped',
  'agent_report_skipped',
  'connection_refused',
  'connection_restored',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/**
 * Gruppi che il proprietario accende o spegne nelle preferenze. L'arresto di emergenza e la prova non hanno gruppo:
 * partono sempre (anche di notte).
 */
export const NOTIFICATION_GROUPS = ['approvals', 'uncertain', 'failures', 'digest', 'model_budget', 'agent_reports', 'model_overrides', 'backups', 'agent_tasks'] as const;
export type NotificationGroup = (typeof NOTIFICATION_GROUPS)[number];

export const NOTIFICATION_KIND_GROUP: Readonly<Record<NotificationKind, NotificationGroup | null>> = {
  approval_pending: 'approvals',
  action_uncertain: 'uncertain',
  action_uncertain_24h: 'uncertain',
  import_failed: 'failures',
  mail_failed: 'failures',
  calendar_failed: 'failures',
  emergency_stop_activated: null,
  emergency_stop_released: null,
  digest: 'digest',
  test: null,
  model_budget_threshold: 'model_budget',
  agent_report_ready: 'agent_reports',
  agent_report_failed: 'agent_reports',
  model_override_expiring: 'model_overrides',
  backup_failed: 'backups',
  // Tetto mensile dell'agente (puntata 86): nel gruppo della spesa dei modelli.
  agent_budget_threshold: 'model_budget',
  // Compiti degli agenti che aspettano il proprietario (puntata 92).
  task_proposal_pending: 'agent_tasks',
  task_closure_pending: 'agent_tasks',
  task_questions_open: 'agent_tasks',
  task_heartbeat_stopped: 'agent_tasks',
  // Rapporti pianificati che non partono e aspettano il proprietario (puntata 95).
  agent_report_skipped: 'agent_reports',
  // Credenziali rifiutate da un servizio, e il suo ritorno (puntata 97).
  connection_refused: 'failures',
  connection_restored: 'failures',
};

/** Tipi che partono subito anche nel silenzio notturno e anche con il loro gruppo spento. */
export const ALWAYS_DELIVERED_KINDS: readonly NotificationKind[] = ['emergency_stop_activated', 'emergency_stop_released', 'test'];

/** Prefisso della chiave per tipo: la chiave è unica per azienda (`<prefisso>:<identificativo>` o `digest:<data>`). */
export const NOTIFICATION_KEY_PREFIX: Readonly<Record<NotificationKind, string>> = {
  approval_pending: 'approval',
  action_uncertain: 'uncertain',
  action_uncertain_24h: 'uncertain-24h',
  import_failed: 'import-failed',
  mail_failed: 'mail-failed',
  calendar_failed: 'calendar-failed',
  emergency_stop_activated: 'emergency-stop',
  emergency_stop_released: 'emergency-stop',
  digest: 'digest',
  test: 'test',
  model_budget_threshold: 'model-budget',
  // Una sola chiave per rapporto, qualunque sia l'esito: al più un avviso per rapporto pianificato.
  agent_report_ready: 'agent-report',
  agent_report_failed: 'agent-report',
  // Una sola chiave per forzatura: una forzatura rinnovata è una riga nuova, con il suo avviso.
  model_override_expiring: 'model-override-expiring',
  // Una chiave per esecuzione non riuscita (copia o prova), oppure per copia riuscita diventata più vecchia di 24 ore.
  backup_failed: 'backup-failed',
  // `agent-budget:<AAAA-MM>:<agente>:<soglia>:<versione del tetto dell'agente>`.
  agent_budget_threshold: 'agent-budget',
  // Una chiave per compito proposto, per aggiornamento che propone la chiusura, per giro di domande (il suo primo
  // aggiornamento) e per episodio del battito fermo: `task-heartbeat:<id del salto>:<da quando, in millisecondi>`, perché
  // la riga del salto è una sola per compito e si riscrive quando il motivo cambia.
  task_proposal_pending: 'task-proposal',
  task_closure_pending: 'task-closure',
  task_questions_open: 'task-questions',
  task_heartbeat_stopped: 'task-heartbeat',
  // `report-skip:<primo turno della serie>:<motivo>`: una chiave per serie, finché il motivo è lo stesso.
  agent_report_skipped: 'report-skip',
  // `<prefisso>:<collegamento>:<primo rifiuto della serie>`: un avviso quando si ferma e uno quando torna, non uno per
  // tentativo.
  connection_refused: 'connection-refused',
  connection_restored: 'connection-restored',
};

/** Soglia del secondo avviso su un'azione incerta: la stessa di `UNCERTAIN_ESCALATION_HOURS` dell'API. */
export const NOTIFICATION_UNCERTAIN_ESCALATION_HOURS = 24;
/** Gli eventi (errori, arresto) si avvisano solo se avvenuti nelle ultime 24 ore (e dopo l'attivazione). */
export const NOTIFICATION_EVENT_LOOKBACK_HOURS = 24;
/** Il riepilogo matura solo entro tre ore dall'ora scelta (un worker fermo a lungo non lo manda a sera). */
export const DIGEST_WINDOW_MINUTES = 180;
/** Tentativi al massimo per un avviso dopo errori transitori certi (ogni tentativo è un messaggio nuovo). */
export const NOTIFICATION_MAX_ATTEMPTS = 3;
/** Attesa minima prima di riprovare dopo un errore transitorio, in secondi. */
export const NOTIFICATION_RETRY_MIN_SECONDS = 60;
/** Attesa massima accettata da `retry_after` (oltre si aspetta comunque questo tetto). */
export const NOTIFICATION_RETRY_MAX_SECONDS = 3600;

/**
 * Errori certi e transitori del fornitore: l'avviso si riprende con un messaggio nuovo (nuova azione logica). `NOT_SENT`
 * (puntata 112): la richiesta non è mai partita (nome del server non trovato, connessione rifiutata, rete assente); senza
 * `retry_after` si riprova dopo `NOTIFICATION_RETRY_MIN_SECONDS` = 60 s (valore proposto), con lo stesso tetto di
 * `NOTIFICATION_MAX_ATTEMPTS` tentativi; mai «da riconfigurare».
 */
export const TRANSIENT_SEND_ERRORS: readonly string[] = ['RATE_LIMITED', 'NOT_SENT'];
/** Errori che chiedono di riconfigurare il bot: nessuna ripresa, stato del collegamento «da riconfigurare». */
export const RECONFIGURE_SEND_ERRORS: readonly string[] = ['UNAUTHORIZED', 'BOT_BLOCKED', 'CHAT_NOT_FOUND', 'CHAT_UNAVAILABLE', 'NOT_CONFIGURED'];

/**
 * Pagina della dashboard (percorso relativo) a cui porta ciascun tipo. Pagine che richiedono l'accesso. Un filtro
 * nell'indirizzo è ammesso solo qui, come testo costante: mai un dato.
 */
export const NOTIFICATION_LINK_PATH: Readonly<Record<NotificationKind, string>> = {
  approval_pending: '/approvazioni',
  action_uncertain: '/impostazioni/registro',
  action_uncertain_24h: '/impostazioni/registro',
  import_failed: '/fatture/importazioni',
  mail_failed: '/posta/letture',
  calendar_failed: '/calendario/sincronizzazioni',
  emergency_stop_activated: '/impostazioni',
  emergency_stop_released: '/impostazioni',
  digest: '/scadenze',
  test: '/impostazioni',
  model_budget_threshold: '/impostazioni/modelli/spesa',
  // Il messaggio porta alla scheda del rapporto (`/rapporti/<id>`); questo è il rimando generico (elenco).
  agent_report_ready: '/rapporti',
  agent_report_failed: '/rapporti',
  model_override_expiring: '/impostazioni/modelli/forzature',
  backup_failed: '/impostazioni/backup',
  agent_budget_threshold: '/impostazioni/modelli/spesa',
  // I compiti proposti stanno in cima all'elenco; chiusure e domande si vedono col loro filtro; il battito fermo è in
  // «Compiti saltati».
  task_proposal_pending: '/compiti',
  task_closure_pending: '/compiti?chiusura=true',
  task_questions_open: '/compiti?domande=true',
  task_heartbeat_stopped: '/impostazioni/battito',
  agent_report_skipped: '/rapporti',
  // Scheda dei collegamenti, con che cosa è fermo e che cosa fare per ciascuno.
  connection_refused: '/impostazioni#collegamenti',
  connection_restored: '/impostazioni#collegamenti',
};

// ---------------------------------------------------------------------------------------------------------------
// Preferenze
// ---------------------------------------------------------------------------------------------------------------

export interface NotificationSettings {
  enabled: Readonly<Record<NotificationGroup, boolean>>;
  /** Inizio del silenzio notturno, in minuti dalla mezzanotte di Roma (0–1439). */
  quietStartMinute: number;
  /** Fine del silenzio notturno; uguale all'inizio ⇒ nessun silenzio. */
  quietEndMinute: number;
  /** Ora del riepilogo del mattino, in minuti dalla mezzanotte di Roma; mai dentro il silenzio. */
  digestMinute: number;
}

/** Valori predefiniti: tutto acceso, silenzio 21:00–07:00, riepilogo alle 07:30 (roadmap: «briefing 07:30»). */
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = Object.freeze({
  enabled: Object.freeze({ approvals: true, uncertain: true, failures: true, digest: true, model_budget: true, agent_reports: true, model_overrides: true, backups: true, agent_tasks: true }),
  quietStartMinute: 21 * 60,
  quietEndMinute: 7 * 60,
  digestMinute: 7 * 60 + 30,
});

const MINUTES_PER_DAY = 24 * 60;
const isMinute = (value: number) => Number.isInteger(value) && value >= 0 && value < MINUTES_PER_DAY;

/** Vero se il minuto cade nel silenzio [inizio, fine), anche a cavallo della mezzanotte. */
export function minuteInQuiet(minute: number, settings: Pick<NotificationSettings, 'quietStartMinute' | 'quietEndMinute'>): boolean {
  const { quietStartMinute: start, quietEndMinute: end } = settings;
  if (start === end) return false;
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

export type NotificationSettingsIssue = 'MINUTE_INVALID' | 'DIGEST_IN_QUIET_HOURS';

/** Controllo delle preferenze (lo stesso vincolo è nel database). */
export function checkNotificationSettings(settings: NotificationSettings): { ok: true } | { ok: false; issue: NotificationSettingsIssue; field: string } {
  for (const field of ['quietStartMinute', 'quietEndMinute', 'digestMinute'] as const) {
    if (!isMinute(settings[field])) return { ok: false, issue: 'MINUTE_INVALID', field };
  }
  if (minuteInQuiet(settings.digestMinute, settings)) return { ok: false, issue: 'DIGEST_IN_QUIET_HOURS', field: 'digestMinute' };
  return { ok: true };
}

/** `HH:MM` ⇒ minuti dalla mezzanotte, oppure null. */
export function parseClockTime(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** Minuti dalla mezzanotte ⇒ `HH:MM`. */
export function formatClockTime(minute: number): string {
  if (!isMinute(minute)) throw new Error(`Minuto non valido: ${minute}`);
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Ora di Roma
// ---------------------------------------------------------------------------------------------------------------

const romeClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: BUSINESS_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Minuti dalla mezzanotte a Roma per l'istante indicato (cambio d'ora compreso). */
export function romeMinuteOfDay(instant: Date): number {
  const parts = Object.fromEntries(romeClock.formatToParts(instant).map((part) => [part.type, part.value]));
  return Number(parts.hour) * 60 + Number(parts.minute);
}

/** Scarto di Roma rispetto a UTC, in minuti, nell'istante indicato (+60 d'inverno, +120 d'estate). */
function romeOffsetMinutes(instant: number): number {
  const date = new Date(instant);
  const local = romeDate(date);
  const [y, m, d] = local.split('-').map(Number) as [number, number, number];
  const minute = romeMinuteOfDay(date);
  const asUtc = Date.UTC(y, m - 1, d, Math.floor(minute / 60), minute % 60);
  const truncated = Math.floor(instant / 60_000) * 60_000;
  return Math.round((asUtc - truncated) / 60_000);
}

/**
 * Istante UTC dell'ora locale di Roma `minute` nel giorno `date` (`AAAA-MM-GG`). Un'ora che non esiste (la notte in cui
 * l'orologio salta avanti) diventa il primo istante valido dopo il salto; un'ora che esiste due volte (la notte in cui
 * torna indietro) è la prima delle due.
 */
export function romeInstant(date: string, minute: number): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const naive = Date.UTC(y, m - 1, d, Math.floor(minute / 60), minute % 60);
  // Due candidati con gli scarti possibili; il primo che, riletto, dà la stessa ora locale.
  const offsets = [...new Set([romeOffsetMinutes(naive - 3 * 3_600_000), romeOffsetMinutes(naive + 3 * 3_600_000)])].sort(
    (a, b) => b - a,
  );
  for (const offset of offsets) {
    const candidate = new Date(naive - offset * 60_000);
    if (romeDate(candidate) === date && romeMinuteOfDay(candidate) === minute) return candidate;
  }
  // Ora inesistente: lo stesso orologio con lo scarto d'inverno cade subito dopo il salto.
  return new Date(naive - Math.min(...offsets) * 60_000);
}

/** Vero se l'istante cade nel silenzio notturno delle preferenze. */
export function isQuietTime(instant: Date, settings: NotificationSettings): boolean {
  return minuteInQuiet(romeMinuteOfDay(instant), settings);
}

/** Primo istante, a partire da `instant`, in cui il silenzio è finito (l'istante stesso se non è nel silenzio). */
export function quietEndAfter(instant: Date, settings: NotificationSettings): Date {
  if (!isQuietTime(instant, settings)) return instant;
  const today = romeDate(instant);
  const minute = romeMinuteOfDay(instant);
  const date = minute < settings.quietEndMinute ? today : addDays(today, 1);
  return romeInstant(date, settings.quietEndMinute);
}

/** Quando un avviso maturato in `maturedAt` è dovuto: subito, oppure alla fine del silenzio notturno. */
export function notificationDueAt(kind: NotificationKind, maturedAt: Date, settings: NotificationSettings): Date {
  return ALWAYS_DELIVERED_KINDS.includes(kind) ? maturedAt : quietEndAfter(maturedAt, settings);
}

// ---------------------------------------------------------------------------------------------------------------
// Fatti e avvisi dovuti
// ---------------------------------------------------------------------------------------------------------------

/** Conteggi del riepilogo del mattino: solo numeri. */
export interface DigestCounts {
  /** Scadenze aperte con data oggi. */
  dueToday: number;
  /** Scadenze aperte già passate. */
  overdue: number;
  /** Richieste di consenso in attesa. */
  approvalsPending: number;
  /** Azioni con esito incerto nel registro (tutte, come il conteggio della Home). */
  uncertainActions: number;
  /**
   * Segnali attivi del cruscotto dell'amministrazione (anno in corso), solo il numero; null se il calcolo non è
   * riuscito: il riepilogo parte senza quella riga.
   */
  signals: number | null;
  /**
   * Collegamenti ancora da rinnovare (puntata 97), solo il numero. Assente o null se la lettura non è riuscita; la riga
   * c'è solo se è maggiore di zero.
   */
  connections?: number | null;
}

/**
 * Stato letto dal database in un giro di controllo: solo identificativi, istanti e conteggi, nessun contenuto.
 * Le azioni incerte escludono le notifiche stesse (niente ciclo).
 */
export interface NotificationFacts {
  pendingApprovalIds: readonly string[];
  uncertainActions: readonly { ledgerId: string; uncertainSince: Date }[];
  failedRuns: readonly { source: 'import' | 'mail' | 'calendar'; runId: string; finishedAt: Date }[];
  emergencyStopEvents: readonly { auditEventId: string; kind: 'activated' | 'released'; at: Date }[];
  /** Presente solo se il riepilogo di oggi è dovuto (lo dice `digestDueDate`). */
  digest: DigestCounts | null;
  /**
   * Spesa dei modelli nel mese in corso rispetto al tetto in vigore (assente senza tetto): l'impegnato (costo delle
   * chiamate chiuse più le prenotazioni aperte) e le soglie raggiunte. Facoltativo: assente ⇒ nessun avviso di spesa.
   */
  budget?: BudgetFacts | null;
  /**
   * Rapporti PIANIFICATI degli agenti finiti dopo l'attivazione del canale e nelle ultime 24 ore (mai quelli chiesti a
   * mano): un avviso per rapporto. Facoltativo: assente ⇒ nessun avviso di rapporto.
   */
  scheduledReports?: readonly ScheduledReportFact[] | null;
  /**
   * Forzature dei modelli ATTIVE (non revocate, non superate da un cambio d'assegnazione né da una forzatura più recente
   * della stessa terna, non scadute) entrate nella finestra del rinnovo: un avviso per forzatura, solo il conteggio nel
   * messaggio. Facoltativo: assente ⇒ nessun avviso, e un avviso in attesa di questo tipo non è più vero.
   */
  expiringOverrideIds?: readonly string[] | null;
  /**
   * Problemi dei backup (migrazione 0062): esecuzioni non riuscite (copia o prova di ripristino) finite dopo
   * l'attivazione del canale e nelle ultime 24 ore, e la copia riuscita più recente diventata vecchia secondo
   * `backupStaleCode` (l'identificativo è quello della copia, così l'avviso parte una volta per copia). Facoltativo:
   * assente ⇒ nessun avviso.
   */
  backupProblemIds?: readonly string[] | null;
  /** Avvisi «copia vecchia» in attesa la cui copia non è più l'ultima riuscita: superati, non partono. */
  supersededBackupIds?: readonly string[] | null;
  /**
   * L'ultima copia riuscita, quando adesso non è vecchia per la regola (una copia è in corso o sta per partire): un suo
   * avviso già in attesa aspetta, senza essere superato. Null altrimenti.
   */
  heldBackupId?: string | null;
  /**
   * Spesa del mese degli agenti con un tetto proprio (puntata 86): una voce per agente con le soglie raggiunte (80 e 100).
   * Facoltativo: assente ⇒ nessun avviso del tetto degli agenti.
   */
  agentBudgets?: readonly AgentBudgetFacts[] | null;
  /**
   * Compiti degli agenti che aspettano il proprietario (puntata 92): solo identificativi e istanti, mai titoli, agenti o
   * testi. Facoltativo: assente ⇒ nessun avviso, e un avviso in attesa di questi tipi non è più vero.
   */
  agentTasks?: AgentTaskNoticeFacts | null;
  /**
   * Serie di turni saltati dei rapporti pianificati, con la pianificazione accesa, per un motivo che solo il proprietario
   * può togliere (puntata 95): solo identificativi e codici. Facoltativo: assente ⇒ nessun avviso, e un avviso in attesa
   * di questo tipo non è più vero.
   */
  skippedReports?: readonly SkippedReportFact[] | null;
  /**
   * Collegamenti con le credenziali rifiutate, o tornati a funzionare (puntata 97). Null o assente ⇒ lettura non riuscita:
   * in questo giro nessun avviso nuovo, e quelli in attesa aspettano il giro dopo (non si sa se sono ancora veri).
   */
  connections?: ConnectionNoticeFacts | null;
}

/** Una serie di rifiuti di un collegamento: solo il suo nome chiuso e l'identificativo del primo rifiuto. */
export interface ConnectionSeriesFact {
  connection: ConnectionKey;
  firstRefusedId: string;
}

export interface ConnectionNoticeFacts {
  /** Collegamenti da rinnovare adesso, con la serie in corso. */
  refused: readonly ConnectionSeriesFact[];
  /**
   * Collegamenti che funzionano dopo una serie di rifiuti. `notify`: può far nascere l'avviso adesso, cioè l'avviso di
   * rifiuto di quella serie è stato inviato e il ritorno è recente; falso ⇒ tiene solo vero un avviso già nato.
   */
  restored: readonly (ConnectionSeriesFact & { notify: boolean })[];
}

/** Una serie aperta di turni saltati (`reportSkipSeries`). */
export interface SkippedReportFact {
  /** Primo turno della serie. */
  turnId: string;
  /** Motivo, un codice chiuso. */
  code: string;
  /**
   * Può far nascere l'avviso adesso: l'ultimo turno è saltato per questo motivo, dopo l'attivazione del canale e nelle
   * ultime 24 ore. Falso ⇒ tiene solo vero un avviso già nato.
   */
  notify: boolean;
}

/** Parte variabile della chiave di una serie: `<primo turno>:<motivo>`. */
export const skippedReportSubject = (fact: Pick<SkippedReportFact, 'turnId' | 'code'>): string => `${fact.turnId}:${fact.code}`;

/** Compiti che aspettano il proprietario, ognuno dalla regola unica del suo fatto. */
export interface AgentTaskNoticeFacts {
  /** Compiti proposti e non ancora decisi. */
  proposedTaskIds: readonly string[];
  /** Aggiornamenti che propongono una chiusura ancora da decidere (`agentTaskClosureState`). */
  closureReportIds: readonly string[];
  /** Primo aggiornamento di ogni giro di domande aperto (`openAgentTaskQuestions`). */
  questionReportIds: readonly string[];
  /** Salti del battito che solo il proprietario può togliere, fermi da almeno `HEARTBEAT_STOPPED_NOTICE_MINUTES`. */
  stoppedHeartbeats: readonly StoppedHeartbeatFact[];
}

/** Un episodio di battito fermo: la riga del salto e da quando vale il suo motivo. */
export interface StoppedHeartbeatFact {
  skipId: string;
  since: Date;
}

/** Parte variabile della chiave di un episodio di battito fermo: `<id del salto>:<da quando, in millisecondi>`. */
export const stoppedHeartbeatSubject = (fact: StoppedHeartbeatFact): string => `${fact.skipId}:${fact.since.getTime()}`;

/** Agenti con un tetto proprio e il loro nome fisso nei messaggi (mai un testo variabile). */
export const AGENT_BUDGET_NOTICE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  ceo: 'del CEO',
  cfo: 'del CFO',
  cmo: 'del CMO',
  cto: 'del CTO',
  rnd: "dell'R&D",
});

/** Spesa del mese di un agente rispetto al suo tetto: solo numeri, la chiave dell'agente e la versione del suo tetto. */
export interface AgentBudgetFacts {
  agentKey: string;
  versionId: string;
  /** Mese a Roma, `AAAA-MM`. */
  month: string;
  /** Impegnato dell'agente nel mese, euro con quattro decimali. */
  committedEur: string;
  /** Tetto del mese dell'agente, euro con due decimali (maggiore di zero: un tetto zero non avvisa, l'agente è fermo). */
  limitEur: string;
  /** Soglie raggiunte (80 e 100), in ordine crescente. */
  crossed: readonly number[];
}

/** Numeri di un avviso del tetto di un agente, salvati con l'avviso (non cambiano dopo). */
export interface AgentBudgetNoticeNumbers {
  month: string;
  agentKey: string;
  threshold: number;
  committedEur: string;
  limitEur: string;
}

/** Un rapporto pianificato finito: solo identificativo, compito e codici chiusi (mai il testo del modello). */
export interface ScheduledReportFact {
  reportId: string;
  taskKey: string;
  outcome: 'completed' | 'failed' | 'denied';
  /** Stato scritto nel rapporto completato (`ok`, `attention`, `critical`); altro o assente ⇒ ignorato. */
  level: string | null;
  /** Codice d'esito di un rapporto non riuscito. */
  outcomeCode: string | null;
}

// ---------------------------------------------------------------------------------------------------------------
// Rapporti pianificati: codici chiusi e testi fissi
// ---------------------------------------------------------------------------------------------------------------

/** Compiti di rapporto che possono avvisare, con il loro nome fisso nel messaggio. */
export const REPORT_NOTICE_TASK_NAMES: Readonly<Record<string, string>> = Object.freeze({
  'ceo.briefing': 'Briefing del mattino',
  'ceo.evening_report': 'Rapporto della sera',
  'cto.system_report': 'Rapporto tecnico del CTO',
  'rnd.weekly_review': 'Rassegna settimanale della ricerca',
  'ceo.task_planning': 'Proposte di compito del CEO',
});
export const REPORT_NOTICE_TASK_KEYS = Object.keys(REPORT_NOTICE_TASK_NAMES) as readonly string[];

/** Stato del rapporto completato: lo `status` validato dallo schema della risposta (un codice, non testo libero). */
export const REPORT_NOTICE_LEVELS = ['ok', 'attention', 'critical'] as const;
export type ReportNoticeLevel = (typeof REPORT_NOTICE_LEVELS)[number];

/** Motivo di un rapporto non riuscito, ridotto a un insieme chiuso dal codice d'esito. */
export const REPORT_FAILURE_REASONS = ['budget', 'emergency_stop', 'model', 'region', 'provider', 'output', 'expired', 'input', 'other'] as const;
export type ReportFailureReason = (typeof REPORT_FAILURE_REASONS)[number];

const REPORT_REASON_OF_CODE: Readonly<Record<string, ReportFailureReason>> = {
  EMERGENCY_STOP: 'emergency_stop',
  AGENT_INACTIVE: 'model',
  TASK_UNKNOWN: 'model',
  TASK_NOT_OF_AGENT: 'model',
  MODEL_NOT_ASSIGNED: 'model',
  MODEL_INACTIVE: 'model',
  MODEL_CAPABILITY_MISSING: 'model',
  PROVIDER_NOT_CONFIGURED: 'model',
  MODEL_REGION_UNKNOWN: 'region',
  MODEL_DATA_CLASS_DENIED: 'region',
  RATE_LIMITED: 'provider',
  OVERLOADED: 'provider',
  TIMEOUT: 'provider',
  NETWORK: 'provider',
  AUTH: 'provider',
  INVALID_REQUEST: 'provider',
  CONTEXT_TOO_LONG: 'provider',
  UNKNOWN: 'provider',
  MODEL_REFUSED: 'provider',
  OUTPUT_INVALID: 'output',
  LEASE_EXPIRED: 'expired',
  QUEUE_EXPIRED: 'expired',
  WORKER_STOPPED: 'expired',
  WORKER_LOST: 'expired',
  INPUT_INVALID: 'input',
  INPUT_TOO_LARGE: 'input',
};

/** Codice d'esito ⇒ motivo chiuso: i rifiuti del tetto (`BUDGET_*`) sono `budget`; sconosciuto o assente ⇒ `other`. */
export function reportFailureReason(outcomeCode: string | null | undefined): ReportFailureReason {
  if (!outcomeCode) return 'other';
  if (outcomeCode.startsWith('BUDGET_')) return 'budget';
  return Object.hasOwn(REPORT_REASON_OF_CODE, outcomeCode) ? (REPORT_REASON_OF_CODE[outcomeCode] as ReportFailureReason) : 'other';
}

/** Stato letto ⇒ codice chiuso, oppure null. */
export function reportNoticeLevel(value: unknown): ReportNoticeLevel | null {
  return typeof value === 'string' && (REPORT_NOTICE_LEVELS as readonly string[]).includes(value) ? (value as ReportNoticeLevel) : null;
}

/** Numeri di un avviso di rapporto, salvati con l'avviso (non cambiano dopo): solo codici chiusi e l'identificativo. */
export interface ReportNoticeNumbers {
  reportId: string;
  taskKey: string;
  /** Solo per il rapporto pronto (null se lo stato non si legge). */
  level: ReportNoticeLevel | null;
  /** Solo per il rapporto non riuscito. */
  reason: ReportFailureReason | null;
}

/** Spesa dei modelli del mese: solo numeri e la versione del tetto. */
export interface BudgetFacts {
  versionId: string;
  /** Mese a Roma, `AAAA-MM`. */
  month: string;
  /** Impegnato nel mese, euro con quattro decimali. */
  committedEur: string;
  /** Tetto del mese, euro con due decimali. */
  limitEur: string;
  /** Soglie raggiunte (allarmi e 100 = blocco), in ordine crescente. */
  crossed: readonly number[];
}

/** Numeri di un avviso di soglia, salvati con l'avviso (non cambiano dopo). */
export interface BudgetNoticeNumbers {
  month: string;
  threshold: number;
  committedEur: string;
  limitEur: string;
}

export interface NotificationDraft {
  kind: NotificationKind;
  key: string;
  /** Identificativo di ciò che l'avviso riguarda (consenso, riga del registro, esecuzione, evento dell'audit). */
  subjectId: string | null;
  status: 'pending' | 'skipped';
  maturedAt: Date;
  dueAt: Date;
  digest: DigestCounts | null;
  /** Solo per l'avviso di soglia della spesa dei modelli. */
  budget: BudgetNoticeNumbers | null;
  /** Solo per gli avvisi dei rapporti pianificati. */
  report: ReportNoticeNumbers | null;
  /** Solo per l'avviso del tetto di un agente (assente sugli altri). */
  agentBudget?: AgentBudgetNoticeNumbers;
}

export const notificationKey = (kind: NotificationKind, subject: string): string => `${NOTIFICATION_KEY_PREFIX[kind]}:${subject}`;

/**
 * Data (a Roma) del riepilogo dovuto adesso, oppure null: acceso, ora passata da meno di `DIGEST_WINDOW_MINUTES`, fuori
 * dal silenzio. Se il riepilogo di quel giorno esiste già, non si rifà (lo decide la chiave).
 */
export function digestDueDate(now: Date, settings: NotificationSettings): string | null {
  if (!settings.enabled.digest || isQuietTime(now, settings)) return null;
  const minute = romeMinuteOfDay(now);
  const elapsed = minute - settings.digestMinute;
  return elapsed >= 0 && elapsed < DIGEST_WINDOW_MINUTES ? romeDate(now) : null;
}

const UNCERTAIN_ESCALATION_MS = NOTIFICATION_UNCERTAIN_ESCALATION_HOURS * 3_600_000;

/**
 * Avvisi da creare in questo giro: quelli dovuti dai fatti che non hanno ancora una chiave. Un tipo spento nasce
 * `skipped` (così riaccenderlo non avvisa del passato). Idempotente: stessi fatti e stesse chiavi ⇒ nessun avviso nuovo.
 */
export function planNotifications(input: {
  facts: NotificationFacts;
  existingKeys: ReadonlySet<string>;
  settings: NotificationSettings;
  now: Date;
}): NotificationDraft[] {
  const { facts, existingKeys, settings, now } = input;
  const drafts: NotificationDraft[] = [];
  const seen = new Set<string>();
  const add = (
    kind: NotificationKind,
    subject: string,
    subjectId: string | null,
    digest: DigestCounts | null = null,
    budget: BudgetNoticeNumbers | null = null,
    report: ReportNoticeNumbers | null = null,
    agentBudget: AgentBudgetNoticeNumbers | null = null,
  ) => {
    const key = notificationKey(kind, subject);
    if (existingKeys.has(key) || seen.has(key)) return;
    seen.add(key);
    const group = NOTIFICATION_KIND_GROUP[kind];
    drafts.push({
      kind,
      key,
      subjectId,
      status: group !== null && !settings.enabled[group] ? 'skipped' : 'pending',
      maturedAt: now,
      dueAt: notificationDueAt(kind, now, settings),
      digest,
      budget,
      report,
      ...(agentBudget ? { agentBudget } : {}),
    });
  };
  for (const event of facts.emergencyStopEvents) {
    add(event.kind === 'activated' ? 'emergency_stop_activated' : 'emergency_stop_released', event.auditEventId, event.auditEventId);
  }
  for (const id of facts.pendingApprovalIds) add('approval_pending', id, id);
  for (const action of facts.uncertainActions) {
    add('action_uncertain', action.ledgerId, action.ledgerId);
    if (now.getTime() - action.uncertainSince.getTime() > UNCERTAIN_ESCALATION_MS) {
      add('action_uncertain_24h', action.ledgerId, action.ledgerId);
    }
  }
  const failedKind = { import: 'import_failed', mail: 'mail_failed', calendar: 'calendar_failed' } as const;
  for (const run of facts.failedRuns) add(failedKind[run.source], run.runId, run.runId);
  const digestDate = digestDueDate(now, settings);
  if (digestDate !== null && facts.digest) add('digest', digestDate, null, facts.digest);
  // Spesa dei modelli: un avviso per mese, soglia e versione del tetto (chiave `model-budget:<mese>:<soglia>:<versione>`).
  // Se nello stesso giro si superano più soglie nascono tutti gli avvisi, ma il messaggio dice solo la più alta.
  const budget = facts.budget;
  if (budget) {
    for (const threshold of budget.crossed) {
      add('model_budget_threshold', `${budget.month}:${threshold}:${budget.versionId}`, budget.versionId, null, {
        month: budget.month,
        threshold,
        committedEur: budget.committedEur,
        limitEur: budget.limitEur,
      });
    }
  }
  // Rapporti pianificati: un avviso per rapporto (chiave `agent-report:<id>`), pronto o non riuscito. Compiti fuori
  // dall'elenco chiuso non avvisano.
  for (const fact of facts.scheduledReports ?? []) {
    if (!REPORT_NOTICE_TASK_KEYS.includes(fact.taskKey)) continue;
    const ready = fact.outcome === 'completed';
    add(ready ? 'agent_report_ready' : 'agent_report_failed', fact.reportId, fact.reportId, null, null, {
      reportId: fact.reportId,
      taskKey: fact.taskKey,
      level: ready ? reportNoticeLevel(fact.level) : null,
      reason: ready ? null : reportFailureReason(fact.outcomeCode),
    });
  }
  // Forzature in scadenza: un avviso per forzatura (chiave `model-override-expiring:<id>`), una volta sola.
  for (const id of facts.expiringOverrideIds ?? []) add('model_override_expiring', id, id);
  // Backup: un avviso per esecuzione non riuscita o per copia diventata troppo vecchia, una volta sola.
  for (const id of facts.backupProblemIds ?? []) add('backup_failed', id, id);
  // Tetto mensile degli agenti: un avviso per mese, agente, soglia e versione del suo tetto. Agenti fuori dall'elenco
  // chiuso non avvisano.
  for (const agent of facts.agentBudgets ?? []) {
    if (!Object.hasOwn(AGENT_BUDGET_NOTICE_NAMES, agent.agentKey)) continue;
    for (const threshold of agent.crossed) {
      add('agent_budget_threshold', `${agent.month}:${agent.agentKey}:${threshold}:${agent.versionId}`, agent.versionId, null, null, null, {
        month: agent.month,
        agentKey: agent.agentKey,
        threshold,
        committedEur: agent.committedEur,
        limitEur: agent.limitEur,
      });
    }
  }
  // Compiti degli agenti (puntata 92): uno per proposta, per chiusura, per giro di domande, per episodio di battito fermo.
  const tasks = facts.agentTasks;
  if (tasks) {
    for (const id of tasks.proposedTaskIds) add('task_proposal_pending', id, id);
    for (const id of tasks.closureReportIds) add('task_closure_pending', id, id);
    for (const id of tasks.questionReportIds) add('task_questions_open', id, id);
    for (const stopped of tasks.stoppedHeartbeats) add('task_heartbeat_stopped', stoppedHeartbeatSubject(stopped), stopped.skipId);
  }
  // Rapporti pianificati saltati (puntata 95): uno per serie, non per giorno.
  for (const series of facts.skippedReports ?? []) if (series.notify) add('agent_report_skipped', skippedReportSubject(series), series.turnId);
  // Collegamenti (puntata 97): uno quando il servizio rifiuta le credenziali, uno quando tornano a funzionare.
  for (const fact of facts.connections?.refused ?? []) add('connection_refused', connectionSeriesSubject(fact), fact.firstRefusedId);
  for (const fact of facts.connections?.restored ?? []) if (fact.notify) add('connection_restored', connectionSeriesSubject(fact), fact.firstRefusedId);
  return drafts;
}

/**
 * Un avviso in attesa è ancora vero? Consenso non più in attesa, azione non più incerta, forzatura non più attiva in
 * scadenza (revocata, rinnovata, superata, già scaduta), compito o chiusura già decisi, domande a cui il proprietario ha
 * risposto, battito ripartito o fermo per un altro motivo, rapporti pianificati ripartiti o fermi per un altro motivo,
 * collegamento tornato (o rotto di nuovo, per l'avviso del ritorno) ⇒ no (diventa `obsolete` e non parte: il messaggio
 * direbbe una cosa falsa). Errori, arresto, riepilogo e prova restano veri. Del battito, dei turni e dei collegamenti
 * serve anche la chiave: la riga è la stessa, l'episodio, il motivo o il collegamento no.
 */
export function stillRelevant(
  notice: { kind: NotificationKind; subjectId: string | null; key?: string },
  facts: Pick<NotificationFacts, 'pendingApprovalIds' | 'uncertainActions' | 'expiringOverrideIds' | 'agentTasks' | 'skippedReports' | 'connections' | 'supersededBackupIds'>,
): boolean {
  if (notice.kind === 'backup_failed') return notice.subjectId === null || !(facts.supersededBackupIds ?? []).includes(notice.subjectId);
  if (notice.kind === 'connection_refused' || notice.kind === 'connection_restored') {
    if (!facts.connections) return true;
    const kind = notice.kind;
    const series: readonly ConnectionSeriesFact[] = kind === 'connection_refused' ? facts.connections.refused : facts.connections.restored;
    return series.some((fact) => notificationKey(kind, connectionSeriesSubject(fact)) === notice.key);
  }
  if (notice.kind === 'agent_report_skipped') {
    return (facts.skippedReports ?? []).some((series) => notificationKey('agent_report_skipped', skippedReportSubject(series)) === notice.key);
  }
  if (notice.kind === 'task_proposal_pending') return notice.subjectId !== null && (facts.agentTasks?.proposedTaskIds ?? []).includes(notice.subjectId);
  if (notice.kind === 'task_closure_pending') return notice.subjectId !== null && (facts.agentTasks?.closureReportIds ?? []).includes(notice.subjectId);
  if (notice.kind === 'task_questions_open') return notice.subjectId !== null && (facts.agentTasks?.questionReportIds ?? []).includes(notice.subjectId);
  if (notice.kind === 'task_heartbeat_stopped') {
    return (facts.agentTasks?.stoppedHeartbeats ?? []).some((stopped) => notificationKey('task_heartbeat_stopped', stoppedHeartbeatSubject(stopped)) === notice.key);
  }
  if (notice.kind === 'model_override_expiring') {
    return notice.subjectId !== null && (facts.expiringOverrideIds ?? []).includes(notice.subjectId);
  }
  if (notice.kind === 'approval_pending') return notice.subjectId !== null && facts.pendingApprovalIds.includes(notice.subjectId);
  if (notice.kind === 'action_uncertain' || notice.kind === 'action_uncertain_24h') {
    return notice.subjectId !== null && facts.uncertainActions.some((action) => action.ledgerId === notice.subjectId);
  }
  return true;
}

/** Vero se l'avviso, ancora valido, adesso deve aspettare: la copia dovuta è in corso o sta per partire. */
export function noticeOnHold(notice: { kind: NotificationKind; subjectId: string | null }, facts: Pick<NotificationFacts, 'heldBackupId'>): boolean {
  return notice.kind === 'backup_failed' && notice.subjectId !== null && notice.subjectId === (facts.heldBackupId ?? null);
}

/** Avviso in attesa di consegna (stato `pending`). */
export interface PendingNotice {
  id: string;
  kind: NotificationKind;
  dueAt: Date;
}

/** Vero se il tipo è spento nelle preferenze (arresto di emergenza e prova non si spengono). */
export function kindDisabled(kind: NotificationKind, settings: Pick<NotificationSettings, 'enabled'>): boolean {
  const group = NOTIFICATION_KIND_GROUP[kind];
  return group !== null && !settings.enabled[group];
}

/**
 * Avvisi da mandare adesso, tutti in un solo messaggio: dovuti (`dueAt` passato), con il tipo acceso e fuori dal
 * silenzio notturno; di notte solo l'arresto di emergenza e la prova.
 */
export function deliverableNotices<T extends PendingNotice>(pending: readonly T[], now: Date, settings: NotificationSettings): T[] {
  const quiet = isQuietTime(now, settings);
  return pending.filter(
    (notice) =>
      notice.dueAt.getTime() <= now.getTime() &&
      !kindDisabled(notice.kind, settings) &&
      (ALWAYS_DELIVERED_KINDS.includes(notice.kind) || !quiet),
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Testi
// ---------------------------------------------------------------------------------------------------------------

/** Riga di un messaggio: un tipo e quanti avvisi di quel tipo. Spesa dei modelli e rapporti hanno righe a parte. */
export interface NotificationLine {
  kind: Exclude<NotificationKind, 'digest' | 'model_budget_threshold' | 'agent_report_ready' | 'agent_report_failed' | 'agent_budget_threshold'>;
  count: number;
}

/** Contenuto di un messaggio: righe per tipo, riepilogo facoltativo. Ricostruibile dagli avvisi raggruppati. */
export interface NotificationMessageContent {
  lines: readonly NotificationLine[];
  digest: DigestCounts | null;
  /** Avviso di spesa dei modelli: solo quello della soglia più alta raggruppata nel messaggio. Facoltativo. */
  budget?: BudgetNoticeNumbers | null;
  /** Rapporti pianificati: al più `REPORT_NOTICE_MAX_LINES` righe, i più recenti per primi. Facoltativo. */
  reports?: readonly ReportNoticeNumbers[];
  /** Rapporti raggruppati oltre il tetto delle righe: solo il numero, con il rimando all'elenco. */
  moreReports?: number;
  /** Tetto degli agenti: una riga per agente, la soglia più alta raggruppata nel messaggio. Facoltativo. */
  agentBudgets?: readonly AgentBudgetNoticeNumbers[];
}

/** Righe di rapporto al più in un messaggio (il resto si conta): il testo resta sotto il limite di Telegram. */
export const REPORT_NOTICE_MAX_LINES = 5;

/** Ordine delle righe nel messaggio: prima l'arresto, poi ciò che chiede un'azione, poi gli errori, il riepilogo. */
const LINE_ORDER: readonly NotificationKind[] = [
  'emergency_stop_activated',
  'emergency_stop_released',
  'approval_pending',
  'action_uncertain_24h',
  'action_uncertain',
  'task_proposal_pending',
  'task_closure_pending',
  'task_questions_open',
  'task_heartbeat_stopped',
  'agent_report_skipped',
  'connection_refused',
  'import_failed',
  'mail_failed',
  'calendar_failed',
  'connection_restored',
  'model_budget_threshold',
  'agent_budget_threshold',
  'model_override_expiring',
  'backup_failed',
  'agent_report_ready',
  'agent_report_failed',
  'test',
  'digest',
];

/**
 * Contenuto del messaggio dagli avvisi raggruppati. Un'azione che ha nello stesso messaggio sia il primo avviso sia
 * quello delle 24 ore si conta solo nel secondo. Più riepiloghi (non dovrebbe succedere) ⇒ l'ultimo.
 */
export function messageContent(
  notices: readonly {
    kind: NotificationKind;
    subjectId: string | null;
    digest: DigestCounts | null;
    budget?: BudgetNoticeNumbers | null;
    report?: ReportNoticeNumbers | null;
    agentBudget?: AgentBudgetNoticeNumbers | null;
  }[],
): NotificationMessageContent {
  const escalated = new Set(notices.filter((n) => n.kind === 'action_uncertain_24h').map((n) => n.subjectId));
  const counts = new Map<NotificationKind, number>();
  let digest: DigestCounts | null = null;
  let budget: BudgetNoticeNumbers | null = null;
  const reports: ReportNoticeNumbers[] = [];
  const agentBudgets = new Map<string, AgentBudgetNoticeNumbers>();
  for (const notice of notices) {
    if (notice.kind === 'agent_budget_threshold') {
      // Una riga per agente: la soglia più alta (a parità, il mese più recente).
      const numbers = notice.agentBudget ?? null;
      const known = numbers ? agentBudgets.get(numbers.agentKey) : undefined;
      if (numbers && (!known || numbers.month > known.month || (numbers.month === known.month && numbers.threshold > known.threshold))) {
        agentBudgets.set(numbers.agentKey, numbers);
      }
      continue;
    }
    if (notice.kind === 'agent_report_ready' || notice.kind === 'agent_report_failed') {
      if (notice.report) reports.push(notice.report);
      continue;
    }
    if (notice.kind === 'digest') {
      digest = notice.digest;
      continue;
    }
    if (notice.kind === 'model_budget_threshold') {
      // La soglia più alta (a parità, il mese più recente): una sola riga di spesa per messaggio.
      const numbers = notice.budget ?? null;
      if (numbers && (!budget || numbers.month > budget.month || (numbers.month === budget.month && numbers.threshold > budget.threshold))) {
        budget = numbers;
      }
      continue;
    }
    if (notice.kind === 'action_uncertain' && escalated.has(notice.subjectId)) continue;
    counts.set(notice.kind, (counts.get(notice.kind) ?? 0) + 1);
  }
  const lines: NotificationLine[] = [];
  for (const kind of LINE_ORDER) {
    const count = counts.get(kind);
    if (kind !== 'digest' && kind !== 'model_budget_threshold' && kind !== 'agent_budget_threshold' && kind !== 'agent_report_ready' && kind !== 'agent_report_failed' && count) {
      lines.push({ kind, count });
    }
  }
  // I rapporti arrivano nell'ordine degli avvisi (dal più vecchio): nel messaggio i più recenti per primi.
  const recent = [...reports].reverse();
  // Agenti nell'ordine fisso dell'elenco dei nomi.
  const agentRows = Object.keys(AGENT_BUDGET_NOTICE_NAMES).flatMap((key) => {
    const numbers = agentBudgets.get(key);
    return numbers ? [numbers] : [];
  });
  return {
    lines,
    digest,
    budget,
    reports: recent.slice(0, REPORT_NOTICE_MAX_LINES),
    moreReports: Math.max(0, recent.length - REPORT_NOTICE_MAX_LINES),
    ...(agentRows.length > 0 ? { agentBudgets: agentRows } : {}),
  };
}

const plural = (count: number, one: string, many: (n: number) => string) => (count === 1 ? one : many(count));

/** Frase fissa di una riga, con il solo conteggio. */
export function lineText(line: NotificationLine): string {
  const n = line.count;
  switch (line.kind) {
    case 'approval_pending':
      return plural(n, 'Una richiesta di consenso ti aspetta.', (c) => `${c} richieste di consenso ti aspettano.`);
    case 'action_uncertain':
      return plural(n, "Un'azione è rimasta con esito incerto.", (c) => `${c} azioni sono rimaste con esito incerto.`);
    case 'action_uncertain_24h':
      return plural(n, "Un'azione è incerta da più di 24 ore.", (c) => `${c} azioni sono incerte da più di 24 ore.`);
    case 'import_failed':
      return plural(n, "L'importazione da Fatture in Cloud non è riuscita.", (c) => `${c} importazioni da Fatture in Cloud non sono riuscite.`);
    case 'mail_failed':
      return plural(n, 'La lettura della posta non è riuscita.', (c) => `${c} letture della posta non sono riuscite.`);
    case 'calendar_failed':
      return plural(n, 'La sincronizzazione del calendario non è riuscita.', (c) => `${c} sincronizzazioni del calendario non sono riuscite.`);
    case 'emergency_stop_activated':
      return plural(n, 'Arresto di emergenza attivato.', (c) => `Arresto di emergenza attivato ${c} volte.`);
    case 'emergency_stop_released':
      return plural(n, 'Arresto di emergenza tolto.', (c) => `Arresto di emergenza tolto ${c} volte.`);
    case 'model_override_expiring':
      return plural(
        n,
        `Una forzatura dei modelli scade entro ${OVERRIDE_RENEW_WINDOW_DAYS} giorni: si può rinnovare.`,
        (c) => `${c} forzature dei modelli scadono entro ${OVERRIDE_RENEW_WINDOW_DAYS} giorni: si possono rinnovare.`,
      );
    case 'backup_failed':
      return plural(
        n,
        'Backup: una copia o una prova di ripristino non è riuscita, oppure manca una copia recente.',
        (c) => `Backup: ${c} problemi (copie o prove di ripristino non riuscite, o nessuna copia recente).`,
      );
    case 'task_proposal_pending':
      return plural(n, 'Un compito proposto aspetta la tua decisione.', (c) => `${c} compiti proposti aspettano la tua decisione.`);
    case 'task_closure_pending':
      return plural(n, 'Una chiusura proposta aspetta la tua decisione.', (c) => `${c} chiusure proposte aspettano la tua decisione.`);
    case 'task_questions_open':
      return plural(n, 'In un compito ci sono domande che aspettano una tua risposta.', (c) => `In ${c} compiti ci sono domande che aspettano una tua risposta.`);
    case 'task_heartbeat_stopped':
      // «un'ora» è `HEARTBEAT_STOPPED_NOTICE_MINUTES` in parole (una prova le tiene insieme).
      return plural(
        n,
        "Il battito di un compito è fermo da almeno un'ora: riparte solo con un tuo intervento.",
        (c) => `Il battito di ${c} compiti è fermo da almeno un'ora: riparte solo con un tuo intervento.`,
      );
    case 'agent_report_skipped':
      return plural(
        n,
        'Un rapporto pianificato non è partito: riparte solo con un tuo intervento.',
        (c) => `${c} rapporti pianificati non sono partiti: ripartono solo con un tuo intervento.`,
      );
    case 'connection_refused':
      return plural(
        n,
        'Un servizio collegato ha rifiutato le credenziali: resta fermo finché non le rinnovi.',
        (c) => `${c} servizi collegati hanno rifiutato le credenziali: restano fermi finché non le rinnovi.`,
      );
    case 'connection_restored':
      return plural(n, 'Un servizio collegato ha ripreso a funzionare.', (c) => `${c} servizi collegati hanno ripreso a funzionare.`);
    case 'test':
      return 'Prova di collegamento: le notifiche di Iconweave OS arrivano qui.';
  }
}

/** Euro con quattro decimali ⇒ testo italiano con due decimali, arrotondato per eccesso al centesimo (`96,41`). */
export function euroText(amount: string): string {
  const match = /^(\d+)(?:\.(\d{1,4}))?$/.exec(amount.trim());
  if (!match) throw new Error('Importo non valido');
  const units = BigInt(match[1] ?? '0') * 10_000n + BigInt((match[2] ?? '').padEnd(4, '0'));
  const cents = (units + 99n) / 100n;
  const whole = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${whole},${(cents % 100n).toString().padStart(2, '0')}`;
}

/** Frase fissa dell'avviso di spesa dei modelli: solo la soglia, il mese e due importi. */
export function budgetNoticeText(numbers: BudgetNoticeNumbers): string {
  const amounts = `${euroText(numbers.committedEur)} € su ${euroText(numbers.limitEur)} €`;
  if (numbers.threshold >= 100) {
    return `Spesa dei modelli: tetto del mese ${numbers.month} raggiunto (${amounts}). Le nuove chiamate a pagamento sono bloccate.`;
  }
  // Articolo davanti al numero letto: «l'80%», «l'11%», «l'1%», altrimenti «il 50%».
  const n = numbers.threshold;
  const article = n === 1 || n === 11 || String(n).startsWith('8') ? "l'" : 'il ';
  return `Spesa dei modelli: superato ${article}${n}% del tetto del mese ${numbers.month} (${amounts}).`;
}

/**
 * Frase fissa dell'avviso del tetto di un agente: il nome dell'agente da un elenco chiuso, la soglia, il mese e due
 * importi. Mai testo dei modelli.
 */
export function agentBudgetNoticeText(numbers: AgentBudgetNoticeNumbers): string {
  const name = AGENT_BUDGET_NOTICE_NAMES[numbers.agentKey] ?? "dell'agente";
  const amounts = `${euroText(numbers.committedEur)} € su ${euroText(numbers.limitEur)} €`;
  if (numbers.threshold >= 100) {
    return `Spesa dei modelli ${name}: tetto del mese ${numbers.month} raggiunto (${amounts}). Le sue nuove chiamate a pagamento sono ferme, gli altri agenti continuano.`;
  }
  const n = numbers.threshold;
  const article = n === 1 || n === 11 || String(n).startsWith('8') ? "l'" : 'il ';
  return `Spesa dei modelli ${name}: superato ${article}${n}% del suo tetto del mese ${numbers.month} (${amounts}).`;
}

const REPORT_LEVEL_TEXT: Readonly<Record<ReportNoticeLevel, string>> = {
  ok: 'nessun problema segnalato',
  attention: 'stato da guardare',
  critical: 'stato critico',
};

const REPORT_REASON_TEXT: Readonly<Record<ReportFailureReason, string>> = {
  budget: 'il tetto di spesa non lo ammette',
  emergency_stop: 'arresto di emergenza attivo',
  model: 'modello non assegnato o non pronto',
  region: 'nessun modello ammesso per questi dati',
  provider: 'il servizio del modello non ha risposto',
  output: 'risposta del modello non valida',
  expired: 'il lavoro non è arrivato in fondo',
  input: 'dati non validi o troppo grandi',
  other: 'il motivo è nella scheda del rapporto',
};

/**
 * Frase fissa di un rapporto pianificato: nome fisso del compito e stato o motivo in parole da un codice chiuso. Mai
 * il testo scritto dal modello (sintesi, priorità, suggerimenti).
 */
export function reportNoticeText(report: Pick<ReportNoticeNumbers, 'taskKey' | 'level' | 'reason'>): string {
  const name = REPORT_NOTICE_TASK_NAMES[report.taskKey] ?? 'Rapporto pianificato';
  if (report.reason !== null) return `${name} non riuscito: ${REPORT_REASON_TEXT[report.reason]}.`;
  return report.level === null ? `${name} pronto.` : `${name} pronto: ${REPORT_LEVEL_TEXT[report.level]}.`;
}

/** Riga dei rapporti oltre il tetto: solo il numero. */
export function moreReportsText(count: number): string {
  return count === 1 ? 'Un altro rapporto pianificato.' : `Altri ${count} rapporti pianificati.`;
}

/** Identificativo del rapporto nel link: solo un UUID (nessun parametro né altro testo). */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const countPhrase = (n: number, none: string, one: string, many: string) => (n === 0 ? none : n === 1 ? `1 ${one}` : `${n} ${many}`);

/** Frase del riepilogo del mattino, con i soli conteggi. */
export function digestText(counts: DigestCounts): string {
  const deadlines = `Oggi: ${countPhrase(counts.dueToday, 'nessuna scadenza', 'scadenza', 'scadenze')}, ${countPhrase(counts.overdue, 'nessuna scaduta', 'scaduta', 'scadute')}.`;
  const approvals =
    counts.approvalsPending === 0
      ? 'Nessuna richiesta di consenso in attesa.'
      : `${counts.approvalsPending} ${counts.approvalsPending === 1 ? 'richiesta' : 'richieste'} di consenso in attesa.`;
  const uncertain =
    counts.uncertainActions === 0
      ? 'Nessuna azione da chiarire.'
      : `${counts.uncertainActions} ${counts.uncertainActions === 1 ? 'azione' : 'azioni'} da chiarire.`;
  return `${deadlines} ${approvals} ${uncertain}`;
}

/** Pagina dei segnali del riepilogo: il cruscotto dell'amministrazione. */
export const DIGEST_SIGNALS_LINK_PATH = '/amministrazione';

/** Riga dei segnali del riepilogo: solo il numero, mai quali segnali né i loro valori. */
export function digestSignalsText(signals: number): string {
  if (signals === 0) return 'Nessun segnale nel cruscotto.';
  return signals === 1 ? 'Un segnale nel cruscotto.' : `${signals} segnali nel cruscotto.`;
}

/** Riga dei collegamenti del riepilogo: solo il numero (maggiore di zero), mai quali. */
export function digestConnectionsText(connections: number): string {
  return connections === 1 ? 'Un collegamento da rinnovare.' : `${connections} collegamenti da rinnovare.`;
}

/** Intestazione fissa di ogni messaggio. */
export const NOTIFICATION_HEADER = 'Iconweave OS';
/** Lunghezza massima del testo di un messaggio Telegram (`sendMessage`: 1–4096 caratteri). */
export const TELEGRAM_TEXT_MAX = 4096;

/**
 * Testo del messaggio: intestazione, una riga per tipo (con il link alla pagina, se l'indirizzo pubblico è
 * configurato), il riepilogo. Testo semplice: nessun markup, nessun dato nei link (solo i filtri costanti di
 * `NOTIFICATION_LINK_PATH`).
 */
export function notificationText(content: NotificationMessageContent, linkBase: string | null): string {
  const link = (kind: NotificationKind) => (linkBase === null ? '' : ` ${linkBase}${NOTIFICATION_LINK_PATH[kind]}`);
  const rows = [NOTIFICATION_HEADER];
  for (const line of content.lines) rows.push(`${lineText(line)}${link(line.kind)}`);
  for (const report of content.reports ?? []) {
    const path = UUID_PATTERN.test(report.reportId) ? `/rapporti/${report.reportId}` : NOTIFICATION_LINK_PATH.agent_report_ready;
    rows.push(`${reportNoticeText(report)}${linkBase === null ? '' : ` ${linkBase}${path}`}`);
  }
  if (content.moreReports) rows.push(`${moreReportsText(content.moreReports)}${link('agent_report_ready')}`);
  if (content.budget) rows.push(`${budgetNoticeText(content.budget)}${link('model_budget_threshold')}`);
  for (const agent of content.agentBudgets ?? []) rows.push(`${agentBudgetNoticeText(agent)}${link('agent_budget_threshold')}`);
  if (content.digest) {
    rows.push(`${digestText(content.digest)}${link('digest')}`);
    if (content.digest.signals !== null) {
      rows.push(`${digestSignalsText(content.digest.signals)}${linkBase === null ? '' : ` ${linkBase}${DIGEST_SIGNALS_LINK_PATH}`}`);
    }
    if (content.digest.connections) rows.push(`${digestConnectionsText(content.digest.connections)}${link('connection_refused')}`);
  }
  const text = rows.join('\n');
  if (text.length > TELEGRAM_TEXT_MAX) throw new Error('Testo della notifica oltre la lunghezza ammessa');
  return text;
}

// ---------------------------------------------------------------------------------------------------------------
// Indirizzo pubblico dell'interfaccia
// ---------------------------------------------------------------------------------------------------------------

export type PublicWebUrlResult = { ok: true; base: string } | { ok: false; reason: 'MISSING' | 'INVALID' };

/**
 * `PUBLIC_WEB_URL`: `https://` con qualunque host, oppure `http://localhost` / `http://127.0.0.1` (sviluppo), porta
 * facoltativa, percorso facoltativo; mai credenziali, parametri o frammenti. Restituisce la base senza `/` finale.
 */
export function validatePublicWebUrl(raw: string | undefined | null): PublicWebUrlResult {
  const value = raw?.trim() ?? '';
  if (value === '') return { ok: false, reason: 'MISSING' };
  if (!/^https?:\/\/[^\s]+$/.test(value) || value.length > 200) return { ok: false, reason: 'INVALID' };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, reason: 'INVALID' };
  }
  if (url.username || url.password || url.search || url.hash || value.includes('?') || value.includes('#')) {
    return { ok: false, reason: 'INVALID' };
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return { ok: false, reason: 'INVALID' };
  if (!/^[a-z0-9.-]+$/.test(url.hostname) || !/^[A-Za-z0-9/_.-]*$/.test(url.pathname)) return { ok: false, reason: 'INVALID' };
  const base = `${url.protocol}//${url.host}${url.pathname}`.replace(/\/+$/, '');
  return { ok: true, base };
}

// ---------------------------------------------------------------------------------------------------------------
// Esito di un invio
// ---------------------------------------------------------------------------------------------------------------

export type SendFailurePlan =
  /** Errore transitorio certo: l'avviso torna in attesa e partirà in un messaggio nuovo dopo l'attesa. */
  | { action: 'retry'; dueAt: Date }
  /** Bot da riconfigurare (token, conversazione, bot bloccato): l'avviso non riparte. */
  | { action: 'reconfigure' }
  /** Ogni altro errore certo, o tentativi finiti: l'avviso non riparte. */
  | { action: 'final' };

/**
 * Che cosa fare di un avviso dopo un invio fallito con certezza. `attempts` sono i tentativi falliti compreso questo.
 * Solo gli errori transitori dichiarati riprendono, al più `NOTIFICATION_MAX_ATTEMPTS` volte, mai prima di
 * `NOTIFICATION_RETRY_MIN_SECONDS` né prima dell'attesa chiesta dal servizio (con un tetto).
 */
export function planSendFailure(input: { errorCode: string | null; retryAfterSeconds: number | null; attempts: number; now: Date }): SendFailurePlan {
  const code = input.errorCode ?? '';
  if (RECONFIGURE_SEND_ERRORS.includes(code)) return { action: 'reconfigure' };
  if (!TRANSIENT_SEND_ERRORS.includes(code) || input.attempts >= NOTIFICATION_MAX_ATTEMPTS) return { action: 'final' };
  const asked = input.retryAfterSeconds !== null && Number.isFinite(input.retryAfterSeconds) ? input.retryAfterSeconds : 0;
  const wait = Math.min(Math.max(asked, NOTIFICATION_RETRY_MIN_SECONDS), NOTIFICATION_RETRY_MAX_SECONDS);
  return { action: 'retry', dueAt: new Date(input.now.getTime() + wait * 1000) };
}
