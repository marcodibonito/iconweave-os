// Pianificazione dei rapporti degli agenti vista dall'interfaccia: giorni, ora, prossima esecuzione, stima del mese,
// ultimo turno e motivi dei salti, in parole; corpo del salvataggio dal modulo HTML; parametri dell'anteprima letti
// dall'indirizzo; esiti dopo il ricaricamento. Qui non si calcola nulla: prossima esecuzione, turni rimasti e stima li
// dà l'API con le regole pure del worker (importi come stringhe decimali, mai ricalcolati). Provato in
// report-schedule-labels.test.ts.
import {
  AGENT_REPORT_ORIGINS,
  type AgentReportBlocker,
  type AgentReportListItem,
  type AgentReportOrigin,
  type AgentReportScheduleEnableBlocker,
  type AgentReportScheduleEstimate,
  type AgentReportScheduleModel,
  type AgentReportScheduleResponse,
  type AgentReportScheduleTurn,
  type AgentReportScheduleUpdate,
  agentReportSchedulePreviewQuerySchema,
  agentReportScheduleUpdateSchema,
  type AgentReportSkipCode,
  type AgentReportTaskKey,
  isAgentReportScheduleTask,
  MODEL_BUDGET_DENY_CODE_VALUES,
  type SchedulableReportTaskKey,
} from '@iconweave/contracts';
import { isoDate, zonedParts } from './calendar';
import { type FormSpec, text } from './crm-forms';
import type { Label } from './crm-labels';
import { formatDateTime } from './format';
import type { FilterSpec } from './list-params';
import { AGENT_BUDGET_HREF, eurText } from './model-budget-labels';
import { regionPlace } from './model-labels';

const TIME_ZONE = 'Europe/Rome';

// ——— Origine dei rapporti ———

export const REPORT_ORIGIN: Readonly<Record<AgentReportOrigin, Label & { text: string }>> = {
  manual: { label: 'Chiesto a mano', tone: 'neutral', text: 'Chiesto da te con il pulsante della pagina.' },
  scheduled: { label: 'Pianificato', tone: 'medium', text: 'Partito da solo, secondo la pianificazione che hai acceso.' },
  heartbeat: { label: 'Dal battito', tone: 'medium', text: 'Partito da solo, dal battito dei compiti che hai acceso.' },
};

export const originLabel = (origin: string): Label & { text: string } =>
  Object.hasOwn(REPORT_ORIGIN, origin) ? REPORT_ORIGIN[origin as AgentReportOrigin] : { label: origin, tone: 'neutral', text: '' };

export const ORIGIN_FILTER: FilterSpec = { param: 'origine', apiParam: 'origin', values: AGENT_REPORT_ORIGINS };

/** Riga dell'origine nella scheda: pianificato con il giorno del turno, oppure chiesto a mano. */
export function originDetail(report: Pick<AgentReportListItem, 'origin' | 'scheduledFor'>): string {
  if (report.origin === 'scheduled') {
    return report.scheduledFor ? `Pianificato: turno di ${dayText(report.scheduledFor)}` : 'Pianificato';
  }
  return REPORT_ORIGIN.manual.label;
}

// ——— Giorni e ore ———

export const WEEKDAY_TEXT: Readonly<Record<number, string>> = {
  1: 'lunedì',
  2: 'martedì',
  3: 'mercoledì',
  4: 'giovedì',
  5: 'venerdì',
  6: 'sabato',
  7: 'domenica',
};

export const WEEKDAY_SHORT: Readonly<Record<number, string>> = { 1: 'Lun', 2: 'Mar', 3: 'Mer', 4: 'Gio', 5: 'Ven', 6: 'Sab', 7: 'Dom' };

