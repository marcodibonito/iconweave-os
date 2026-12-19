// Notifiche Telegram viste dall'interfaccia: tipi, gruppi delle preferenze, stato di un avviso (da `status` e
// `delivery` dell'API), passi del collegamento, disponibilità della prova, riga di «Da guardare» in Home. Qui non si
// ricava nessuno stato: si traducono in parole e toni i codici che l'API ha già calcolato. Logica pura, provata in
// notification-labels.test.ts.
import type {
  NotificationConnectionResponse,
  NotificationDeliveryState,
  NotificationGroupValue,
  NotificationKindValue,
  NotificationResponse,
  NotificationStatus,
  NotificationSummaryResponse,
} from '@iconweave/contracts';
import type { FilterSpec } from './list-params';
import { NOTIFICATION_KIND_VALUES, NOTIFICATION_STATUSES, OVERRIDE_RENEW_WINDOW_DAYS } from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { CONNECTIONS_HREF } from './connection-labels';
import { countLabel, formatDateTime } from './format';
import { notificationErrorText, ruleText } from './governance-labels';
import { eurText } from './model-budget-labels';

// ——— Tipi e gruppi ———

export const NOTIFICATION_KIND: Record<NotificationKindValue, string> = {
  approval_pending: 'Richiesta di consenso',
  action_uncertain: 'Azione con esito incerto',
  action_uncertain_24h: 'Azione ancora incerta dopo 24 ore',
  import_failed: 'Importazione da Fatture in Cloud fallita',
  mail_failed: 'Lettura della posta fallita',
  calendar_failed: 'Sincronizzazione del calendario fallita',
  emergency_stop_activated: 'Arresto di emergenza attivato',
  emergency_stop_released: 'Arresto di emergenza tolto',
  digest: 'Riepilogo del mattino',
  test: 'Notifica di prova',
  model_budget_threshold: 'Soglia della spesa dei modelli',
  agent_report_ready: 'Rapporto pianificato pronto',
  agent_report_failed: 'Rapporto pianificato non riuscito',
  model_override_expiring: 'Forzatura dei modelli in scadenza',
  backup_failed: 'Backup da guardare',
  agent_budget_threshold: 'Soglia del tetto di un agente',
  task_proposal_pending: 'Compito proposto da decidere',
  task_closure_pending: 'Chiusura di un compito da decidere',
  task_questions_open: 'Domande di un agente senza risposta',
  task_heartbeat_stopped: 'Battito di un compito fermo',
  agent_report_skipped: 'Rapporto pianificato che non parte',
  connection_refused: 'Collegamento da rinnovare',
  connection_restored: 'Collegamento tornato a funzionare',
};

/** Parola di un tipo; un tipo che l'interfaccia non conosce si mostra così com'è. */
export const kindLabel = (kind: string): string => NOTIFICATION_KIND[kind as NotificationKindValue] ?? kind;

/** Gli interruttori delle preferenze, nell'ordine in cui si mostrano, con il campo del modulo. */
export const NOTIFICATION_GROUP: Record<
  NotificationGroupValue,
  {
    field: 'approvalsEnabled' | 'uncertainEnabled' | 'failuresEnabled' | 'digestEnabled' | 'modelBudgetEnabled' | 'agentReportsEnabled' | 'modelOverridesEnabled' | 'backupsEnabled' | 'agentTasksEnabled';
    label: string;
    text: string;
  }
