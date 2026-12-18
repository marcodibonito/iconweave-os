import { z } from 'zod';
import { listQueryShape } from './common.js';
import type { ImportPermissionCheck } from './imports.js';

// ---------------------------------------------------------------------------------------------------------------
// Notifiche Telegram al proprietario (puntata 22)
// ---------------------------------------------------------------------------------------------------------------
// Telegram notifica e basta: nessun messaggio, pulsante o risposta in chat approva o esegue qualcosa (regola 3). Il bot
// non legge i messaggi che riceve. Ogni invio è un'azione dell'agente `notifier` (`telegram.notification.send`),
// valutata dal Governor e portata dal Tool Gateway. I testi sono frasi fisse con soli conteggi e un link: nessun dato
// del dominio esce verso Telegram. Token e conversazione li legge solo il worker.

/**
 * Risorsa nel payload valutato dal Governor: un nome per «la conversazione privata del proprietario configurata nel
 * worker». L'identificativo vero (`TELEGRAM_CHAT_ID`) resta nel worker.
 */
export const TELEGRAM_CHAT_RESOURCE = 'telegram:proprietario';

/** Agente di sistema a nome del quale il worker invia le notifiche. Serve la sua capability. */
export const NOTIFIER_AGENT_KEY = 'notifier';
/** L'unica operazione del notificatore: la capability da concedere. */
export const NOTIFICATION_OPERATION = 'telegram.notification.send';

/** Coda e pianificazione del controllo periodico (ogni minuto), su pg-boss. */
export const NOTIFICATION_TICK_QUEUE = 'notification-tick';
export const NOTIFICATION_TICK_SCHEDULE = '* * * * *';
/** `stately`: al più un giro in coda e uno in corso (i giri non si accumulano se uno dura più di un minuto). */
export const NOTIFICATION_TICK_QUEUE_OPTIONS = { policy: 'stately', retryLimit: 0, expireInSeconds: 300 } as const;

/** Tipi di avviso (copia di `NOTIFICATION_KINDS` di `@iconweave/core`, controllata da una prova). */
export const NOTIFICATION_KIND_VALUES = [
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
  // tetto di spesa dei modelli (migrazione 0024): soglie del mese superate
  'model_budget_threshold',
  // rapporti pianificati degli agenti (migrazione 0025): pronto o non riuscito, uno per rapporto
  'agent_report_ready',
  'agent_report_failed',
  // forzature dei modelli in scadenza (migrazione 0037): una per forzatura, quando il rinnovo diventa possibile
  'model_override_expiring',
  // backup (migrazione 0062): copia o prova di ripristino non riuscita, ultima copia più vecchia dell'RPO
  'backup_failed',
  // tetto mensile per agente (migrazione 0071): soglie dell'80% e del 100% del tetto di un agente
  'agent_budget_threshold',
  // compiti degli agenti che aspettano il proprietario (migrazione 0075): proposta, chiusura, domande, battito fermo
  'task_proposal_pending',
  'task_closure_pending',
  'task_questions_open',
  'task_heartbeat_stopped',
  // rapporti pianificati che non partono (migrazione 0077): uno per serie di turni saltati per lo stesso motivo
  'agent_report_skipped',
  // collegamenti (migrazione 0079): credenziali rifiutate da un servizio, e il suo ritorno; uno per serie di rifiuti
  'connection_refused',
  'connection_restored',
] as const;
export type NotificationKindValue = (typeof NOTIFICATION_KIND_VALUES)[number];

/** Stato del rapporto pianificato pronto, nell'avviso (copia di `REPORT_NOTICE_LEVELS` di core). */
export const NOTIFICATION_REPORT_LEVELS = ['ok', 'attention', 'critical'] as const;
export type NotificationReportLevel = (typeof NOTIFICATION_REPORT_LEVELS)[number];
/** Motivo del rapporto pianificato non riuscito, nell'avviso (copia di `REPORT_FAILURE_REASONS` di core). */
export const NOTIFICATION_REPORT_REASONS = ['budget', 'emergency_stop', 'model', 'region', 'provider', 'output', 'expired', 'input', 'other'] as const;
export type NotificationReportReason = (typeof NOTIFICATION_REPORT_REASONS)[number];