const joinWords = (words: readonly string[]): string =>
  words.length <= 1 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} e ${words[words.length - 1]}`;

/** Giorni scelti in parole: «tutti i giorni», «dal lunedì al venerdì», «sabato e domenica», «lunedì, mercoledì e venerdì». */
export function weekdaysText(weekdays: readonly number[]): string {
  const days = [...new Set(weekdays)].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
  if (days.length === 0) return 'nessun giorno';
  if (days.length === 7) return 'tutti i giorni';
  const consecutive = days.every((day, i) => i === 0 || day === (days[i - 1] as number) + 1);
  if (consecutive && days.length >= 3) return `dal ${WEEKDAY_TEXT[days[0] as number]} al ${WEEKDAY_TEXT[days[days.length - 1] as number]}`;
  return joinWords(days.map((d) => WEEKDAY_TEXT[d] as string));
}

/** Giorno di calendario `AAAA-MM-GG` in parole (giorno della settimana, giorno e mese), senza fuso: è già un giorno di Roma. */
export function dayText(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  const utc = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return new Intl.DateTimeFormat('it-IT', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(utc);
}

/** Ora di un istante nel fuso di Roma (`07:30`). */
function romeTime(at: string): string {
  return new Intl.DateTimeFormat('it-IT', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at));
}

/** Prossima esecuzione in parole: «lunedì 16 novembre alle 07:30 (ora di Roma)»; senza, perché. */
export function nextRunText(nextRun: { date: string; at: string } | null, enabled: boolean): string {
  if (!enabled) return 'Nessuna: la pianificazione è spenta.';
  if (!nextRun) return 'Nessuna nei prossimi giorni.';
  return `${dayText(nextRun.date)} alle ${romeTime(nextRun.at)} (ora di Roma)`;
}

/** Stima del mese, solo informazione: importi come li dà l'API. */
export function estimateText(estimate: AgentReportScheduleEstimate): string {
  if (estimate.remainingRuns === 0) return `Nessuna esecuzione rimasta in ${monthText(estimate.month)}.`;
  const runs = estimate.remainingRuns === 1 ? '1 esecuzione' : `${estimate.remainingRuns} esecuzioni`;
  if (estimate.estimateEur === null || estimate.maxCostEur === null) {
    return `${runs} rimaste in ${monthText(estimate.month)}; costo non calcolabile adesso (manca il tetto di spesa o il modello).`;
  }
  return `Fino a ${eurText(estimate.estimateEur)} per ${runs} rimaste in ${monthText(estimate.month)} (al massimo ${eurText(estimate.maxCostEur)} ciascuna).`;
}

export const ESTIMATE_NOTE =
  'Solo informazione: nulla viene prenotato adesso. Ogni esecuzione prenota il suo costo quando parte e il tetto di spesa resta valido. Prima di creare il rapporto si guarda se il suo costo massimo, lo stesso della richiesta a mano, sta nei tetti con il modello principale o con la riserva: se non ci sta con nessuno dei due, il turno salta e lo dice qui.';

const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];

/** Mese `AAAA-MM` in parole. */
export function monthText(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  const name = match ? MONTHS[Number(match[2]) - 1] : undefined;
  return match && name ? `${name} ${match[1]}` : month;
}

/** Modello che lo scriverebbe, con il luogo dei dati. */
export function scheduleModelText(model: AgentReportScheduleModel | null): string {
  if (!model) return 'Nessun modello assegnato';
  return `«${model.label}» (${model.modelId}), dati trattati ${regionPlace(model.region)}`;
}

export const WINDOW_NOTE = (minutes: number): string =>
  `Il turno vale per ${minutes / 60} ore dall'ora scelta: se in quel tempo il rapporto non può partire (worker fermo, arresto di emergenza, tetto assente, costo che non sta nei tetti, un altro rapporto in corso), quel turno salta. Se il motivo sparisce prima della fine, parte. Nessun recupero dei turni persi.`;

// ——— Motivi dei salti e blocchi ———

export interface ReportSkipText {
  /** Frammento dopo «saltato,»: perché il turno è saltato. */
  reason: string;
  /** Che cosa fare, o come si scioglie da solo. */
  text: string;
  /** Pagine dove si può fare; vuoto se non c'è nulla da cambiare altrove. */
  links: readonly { href: string; label: string }[];
}

const SPENDING_LINK = { href: '/impostazioni/modelli/spesa', label: 'Spesa dei modelli' };
const AGENT_BUDGET_LINK = { href: AGENT_BUDGET_HREF, label: 'Tetto per agente' };
const MODELS_LINK = { href: '/impostazioni/modelli', label: 'Modelli degli agenti' };
const CATALOG_LINK = { href: '/impostazioni/modelli/catalogo', label: 'Catalogo dei modelli' };