> = {
  approvals: {
    field: 'approvalsEnabled',
    label: 'Richieste di consenso',
    text: 'Quando un’azione L2 (per esempio un’email) aspetta la tua decisione in Approvazioni.',
  },
  uncertain: {
    field: 'uncertainEnabled',
    label: 'Azioni da chiarire',
    text: 'Quando un’azione ha esito incerto, e di nuovo se è ancora incerta dopo 24 ore. Gli invii incerti delle notifiche stesse non diventano un avviso.',
  },
  failures: {
    field: 'failuresEnabled',
    label: 'Errori dei collegamenti',
    text: 'Importazione da Fatture in Cloud, lettura della posta o sincronizzazione del calendario non riuscite. Quando un servizio rifiuta le credenziali l’avviso è uno solo, non uno per tentativo, e un altro ti dice quando torna a funzionare. L’arresto di emergenza (attivato o tolto) non dipende da questo interruttore: arriva sempre.',
  },
  digest: {
    field: 'digestEnabled',
    label: 'Riepilogo del mattino',
    text: 'Una volta al giorno, all’ora scelta: quante scadenze oggi e quante scadute, consensi in attesa, azioni da chiarire, il numero dei segnali del cruscotto e, se ce ne sono, i collegamenti da rinnovare. Solo numeri.',
  },
  model_budget: {
    field: 'modelBudgetEnabled',
    label: 'Spesa dei modelli',
    text: 'Quando la spesa del mese (chiamate chiuse più prenotazioni aperte) supera una soglia del tetto e quando lo raggiunge: una volta per soglia, solo importi e percentuale. Anche quando un agente con un tetto proprio arriva all’80% o al 100% del suo tetto. Rispetta il silenzio notturno.',
  },
  agent_reports: {
    field: 'agentReportsEnabled',
    label: 'Rapporti pianificati',
    text: 'Quando un rapporto partito da solo (per esempio il briefing del mattino) è pronto o non è riuscito: un avviso per rapporto, con lo stato in tre parole (nessun problema, da guardare, critico) o il motivo in un codice chiuso e il link alla sua scheda. Mai il testo scritto dal modello. Anche quando un rapporto pianificato non parte per un motivo che puoi togliere solo tu (tetto di spesa assente o troppo basso, costo non calcolabile, agente mancante): un avviso solo finché il motivo resta quello, con il solo numero. I rapporti chiesti a mano non avvisano. Rispetta il silenzio notturno.',
  },
  model_overrides: {
    field: 'modelOverridesEnabled',
    label: 'Forzature dei modelli in scadenza',
    text: `Quando una forzatura della classe dei dati ancora attiva entra negli ultimi ${OVERRIDE_RENEW_WINDOW_DAYS} giorni prima della scadenza, cioè quando si può rinnovare: un avviso per forzatura, una volta sola, con il solo numero e il link alle forzature. Mai il motivo, il modello o l’agente. Una forzatura rinnovata è nuova e avviserà a sua volta. Rispetta il silenzio notturno.`,
  },
  backups: {
    field: 'backupsEnabled',
    label: 'Backup',
    text: 'Quando una copia del database o una prova di ripristino non riesce, e quando l’ultima copia riuscita è vecchia: più di 24 ore con la pianificazione accesa (se la copia dovuta non sta per partire), più di 7 giorni con la pianificazione spenta. Un avviso per caso, con il solo numero e il link alla scheda Backup. Mai nomi di file, chiavi o errori del comando. Rispetta il silenzio notturno.',
  },
  agent_tasks: {
    field: 'agentTasksEnabled',
    label: 'Compiti degli agenti',
    text: 'Quando un compito ti aspetta: una proposta o una chiusura da decidere, domande di un agente senza risposta, il battito fermo da almeno un’ora per un motivo che puoi togliere solo tu. Un avviso per caso, con il solo numero e il link: mai il titolo, l’agente o il testo. Se decidi o rispondi prima, non parte. Rispetta il silenzio notturno.',
  },
};

/** Che cosa succede spegnendo un tipo (regola del worker: gli avvisi in attesa diventano «non più necessari»). */
export const GROUP_OFF_EFFECT =
  'Spento: gli avvisi di questo tipo ancora in attesa non partono più (risultano «non più necessari») e i nuovi si registrano come «saltati». Riaccenderlo non avvisa del passato.';

// ——— Filtri dell'elenco ———

export const NOTIFICATION_STATUS_FILTER: Record<NotificationStatus, string> = {
  pending: 'In attesa',
  sending: 'In invio',
  sent: 'Inviati',
  uncertain: 'Esito incerto',
  failed: 'Non inviati',
  obsolete: 'Non più necessari',
  skipped: 'Saltati',
};

export const NOTIFICATION_FILTERS: readonly FilterSpec[] = [
  { param: 'tipo', apiParam: 'kind', values: NOTIFICATION_KIND_VALUES },
  { param: 'stato', apiParam: 'status', values: NOTIFICATION_STATUSES },
];

// ——— Stato di un avviso ———

export interface NoticeState extends Label {
  /** Spiegazione in una frase, se serve. */
  detail: string | null;
}