/** Gruppi delle preferenze (copia di `NOTIFICATION_GROUPS` di `@iconweave/core`). */
export const NOTIFICATION_GROUP_VALUES = ['approvals', 'uncertain', 'failures', 'digest', 'model_budget', 'agent_reports', 'model_overrides', 'backups', 'agent_tasks'] as const;
export type NotificationGroupValue = (typeof NOTIFICATION_GROUP_VALUES)[number];

/**
 * Stati di un avviso, salvati nel database:
 * - `pending`: maturato, in attesa di partire (silenzio notturno, attesa dopo un limite, permesso mancante, bot da
 *   riconfigurare: lo dice `delivery`);
 * - `sending`: raggruppato in un messaggio che sta partendo;
 * - `sent`: messaggio accettato da Telegram;
 * - `uncertain`: esito dell'invio incerto; nessun reinvio, si chiarisce dal registro delle azioni (chiusura a mano);
 * - `failed`: invio non riuscito con certezza e non ripreso (errore definitivo, bot da riconfigurare, tentativi finiti);
 * - `obsolete`: non più vero prima di partire (consenso deciso, azione chiarita): non è partito e non partirà;
 * - `skipped`: maturato con il suo tipo spento nelle preferenze: non parte.
 */
export const NOTIFICATION_STATUSES = ['pending', 'sending', 'sent', 'uncertain', 'failed', 'obsolete', 'skipped'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

/** Stati di un messaggio (un invio che raggruppa più avvisi). `not_sent`: negato dal Governor o annullato. */
export const NOTIFICATION_MESSAGE_STATUSES = ['sending', 'sent', 'uncertain', 'failed', 'not_sent'] as const;
export type NotificationMessageStatus = (typeof NOTIFICATION_MESSAGE_STATUSES)[number];

/**
 * Situazione di consegna calcolata dall'API per un avviso (una sola per avviso, in quest'ordine di precedenza per gli
 * avvisi `pending`):
 * - `not_configured`: il worker ha dichiarato le notifiche non configurate (o non ha ancora dichiarato nulla);
 * - `reconfigure`: il bot va riconfigurato (token non valido, bot bloccato, conversazione inesistente);
 * - `permission_missing`: il Governor nega l'invio (capability del `notifier` mancante, sospesa, scaduta…: `blockedCode`);
 * - `quiet_hours`: dovuto, ma è il silenzio notturno: parte alla fine;
 * - `waiting_retry`: in attesa dopo un limite del servizio (`dueAt` è il prossimo tentativo);
 * - `scheduled`: non ancora dovuto (`dueAt` nel futuro, per esempio la fine del silenzio);
 * - `due`: parte al prossimo controllo (entro un minuto);
 * per gli altri stati coincide con lo stato (`sending`, `sent`, `uncertain`, `failed`, `obsolete`, `skipped`).
 */
export const NOTIFICATION_DELIVERY_STATES = [
  'not_configured',
  'reconfigure',
  'permission_missing',
  'quiet_hours',
  'waiting_retry',
  'scheduled',
  'due',
  'sending',
  'sent',
  'uncertain',
  'failed',
  'obsolete',
  'skipped',
] as const;
export type NotificationDeliveryState = (typeof NOTIFICATION_DELIVERY_STATES)[number];

const clockTime = (label: string) =>
  z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, `${label}: orario HH:MM (00:00–23:59)`);