export const SKIP_TEXT: Readonly<Record<AgentReportSkipCode, ReportSkipText>> = {
  BUDGET_NOT_SET: {
    reason: 'non c’era un tetto di spesa',
    text: 'Senza un tetto di spesa dei modelli nessun rapporto parte: salterà a ogni turno finché non ne fissi uno. Il tetto lo decidi tu.',
    links: [SPENDING_LINK],
  },
  EMERGENCY_STOP: {
    reason: 'l’arresto di emergenza era attivo',
    text: 'Con l’arresto attivo nessun modello viene chiamato. I turni ripartono da soli quando lo rilasci.',
    links: [{ href: '/impostazioni', label: 'Arresto di emergenza' }],
  },
  REPORT_PENDING: {
    reason: 'un altro rapporto dello stesso tipo era in coda o in preparazione',
    text: 'Non serve fare nulla: il prossimo turno parte da solo, se quel rapporto nel frattempo è finito.',
    links: [],
  },
  AGENT_MISSING: {
    reason: 'l’agente non è registrato in questa azienda',
    text: 'Aspettare non basta: senza l’agente il rapporto non può nascere. Controlla gli agenti registrati, oppure spegni questa pianificazione.',
    links: [{ href: '/impostazioni/agenti', label: 'Agenti e permessi' }],
  },
  NOTHING_TO_REVIEW: {
    reason: 'non c’era nessuna iniziativa da esaminare (nessuna aperta né chiusa negli ultimi 7 giorni)',
    text: 'Non serve fare nulla: il turno riparte da solo quando c’è un’iniziativa da guardare.',
    links: [{ href: '/iniziative', label: 'Iniziative' }],
  },
  AGENT_BUDGET_REACHED: {
    reason: 'il costo massimo del rapporto non stava più nel tetto del mese dell’agente (o il suo tetto è zero)',
    text:
      'I turni ripartono da soli il mese dopo, se non vuoi cambiare il tetto prima. Se invece il tetto dell’agente è zero, resta fermo finché non lo cambi. Gli altri agenti continuano.',
    links: [AGENT_BUDGET_LINK],
  },
  COST_NOT_COMPUTABLE: {
    reason: 'non si può dire quanto costerebbe al massimo il rapporto',
    text:
      'La strada del modello non accetta un limite alla risposta e la voce ha un prezzo d’uscita, oppure i prezzi non sono in euro né in dollari. ' +
      'Aspettare non basta: correggi valuta e prezzi della voce nel catalogo (zero solo se davvero non paghi a consumo), oppure assegna all’agente un modello su un’altra strada.',
    links: [CATALOG_LINK, MODELS_LINK],
  },
  CALL_BUDGET_EXCEEDED: {
    reason: 'un solo rapporto potrebbe costare più del tetto per chiamata',
    text: 'Aspettare non basta: scegli per l’agente un modello meno caro, principale o di riserva, oppure alza il tetto per chiamata se lo ritieni giusto.',
    links: [MODELS_LINK, SPENDING_LINK],
  },
  BUDGET_EXHAUSTED: {
    reason: 'il costo massimo del rapporto non stava in ciò che restava del tetto del giorno o del mese',
    text: 'Non serve fare nulla: i turni ripartono da soli il giorno o il mese dopo. Se non vuoi aspettare, i tetti li decidi tu.',
    links: [SPENDING_LINK],
  },
  AGENT_BUDGET_TOO_LOW: {
    reason: 'un solo rapporto potrebbe costare più dell’intero tetto del mese dell’agente',
    text:
      'Nemmeno il mese nuovo basta: scegli per l’agente un modello meno caro, principale o di riserva, oppure alza il suo tetto o toglilo (resta quello generale). Gli altri agenti continuano.',
    links: [MODELS_LINK, AGENT_BUDGET_LINK],
  },
};

/**
 * Ostacoli di oggi (dalla verifica preventiva) per cui il turno salterebbe senza creare il rapporto: la spesa, l'arresto e
 * la rassegna senza iniziative. Con gli altri (modello, regione, strada) il rapporto nasce e risulta non riuscito.
 */