/** Un codice in parole, con il codice accanto (è quello registrato). */
const codeText = (code: string | null): string | null => (code === null ? null : `${notificationErrorText(code)} (${code})`);

const PENDING: Record<Extract<NotificationDeliveryState, 'not_configured' | 'reconfigure' | 'permission_missing' | 'quiet_hours' | 'waiting_retry' | 'scheduled' | 'due'>, (n: NotificationResponse, now: Date) => NoticeState> = {
  not_configured: () => ({
    label: 'Fermo: non configurato',
    tone: 'warning',
    detail: 'Il worker non ha dichiarato le notifiche configurate: parte quando lo saranno.',
  }),
  reconfigure: () => ({
    label: 'Fermo: bot da riconfigurare',
    tone: 'danger',
    detail: 'Parte solo dopo che hai riconfigurato il bot e riavviato il worker.',
  }),
  permission_missing: (n) => ({
    label: 'Fermo: permesso mancante',
    tone: 'danger',
    detail: n.blockedCode === null ? 'Il Governor nega l’invio all’agente notifier.' : `${ruleText(n.blockedCode)} (${n.blockedCode})`,
  }),
  quiet_hours: (n, now) => ({
    label: Date.parse(n.dueAt) > now.getTime() ? `In silenzio fino a ${formatDateTime(n.dueAt)}` : 'In silenzio notturno',
    tone: 'medium',
    detail: 'Parte alla fine del silenzio, insieme agli altri avvisi maturati di notte.',
  }),
  waiting_retry: (n) => ({
    label: `In attesa di riprovare dalle ${formatDateTime(n.dueAt)}`,
    tone: 'orange',
    detail: `${countLabel(n.attempts, 'tentativo non riuscito', 'tentativi non riusciti')}${n.lastErrorCode ? `: ${codeText(n.lastErrorCode)}` : ''}`,
  }),
  scheduled: (n) => ({ label: `Programmato per ${formatDateTime(n.dueAt)}`, tone: 'neutral', detail: null }),
  due: () => ({ label: 'In partenza', tone: 'medium', detail: 'Parte al prossimo controllo del worker, entro un minuto.' }),
};

/**
 * Stato di un avviso in parole e tono, da `status` e, per quelli in attesa, da `delivery` (calcolata dall'API).
 * `now` serve solo a scegliere la frase del silenzio (con l'ora di fine o senza).
 */
export function noticeState(notice: NotificationResponse, now: Date): NoticeState {
  switch (notice.status) {
    case 'pending': {
      const pending = PENDING[notice.delivery as keyof typeof PENDING];
      return pending ? pending(notice, now) : { label: 'In attesa', tone: 'neutral', detail: null };
    }
    case 'sending':
      return { label: 'In invio', tone: 'medium', detail: 'Il messaggio sta partendo.' };
    case 'sent':
      return {
        label: notice.finishedAt ? `Inviato il ${formatDateTime(notice.finishedAt)}` : 'Inviato',
        tone: 'success',
        detail: notice.lastErrorCode === null ? null : `Dopo ${countLabel(notice.attempts, 'tentativo non riuscito', 'tentativi non riusciti')}.`,
      };
    case 'uncertain':
      return {
        label: 'Esito incerto',
        tone: 'danger',
        detail: 'Non si sa se il messaggio è arrivato. Non verrà reinviato: si chiarisce nel registro delle azioni, chiudendolo a mano.',
      };
    case 'failed': {
      const code = notice.lastErrorCode ?? notice.message?.errorCode ?? notice.message?.ruleCode ?? null;
      return { label: 'Non inviato', tone: 'danger', detail: codeText(code) ?? 'Il servizio ha rifiutato l’invio.' };
    }
    case 'obsolete':
      return {
        label: 'Non più necessario',
        tone: 'neutral',
        detail: 'Non è partito: ciò che segnalava si era già chiarito, oppure il suo tipo è stato spento.',
      };
    case 'skipped':
      return { label: 'Saltato', tone: 'neutral', detail: 'Il suo tipo era spento nelle preferenze quando è maturato.' };
    default:
      return { label: String(notice.status), tone: 'neutral', detail: null };
  }
}