/** Preferenze del proprietario, in sostituzione completa, con il compare-and-set sulla versione. */
export const notificationSettingsUpdateSchema = z.strictObject({
  /** Versione letta (`GET /notifications/settings`); 0 se le preferenze non sono mai state salvate. */
  expectedVersion: z.number().int().min(0, 'Versione non valida'),
  approvalsEnabled: z.boolean(),
  uncertainEnabled: z.boolean(),
  failuresEnabled: z.boolean(),
  digestEnabled: z.boolean(),
  /**
   * Avvisi delle soglie del tetto di spesa dei modelli (migrazione 0024). Facoltativo: assente ⇒ resta il valore
   * salvato (così un modulo che non lo conosce non lo spegne).
   */
  modelBudgetEnabled: z.boolean().optional(),
  /**
   * Avvisi dei rapporti pianificati degli agenti, pronti o non riusciti (migrazione 0025). Facoltativo come il
   * precedente: assente ⇒ resta il valore salvato.
   */
  agentReportsEnabled: z.boolean().optional(),
  /**
   * Avvisi delle forzature dei modelli in scadenza (migrazione 0037). Facoltativo come i precedenti: assente ⇒ resta il
   * valore salvato.
   */
  modelOverridesEnabled: z.boolean().optional(),
  /** Avvisi dei backup (migrazione 0062). Facoltativo come i precedenti: assente ⇒ resta il valore salvato. */
  backupsEnabled: z.boolean().optional(),
  /** Avvisi dei compiti degli agenti (migrazione 0075). Facoltativo come i precedenti: assente ⇒ resta il valore salvato. */
  agentTasksEnabled: z.boolean().optional(),
  /** Inizio del silenzio notturno, ora di Roma. Uguale alla fine ⇒ nessun silenzio. */
  quietStart: clockTime('Inizio del silenzio'),
  quietEnd: clockTime('Fine del silenzio'),
  /** Ora del riepilogo del mattino, ora di Roma: mai dentro il silenzio. */
  digestAt: clockTime('Ora del riepilogo'),
});
export type NotificationSettingsUpdate = z.output<typeof notificationSettingsUpdateSchema>;

export interface NotificationSettingsResponse {
  /** 0 finché il proprietario non salva: valgono i valori predefiniti. */
  version: number;
  isDefault: boolean;
  approvalsEnabled: boolean;
  uncertainEnabled: boolean;
  failuresEnabled: boolean;
  digestEnabled: boolean;
  modelBudgetEnabled: boolean;
  agentReportsEnabled: boolean;
  modelOverridesEnabled: boolean;
  backupsEnabled: boolean;
  agentTasksEnabled: boolean;
  quietStart: string;
  quietEnd: string;
  digestAt: string;
  /** Fuso degli orari: sempre Europe/Rome. */
  timeZone: 'Europe/Rome';
  updatedAt: string | null;
}

export const notificationListQuerySchema = z.strictObject({
  limit: listQueryShape.limit,
  offset: listQueryShape.offset,
  kind: z.enum(NOTIFICATION_KIND_VALUES, 'Tipo non valido').optional(),
  status: z.enum(NOTIFICATION_STATUSES, 'Stato non valido').optional(),
});
export type NotificationListQuery = z.output<typeof notificationListQuerySchema>;

/** Avviso di prova: nessun parametro (il testo è fisso). */
export const notificationTestSchema = z
  .strictObject({})
  .optional()
  .transform(() => ({}));
export type NotificationTestRequest = z.output<typeof notificationTestSchema>;

export interface NotificationMessageResponse {
  id: string;
  status: NotificationMessageStatus;
  /** Riga del registro delle azioni (`/impostazioni/registro/{id}`), se l'invio è arrivato al Tool Gateway. */
  ledgerId: string | null;
  /** Codice dell'errore del fornitore (per esempio `RATE_LIMITED`, `BOT_BLOCKED`), se c'è. */
  errorCode: string | null;
  /** Regola del Governor che ha negato o annullato l'invio, se c'è. */
  ruleCode: string | null;
  /** Avvisi raggruppati nel messaggio. */
  noticeCount: number;
  createdAt: string;
  finishedAt: string | null;
}