export const turnWouldSkip = (code: AgentReportBlocker): boolean =>
  (MODEL_BUDGET_DENY_CODE_VALUES as readonly string[]).includes(code) || code === 'EMERGENCY_STOP' || code === 'NOTHING_TO_REVIEW';

export const warningsTitle = (codes: readonly AgentReportBlocker[]): string =>
  codes.some(turnWouldSkip)
    ? 'Adesso il rapporto non partirebbe: il turno salterebbe, senza creare un rapporto.'
    : 'Adesso il rapporto non partirebbe: il turno lo segnerebbe come non riuscito finché non lo sistemi.';

/** Turno di OGGI (Roma) di un compito, solo se è saltato e il motivo si conosce; altrimenti null. */
export function skippedTurnToday(
  schedules: readonly Pick<AgentReportScheduleResponse, 'taskKey' | 'lastTurn'>[],
  taskKey: string,
  now: Date,
): { taskKey: SchedulableReportTaskKey; skip: ReportSkipText } | null {
  const turn = schedules.find((schedule) => schedule.taskKey === taskKey)?.lastTurn;
  if (!isAgentReportScheduleTask(taskKey) || !turn || turn.status !== 'skipped' || turn.skipCode === null) return null;
  if (turn.scheduledFor !== isoDate(zonedParts(now, TIME_ZONE))) return null;
  return { taskKey, skip: SKIP_TEXT[turn.skipCode] };
}

export const ENABLE_BLOCKER_TEXT: Readonly<Record<AgentReportScheduleEnableBlocker, { text: string; href: string; linkLabel: string }>> = {
  BUDGET_NOT_SET: {
    text: 'Manca il tetto di spesa dei modelli: senza, la pianificazione non si accende.',
    href: '/impostazioni/modelli/spesa',
    linkLabel: 'Decidi il tetto di spesa',
  },
  AGENT_MISSING: { text: 'L’agente non è registrato in questa azienda.', href: '/impostazioni/agenti', linkLabel: 'Agenti e permessi' },
  MODEL_NOT_ASSIGNED: { text: 'L’agente non ha un modello assegnato.', href: '/impostazioni/modelli', linkLabel: 'Modelli degli agenti' },
};

/** Ultimo turno in parole: creato (con il rimando al rapporto) o saltato con il motivo. */
export function lastTurnText(turn: AgentReportScheduleTurn | null): { text: string; reportId: string | null; skip: ReportSkipText | null } {
  if (!turn) return { text: 'Nessun turno ancora.', reportId: null, skip: null };
  const day = dayText(turn.scheduledFor);
  if (turn.status === 'created') return { text: `Turno di ${day}: rapporto creato.`, reportId: turn.report?.id ?? null, skip: null };
  const skip = turn.skipCode ? SKIP_TEXT[turn.skipCode] : null;
  const reason = skip?.reason ?? 'motivo non registrato';
  return { text: `Turno di ${day}: saltato, ${reason} (motivo registrato il ${formatDateTime(turn.updatedAt)}).`, reportId: null, skip };
}

// ——— Conferma ———

export interface ScheduleConfirmFacts {
  taskTitle: string;
  time: string;
  weekdays: readonly number[];
  nextRun: { date: string; at: string } | null;
  model: AgentReportScheduleModel | null;
  estimate: AgentReportScheduleEstimate;
  windowMinutes: number;
}

/** Testo della conferma: ripete ora, giorni, prossima esecuzione, modello, regione e stima dati dall'API. */
export function scheduleConfirmMessage(facts: ScheduleConfirmFacts): string {
  return [
    `${facts.taskTitle}: partirà da solo alle ${facts.time} (ora di Roma), ${weekdaysText(facts.weekdays)}.`,
    `Prossima esecuzione: ${nextRunText(facts.nextRun, true)}.`,
    `Modello: ${scheduleModelText(facts.model)}.`,
    `Stima del mese: ${estimateText(facts.estimate)} ${ESTIMATE_NOTE}`,
    WINDOW_NOTE(facts.windowMinutes),
  ].join(' ');
}

// ——— Modulo ———

export const REPORT_SCHEDULE_FIELDS = ['expectedVersion', 'enabled', 'time', 'weekdays', 'reason'] as const;