/** Avvisi il cui stato cambia da solo entro poco (la pagina si aggiorna): in partenza o in invio. */
export const changesSoon = (notice: Pick<NotificationResponse, 'status' | 'delivery'>): boolean =>
  notice.status === 'sending' || (notice.status === 'pending' && notice.delivery === 'due');

/** Quanti avvisi c'erano nello stesso messaggio. */
export function groupingText(notice: Pick<NotificationResponse, 'message'>): string | null {
  const message = notice.message;
  if (message === null) return null;
  if (message.noticeCount <= 1) return 'Da solo nel messaggio';
  return `In un messaggio con ${countLabel(message.noticeCount, 'avviso', 'avvisi')}`;
}

/** I conteggi inviati con il riepilogo del mattino (solo numeri, come nel messaggio). */
export function digestLines(digest: NonNullable<NotificationResponse['digest']>): string[] {
  return [
    `Scadenze di oggi: ${digest.dueToday}`,
    `Scadute: ${digest.overdue}`,
    `Consensi in attesa: ${digest.approvalsPending}`,
    `Azioni da chiarire: ${digest.uncertainActions}`,
    digest.signals === null ? 'Segnali del cruscotto: non calcolati (riga non inviata)' : `Segnali del cruscotto: ${digest.signals}`,
    ...(digest.connections ? [`Collegamenti da rinnovare: ${digest.connections}`] : []),
  ];
}

/** I numeri inviati con l'avviso di soglia della spesa dei modelli (come nel messaggio, nessun calcolo). */
export function budgetLines(budget: NonNullable<NotificationResponse['budget']>): string[] {
  return [
    `Mese: ${budget.month}`,
    budget.threshold >= 100 ? 'Soglia: tetto raggiunto (100%)' : `Soglia superata: ${budget.threshold}%`,
    `Impegnato: ${eurText(budget.committedEur)} su ${eurText(budget.limitEur)}`,
  ];
}

const REPORT_LEVEL_WORDS: Record<NonNullable<NonNullable<NotificationResponse['report']>['level']>, string> = {
  ok: 'nessun problema segnalato',
  attention: 'da guardare',
  critical: 'critico',
};

const REPORT_REASON_WORDS: Record<NonNullable<NonNullable<NotificationResponse['report']>['reason']>, string> = {
  budget: 'il tetto di spesa non lo ammetteva',
  emergency_stop: 'arresto di emergenza attivo',
  model: 'modello non assegnato o non ammesso',
  region: 'regione dei dati non ammessa',
  provider: 'il fornitore del modello non ha risposto',
  output: 'risposta del modello non valida',
  expired: 'rimasto in coda o a metà oltre il tempo massimo',
  input: 'dati da inviare non validi o troppo grandi',
  other: 'altro motivo (vedi la scheda del rapporto)',
};

/** Che cosa ha detto l'avviso di un rapporto pianificato: stato o motivo dai codici chiusi, rimando alla scheda. */
export function reportLines(report: NonNullable<NotificationResponse['report']>): string[] {
  return [
    report.level !== null
      ? `Stato del rapporto: ${REPORT_LEVEL_WORDS[report.level] ?? report.level}`
      : report.reason !== null
        ? `Motivo: ${REPORT_REASON_WORDS[report.reason] ?? report.reason}`
        : 'Rapporto pronto',
  ];
}

/** Scheda del rapporto dell'avviso (solo un identificativo UUID), altrimenti null. */
export function reportTarget(report: NonNullable<NotificationResponse['report']>): string | null {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(report.reportId) ? `/rapporti/${report.reportId}` : null;
}

/** Pagine a cui portano i messaggi, in parole. */
const LINK_PAGE: Record<string, string> = {
  '/approvazioni': 'Approvazioni',
  '/impostazioni/registro': 'Registro delle azioni',
  '/fatture/importazioni': 'Fatture · Importazioni',
  '/posta/letture': 'Posta · Letture',
  '/calendario/sincronizzazioni': 'Calendario · Sincronizzazioni',
  '/impostazioni': 'Impostazioni',
  [CONNECTIONS_HREF]: 'Impostazioni · Collegamenti',
  '/scadenze': 'Scadenze',
  '/amministrazione': 'Cruscotto',
  '/impostazioni/modelli/spesa': 'Modelli · Spesa',
  '/impostazioni/modelli/forzature': 'Modelli · Forzature',
  '/impostazioni/backup': 'Impostazioni · Backup',
  '/rapporti': 'Rapporti',
  '/compiti': 'Compiti',
  '/compiti?chiusura=true': 'Compiti · Chiusure da decidere',
  '/compiti?domande=true': 'Compiti · Domande senza risposta',
  '/impostazioni/battito': 'Impostazioni · Battito',
};