export interface NotificationResponse {
  id: string;
  kind: NotificationKindValue;
  /** Gruppo delle preferenze; null per arresto di emergenza e prova (partono sempre). */
  group: NotificationGroupValue | null;
  status: NotificationStatus;
  delivery: NotificationDeliveryState;
  /** Pagina della dashboard a cui porta il messaggio (percorso relativo). */
  linkPath: string;
  maturedAt: string;
  /** Quando può partire (fine del silenzio, prossimo tentativo). */
  dueAt: string;
  finishedAt: string | null;
  /** Tentativi falliti con certezza (errori transitori ripresi). */
  attempts: number;
  /** Perché è fermo, se lo è: regola del Governor (`CAPABILITY_MISSING`…) o `RECONFIGURE_REQUIRED`. */
  blockedCode: string | null;
  /** Ultimo errore del fornitore su questo avviso. */
  lastErrorCode: string | null;
  /** Solo per la prova: chi l'ha chiesta. */
  requestedBy: string | null;
  /**
   * Solo per il riepilogo: i conteggi inviati (nessun testo). `signals`: segnali attivi del cruscotto (anno in corso),
   * null se il calcolo non è riuscito (il riepilogo è partito senza quella riga).
   */
  digest: { dueToday: number; overdue: number; approvalsPending: number; uncertainActions: number; signals: number | null; connections: number | null } | null;
  /**
   * Solo per le soglie del tetto di spesa: mese di Roma (AAAA-MM), soglia superata (50, 80… o 100 = tetto raggiunto),
   * impegnato e tetto del mese in euro come inviati (quattro e due decimali) e la versione del tetto.
   */
  budget: { month: string; threshold: number; committedEur: string; limitEur: string; budgetVersionId: string } | null;
  /**
   * Solo per i rapporti pianificati: il rapporto (`/rapporti/{reportId}`), il compito e il codice chiuso inviato: lo
   * stato del rapporto pronto (`ok`, `attention`, `critical`, null se non letto) o il motivo di quello non riuscito.
   */
  report: { reportId: string; taskKey: string; level: NotificationReportLevel | null; reason: NotificationReportReason | null } | null;
  /** Ultimo messaggio in cui l'avviso è stato raggruppato. */
  message: NotificationMessageResponse | null;
}

export interface NotificationSummaryResponse {
  /** Avvisi maturati e non ancora partiti (`pending` e `sending`). */
  waiting: number;
  /** Di questi, fermi per permesso mancante o bot da riconfigurare (non partiranno da soli). */
  blocked: number;
  /** Avvisi con esito incerto (da chiarire nel registro delle azioni). */
  uncertain: number;
  /** Avvisi non riusciti negli ultimi sette giorni. */
  failedRecent: number;
  /** Ultimo messaggio accettato da Telegram. */
  lastSentAt: string | null;
  /** Il bot va riconfigurato. */
  reconfigureRequired: boolean;
}

export interface NotificationConnectionResponse {
  resource: typeof TELEGRAM_CHAT_RESOURCE;
  agentKey: typeof NOTIFIER_AGENT_KEY;
  /**
   * Secondo ciò che il worker ha dichiarato all'avvio: `yes` (TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID validi), `no`, oppure
   * `unknown` se nessun worker ha ancora dichiarato nulla per questa azienda.
   */
  configured: 'yes' | 'no' | 'unknown';
  /** Il worker ha un `PUBLIC_WEB_URL` valido (i messaggi portano il link); null se non dichiarato. */
  linkConfigured: boolean | null;
  declaredAt: string | null;
  /** Prima attivazione: gli errori e gli arresti avvenuti prima non si avvisano. */
  activeSince: string | null;
  /** Capability del `notifier` secondo il Governor, adesso (con l'arresto di emergenza resta ammessa). */
  permission: ImportPermissionCheck;
  reconfigureRequired: boolean;
  /** Codice dell'errore che chiede di riconfigurare (`UNAUTHORIZED`, `BOT_BLOCKED`, `CHAT_NOT_FOUND`…). */
  reconfigureCode: string | null;
  reconfigureAt: string | null;
  lastSentAt: string | null;
  emergencyStopActive: boolean;
}