function version(form: FormData): number {
  const value = text(form, 'expectedVersion').trim();
  return /^\d{1,9}$/.test(value) ? Number(value) : -1;
}

/** Giorni dal modulo: ogni casella spuntata è un valore `weekdays`; un valore non numerico diventa 0 (lo schema lo respinge). */
function weekdaysOf(form: FormData): number[] {
  return form.getAll('weekdays').map((value) => (typeof value === 'string' && /^\d$/.test(value) ? Number(value) : 0));
}

export const reportScheduleSpec: FormSpec<unknown> = {
  fields: REPORT_SCHEDULE_FIELDS,
  schema: agentReportScheduleUpdateSchema,
  read: (form) => ({
    expectedVersion: version(form),
    enabled: text(form, 'enabled') === 'true',
    time: text(form, 'time').trim(),
    weekdays: weekdaysOf(form),
    reason: text(form, 'reason'),
  }),
};

export type ReportScheduleBody = AgentReportScheduleUpdate;

/** Anteprima chiesta dalla pagina (`?pianifica=&ora=&giorno=`): solo un compito noto e valori validi, altrimenti il perché. */
export function readSchedulePreview(search: Record<string, string | string[] | undefined>):
  | { kind: 'none' }
  | { kind: 'invalid'; taskKey: AgentReportTaskKey; message: string }
  | { kind: 'ok'; taskKey: AgentReportTaskKey; time: string; weekdays: number[] } {
  const raw = Array.isArray(search.pianifica) ? search.pianifica[0] : search.pianifica;
  if (!isAgentReportScheduleTask(raw)) return { kind: 'none' };
  const time = Array.isArray(search.ora) ? search.ora[0] : search.ora;
  const days = search.giorno === undefined ? [] : Array.isArray(search.giorno) ? search.giorno : [search.giorno];
  const parsed = agentReportSchedulePreviewQuerySchema.safeParse({ time: time ?? '', weekdays: days.join(',') });
  if (!parsed.success) return { kind: 'invalid', taskKey: raw, message: 'Ora o giorni non validi: scegli un’ora (per esempio 07:30) e almeno un giorno.' };
  if (parsed.data.weekdays.length === 0) return { kind: 'invalid', taskKey: raw, message: 'Scegli almeno un giorno per accendere la pianificazione.' };
  return { kind: 'ok', taskKey: raw, time: parsed.data.time, weekdays: parsed.data.weekdays };
}

/** Indirizzo dell'anteprima (per l'API) dai valori già controllati. */
export const previewApiPath = (taskKey: AgentReportTaskKey, time: string, weekdays: readonly number[]): string =>
  `/agent-reports/schedules/${encodeURIComponent(taskKey)}/preview?time=${encodeURIComponent(time)}&weekdays=${weekdays.join(',')}`;

export const scheduleAnchor = (taskKey: string): string => `pianificazione-${taskKey.replace(/[^a-z0-9_-]/gi, '-')}`;

// ——— Esiti dopo il ricaricamento ———

export const SCHEDULE_OUTCOMES = {
  'pianificazione-accesa': {
    tone: 'success',
    text: 'Pianificazione accesa e salvata in una versione nuova: il rapporto partirà da solo all’ora scelta, se il worker è avviato.',
  },
  'pianificazione-spenta': { tone: 'success', text: 'Pianificazione spenta: nessun rapporto partirà da solo finché non la riaccendi.' },
  'pianificazione-in-conflitto': {
    tone: 'error',
    text: 'La pianificazione era stata cambiata da un’altra parte dopo che avevi aperto la pagina: niente è stato salvato. La pagina mostra ora quella vera: controllala e ripeti il cambio se serve ancora.',
  },
} as const satisfies Record<string, { tone: 'success' | 'error'; text: string }>;

export type ScheduleOutcome = keyof typeof SCHEDULE_OUTCOMES;

export function readScheduleOutcome(value: string | string[] | undefined): ScheduleOutcome | null {
  const key = Array.isArray(value) ? value[0] : value;
  return key !== undefined && Object.hasOwn(SCHEDULE_OUTCOMES, key) ? (key as ScheduleOutcome) : null;
}