/**
 * Rimando interno alla pagina dell'avviso: solo percorsi relativi della dashboard, mai indirizzi esterni. Un filtro
 * nell'indirizzo è ammesso solo se il percorso intero è tra quelli scritti qui sopra.
 */
export function linkTarget(path: string): { href: string; label: string } | null {
  if (Object.hasOwn(LINK_PAGE, path)) return { href: path, label: LINK_PAGE[path] ?? path };
  if (!/^\/[a-z0-9/-]*$/.test(path) || path.startsWith('//')) return null;
  return { href: path, label: path };
}

/** Riga del registro dell'invio incerto, se c'è. */
export function ledgerTarget(notice: Pick<NotificationResponse, 'status' | 'message'>): string | null {
  const id = notice.message?.ledgerId;
  if (notice.status !== 'uncertain' || !id) return null;
  return `/impostazioni/registro/${encodeURIComponent(id)}`;
}

// ——— Collegamento ———

export type StepState = 'done' | 'missing' | 'unknown';

export const STEP_STATE: Record<StepState, Label> = {
  done: { label: 'Fatto', tone: 'success' },
  missing: { label: 'Manca', tone: 'danger' },
  unknown: { label: 'Non ancora noto', tone: 'neutral' },
};

export type StepKey = 'bot' | 'permission' | 'link' | 'reconfigure';

export interface ConnectionStep {
  key: StepKey;
  title: string;
  state: StepState;
  /** Come stanno le cose, in una frase. */
  text: string;
}

/** I quattro passi del collegamento, ognuno con il suo esito, solo dai campi dell'API. */
export function connectionSteps(c: NotificationConnectionResponse): ConnectionStep[] {
  const bot: ConnectionStep =
    c.configured === 'yes'
      ? { key: 'bot', title: 'Bot configurato nel worker', state: 'done', text: `Il worker ha token e conversazione validi${c.declaredAt ? ` (dichiarato il ${formatDateTime(c.declaredAt)})` : ''}.` }
      : c.configured === 'no'
        ? { key: 'bot', title: 'Bot configurato nel worker', state: 'missing', text: 'Il worker ha dichiarato che mancano un token del bot o una conversazione validi.' }
        : { key: 'bot', title: 'Bot configurato nel worker', state: 'unknown', text: 'Il worker non ha ancora dichiarato nulla per questa azienda: riavvialo, e all’avvio dirà se il bot è configurato.' };
  const permission: ConnectionStep = c.permission.allowed
    ? { key: 'permission', title: `Permesso dell’agente ${c.agentKey}`, state: 'done', text: 'Il Governor consente l’invio delle notifiche.' }
    : { key: 'permission', title: `Permesso dell’agente ${c.agentKey}`, state: 'missing', text: `${ruleText(c.permission.ruleCode)} (${c.permission.ruleCode})` };
  const link: ConnectionStep =
    c.linkConfigured === true
      ? { key: 'link', title: 'Indirizzo pubblico dell’interfaccia', state: 'done', text: 'I messaggi portano il link alla pagina da guardare.' }
      : c.linkConfigured === false
        ? { key: 'link', title: 'Indirizzo pubblico dell’interfaccia', state: 'missing', text: 'I messaggi partono senza link: dicono che c’è qualcosa, non dove.' }
        : { key: 'link', title: 'Indirizzo pubblico dell’interfaccia', state: 'unknown', text: 'Lo dichiara il worker all’avvio: non l’ha ancora fatto.' };
  const reconfigure: ConnectionStep = c.reconfigureRequired
    ? {
        key: 'reconfigure',
        title: 'Bot funzionante',
        state: 'missing',
        text: `Da riconfigurare${c.reconfigureAt ? ` dal ${formatDateTime(c.reconfigureAt)}` : ''}: ${c.reconfigureCode ? codeText(c.reconfigureCode) : 'Telegram ha rifiutato l’invio.'}`,
      }
    : c.configured === 'yes'
      ? { key: 'reconfigure', title: 'Bot funzionante', state: 'done', text: c.lastSentAt ? 'Nessun errore che chieda di riconfigurarlo.' : 'Nessun errore finora; nessun messaggio ancora inviato.' }
      : { key: 'reconfigure', title: 'Bot funzionante', state: 'unknown', text: 'Si saprà al primo invio, quando il bot sarà configurato.' };
  return [bot, permission, link, reconfigure];
}

/** Riepilogo dello stato in una etichetta, per la pagina e per lo stato dei collegamenti in Impostazioni. */
export function connectionHeadline(c: NotificationConnectionResponse): Label & { text: string } {
  if (c.reconfigureRequired) return { label: 'Da riconfigurare', tone: 'danger', text: 'il bot va riconfigurato: le notifiche non partono' };
  if (c.configured === 'unknown') return { label: 'Non ancora noto', tone: 'neutral', text: 'il worker non ha ancora dichiarato se il bot è configurato' };
  if (c.configured === 'no') return { label: 'Non configurato', tone: 'warning', text: 'il bot non è configurato: nessuna notifica parte' };
  if (!c.permission.allowed) return { label: 'Permesso mancante', tone: 'danger', text: `l’agente ${c.agentKey} non ha il permesso: le notifiche restano ferme` };
  if (c.linkConfigured !== true) return { label: 'Attivo, senza link', tone: 'warning', text: 'le notifiche partono, ma senza il link alla dashboard' };
  return { label: 'Attivo', tone: 'success', text: 'le notifiche partono, con il link alla dashboard' };
}

// ——— Notifica di prova ———

/**
 * Si può chiedere una prova? Spenta, con il motivo, quando non può funzionare: non configurato (o non ancora noto),
 * da riconfigurare, permesso mancante, una prova ancora in attesa o in invio (`latestTest`: l'ultima chiesta).
 */
export function testAvailability(c: NotificationConnectionResponse, latestTest: Pick<NotificationResponse, 'status'> | null): { allowed: true } | { allowed: false; reason: string } {
  if (c.configured === 'unknown') return { allowed: false, reason: 'Il worker non ha ancora dichiarato nulla: riavvialo, poi riprova.' };
  if (c.configured === 'no') return { allowed: false, reason: 'Il bot non è configurato: segui i passi qui sopra.' };
  if (c.reconfigureRequired) return { allowed: false, reason: 'Il bot va riconfigurato: la prova non partirebbe.' };
  if (!c.permission.allowed) return { allowed: false, reason: `L’agente ${c.agentKey} non ha il permesso: la prova resterebbe ferma.` };
  if (latestTest && (latestTest.status === 'pending' || latestTest.status === 'sending')) {
    return { allowed: false, reason: 'C’è già una prova in attesa: aspetta il suo esito.' };
  }
  return { allowed: true };
}

// ——— Home ———

/**
 * Riga di «Da guardare» sulle notifiche, solo se qualcosa non va: bot da riconfigurare, avvisi fermi (permesso o
 * configurazione), avvisi non inviati negli ultimi sette giorni. Gli esiti incerti no: li conta già la riga delle
 * azioni da chiarire (stanno nel registro). Null se va tutto bene.
 */
export function notificationWatch(s: NotificationSummaryResponse): { detail: string; tone: 'warning' | 'danger'; meta: string } | null {
  const parts: string[] = [];
  if (s.reconfigureRequired) parts.push('il bot va riconfigurato');
  if (s.blocked > 0) parts.push(`${countLabel(s.blocked, 'avviso fermo', 'avvisi fermi')} (permesso o configurazione)`);
  if (s.failedRecent > 0) parts.push(`${countLabel(s.failedRecent, 'avviso non inviato', 'avvisi non inviati')} negli ultimi 7 giorni`);
  if (parts.length === 0) return null;
  const text = parts.join(', ');
  return {
    detail: `Notifiche: ${text}`,
    tone: s.reconfigureRequired || s.blocked > 0 ? 'danger' : 'warning',
    meta: s.lastSentAt ? `Ultimo invio riuscito ${formatDateTime(s.lastSentAt)}` : 'Nessun invio riuscito finora',
  };
}
