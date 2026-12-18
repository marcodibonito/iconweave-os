import { addDays, romeDate } from './deadline-rules.js';
import { daysBetween } from './finance-rules.js';
import { romeInstant } from './notification-rules.js';

// Regole pure dei compiti degli agenti e del battito (27/11/2026, puntata 62). Un compito lo affida il proprietario a un
// agente; solo il proprietario ne cambia lo stato (l'agente è al grado A: osserva e suggerisce, regola 9). Il battito
// chiede da solo un aggiornamento all'agente ogni tanto, solo con il battito acceso per l'azienda e per il compito; le
// regole qui dicono quando un aggiornamento è dovuto, quando non c'è nulla di nuovo da chiedere e quanto può costare al
// mese, mai salvato. Le stesse regole di stato le impone il database (migrazione 0060). Nessun framework, database, rete
// o LLM (regola 1); l'orologio arriva sempre da fuori.

/** Chi ha creato il compito: il proprietario, oppure il CEO con una proposta (la puntata successiva). */
export const AGENT_TASK_ORIGINS = ['owner', 'ceo'] as const;
export type AgentTaskOrigin = (typeof AGENT_TASK_ORIGINS)[number];

/** Agenti a cui si affida un compito (uguali al CHECK del database). */
export const AGENT_TASK_AGENT_KEYS = ['ceo', 'cfo', 'cmo', 'cto', 'rnd'] as const;
export type AgentTaskAgentKey = (typeof AGENT_TASK_AGENT_KEYS)[number];

export const AGENT_TASK_STATUSES = ['proposed', 'open', 'in_progress', 'blocked', 'done', 'rejected', 'cancelled'] as const;
export type AgentTaskStatus = (typeof AGENT_TASK_STATUSES)[number];

/**
 * Transizioni ammesse, del proprietario (solo `proposed → open` anche del CEO, con un uso ammesso di una delega). Una proposta del CEO si accetta (`open`) o si respinge (`rejected`); un
 * compito aperto si avvia, si blocca, si chiude o si annulla; uno bloccato si riapre, riparte o si annulla.
 */
export const AGENT_TASK_TRANSITIONS: Readonly<Record<AgentTaskStatus, readonly AgentTaskStatus[]>> = Object.freeze({
  proposed: ['open', 'rejected'],
  open: ['in_progress', 'blocked', 'done', 'cancelled'],
  in_progress: ['blocked', 'done', 'cancelled'],
  blocked: ['open', 'in_progress', 'cancelled'],
  done: [],
  rejected: [],
  cancelled: [],
});

/** Stati finali: il compito non cambia più (niente modifiche, note né aggiornamenti). */
export const FINAL_AGENT_TASK_STATUSES: readonly AgentTaskStatus[] = ['done', 'rejected', 'cancelled'];
/** Stati in cui un compito si modifica e riceve note: tutti quelli non finali. */
export const OPEN_AGENT_TASK_STATUSES: readonly AgentTaskStatus[] = ['proposed', 'open', 'in_progress', 'blocked'];
/** Stati in cui si chiede a mano un aggiornamento all'agente (una proposta non ancora accettata no). */
export const MANUAL_UPDATE_STATUSES: readonly AgentTaskStatus[] = ['open', 'in_progress', 'blocked'];
/** Stati in cui il battito chiede un aggiornamento (un compito bloccato aspetta il proprietario). */
export const HEARTBEAT_TASK_STATUSES: readonly AgentTaskStatus[] = ['open', 'in_progress'];
/** Stati d'arrivo che chiedono il motivo. */
export const REASON_REQUIRED_STATUSES: readonly AgentTaskStatus[] = ['blocked', 'rejected', 'cancelled'];

/** Tetti di lunghezza (uguali ai CHECK del database). */
export const AGENT_TASK_LIMITS = Object.freeze({ title: 200, description: 4000, note: 4000, reason: 500 });

export const isAgentTaskStatus = (value: string): value is AgentTaskStatus =>
  (AGENT_TASK_STATUSES as readonly string[]).includes(value);
export const isFinalAgentTaskStatus = (status: AgentTaskStatus): boolean => FINAL_AGENT_TASK_STATUSES.includes(status);
export const isAgentTaskTransitionAllowed = (from: AgentTaskStatus, to: AgentTaskStatus): boolean =>
  AGENT_TASK_TRANSITIONS[from].includes(to);

export type AgentTaskTransitionIssue = 'TRANSITION_NOT_ALLOWED' | 'REASON_REQUIRED' | 'REASON_TOO_LONG';

/** Controllo di un cambio di stato con il motivo (vuoto o di soli spazi = assente). */
export function checkAgentTaskTransition(
  from: AgentTaskStatus,
  to: AgentTaskStatus,
  reason: string | null | undefined,
): { ok: true } | { ok: false; issue: AgentTaskTransitionIssue } {
  if (!isAgentTaskTransitionAllowed(from, to)) return { ok: false, issue: 'TRANSITION_NOT_ALLOWED' };
  const text = reason?.trim() ?? '';
  if (REASON_REQUIRED_STATUSES.includes(to) && text === '') return { ok: false, issue: 'REASON_REQUIRED' };
  if (text.length > AGENT_TASK_LIMITS.reason) return { ok: false, issue: 'REASON_TOO_LONG' };
  return { ok: true };
}

/** Compito di rapporto dell'aggiornamento per l'agente responsabile. */
export const AGENT_TASK_UPDATE_TASK_KEYS = [
  'ceo.task_update',
  'cfo.task_update',
  'cmo.task_update',
  'cto.task_update',
  'rnd.task_update',
] as const;
export type AgentTaskUpdateTaskKey = (typeof AGENT_TASK_UPDATE_TASK_KEYS)[number];

export const agentTaskUpdateKey = (agentKey: AgentTaskAgentKey): AgentTaskUpdateTaskKey => `${agentKey}.task_update`;
export const isAgentTaskUpdateKey = (taskKey: string): taskKey is AgentTaskUpdateTaskKey =>
  (AGENT_TASK_UPDATE_TASK_KEYS as readonly string[]).includes(taskKey);

/** Giorni dalla data di oggi (Roma) alla scadenza: 0 il giorno stesso, negativo se passata; null senza scadenza. */
export function agentTaskDaysToDeadline(deadline: string | null, now: Date): number | null {
  return deadline === null ? null : daysBetween(romeDate(now), deadline);
}

/** Stati in cui una scadenza passata chiede qualcosa al proprietario: un compito proposto o concluso non è in ritardo. */
export const OVERDUE_TASK_STATUSES: readonly AgentTaskStatus[] = MANUAL_UPDATE_STATUSES;

/**
 * Compito scaduto (puntata 98): attivo, con la scadenza prima di oggi a Roma; il giorno stesso non è scaduto. È solo un segno
 * per il proprietario: non ferma il battito e non avvisa su Telegram.
 */
export function agentTaskOverdue(status: AgentTaskStatus, deadline: string | null, now: Date): boolean {
  const days = agentTaskDaysToDeadline(deadline, now);
  return days !== null && days < 0 && OVERDUE_TASK_STATUSES.includes(status);
}

// ---------------------------------------------------------------------------------------------------------------
// Battito
// ---------------------------------------------------------------------------------------------------------------

/** Intervalli fra due aggiornamenti dello stesso compito, in minuti. Nessuno è applicato da solo. */
export const HEARTBEAT_INTERVAL_MINUTES = Object.freeze({
  '15m': 15,
  '30m': 30,
  '1h': 60,
  '2h': 120,
  '4h': 240,
  '6h': 360,
  '12h': 720,
  '24h': 1440,
} as const);
export type HeartbeatInterval = keyof typeof HEARTBEAT_INTERVAL_MINUTES;
export const HEARTBEAT_INTERVALS = Object.keys(HEARTBEAT_INTERVAL_MINUTES) as HeartbeatInterval[];

export const isHeartbeatInterval = (value: string): value is HeartbeatInterval =>
  Object.prototype.hasOwnProperty.call(HEARTBEAT_INTERVAL_MINUTES, value);

export const heartbeatIntervalMs = (interval: HeartbeatInterval): number => HEARTBEAT_INTERVAL_MINUTES[interval] * 60_000;

/**
 * Motivi per cui il battito salta un compito, nell'ordine in cui si controllano. Registrati una volta per compito e per
 * motivo (la riga si riscrive solo se il motivo cambia).
 */
export const HEARTBEAT_SKIP_CODES = [
  'EMERGENCY_STOP',
  // compito aperto con una delega che non vale più, non ancora preso in carico dal proprietario (puntata 80)
  'DELEGATION_NOT_VALID',
  'BUDGET_NOT_SET',
  // costo massimo di un aggiornamento non calcolabile, o oltre il tetto per chiamata (puntata 94)
  'COST_NOT_COMPUTABLE',
  'CALL_BUDGET_EXCEEDED',
  // tetto del mese o del giorno: si scioglie da solo al mese o al giorno dopo
  'BUDGET_EXHAUSTED',
  // tetto mensile dell'agente responsabile: troppo basso per un solo aggiornamento (puntata 94), oppure consumato o a zero (puntata 86)
  'AGENT_BUDGET_TOO_LOW',
  'AGENT_BUDGET_REACHED',
  'AGENT_MISSING',
  'MODEL_NOT_ASSIGNED',
  'TASK_BUDGET_REACHED',
  'UPDATE_PENDING',
  // l'agente ha proposto di chiudere e il proprietario non ha ancora deciso (puntata 91)
  'CLOSURE_PENDING',
  // l'ultimo aggiornamento fa domande e il proprietario non ha ancora risposto né cambiato il compito (puntata 98)
  'QUESTIONS_PENDING',
  // gli ultimi aggiornamenti non sono riusciti, uno di fila all'altro (puntata 96)
  'UPDATES_FAILING',
  'NOTHING_NEW',
] as const;
export type HeartbeatSkipCode = (typeof HEARTBEAT_SKIP_CODES)[number];

/**
 * Chi può far ripartire il battito, per ogni motivo di salto (puntata 92). `owner`: solo il proprietario, e nessun altro
 * avviso glielo dice ⇒ il battito fermo avvisa. `other`: il motivo si scioglie da solo (`UPDATE_PENDING`, `NOTHING_NEW`,
 * `BUDGET_EXHAUSTED` al cambio del giorno o del mese, `AGENT_BUDGET_REACHED` al cambio del mese), ha già il suo avviso
 * (arresto di emergenza, soglie della spesa, chiusura proposta, domande senza risposta) o è una scelta del proprietario (tetto dell'agente a
 * zero). Elenco chiuso: un codice nuovo non compila finché non si classifica.
 */
export const HEARTBEAT_SKIP_RESOLVER: Readonly<Record<HeartbeatSkipCode, 'owner' | 'other'>> = Object.freeze({
  EMERGENCY_STOP: 'other',
  DELEGATION_NOT_VALID: 'owner',
  BUDGET_NOT_SET: 'owner',
  COST_NOT_COMPUTABLE: 'owner',
  CALL_BUDGET_EXCEEDED: 'owner',
  BUDGET_EXHAUSTED: 'other',
  AGENT_BUDGET_TOO_LOW: 'owner',
  AGENT_BUDGET_REACHED: 'other',
  AGENT_MISSING: 'owner',
  MODEL_NOT_ASSIGNED: 'owner',
  TASK_BUDGET_REACHED: 'owner',
  UPDATE_PENDING: 'other',
  CLOSURE_PENDING: 'other',
  QUESTIONS_PENDING: 'other',
  UPDATES_FAILING: 'owner',
  NOTHING_NEW: 'other',
});

/** Motivi di salto che solo il proprietario può togliere e che nessun altro avviso segnala. */
export const HEARTBEAT_STOPPED_CODES: readonly HeartbeatSkipCode[] = HEARTBEAT_SKIP_CODES.filter((code) => HEARTBEAT_SKIP_RESOLVER[code] === 'owner');

/** Da quanti minuti il battito dev'essere fermo prima di avvisare (proposto, da confermare). */
export const HEARTBEAT_STOPPED_NOTICE_MINUTES = 60;

/** Finestra di «nulla di nuovo»: un aggiornamento completato da meno di 24 ore su un compito invariato basta. */
export const HEARTBEAT_NOTHING_NEW_HOURS = 24;

// ——— Freno agli errori ripetuti (puntata 96) ———

/** Errori di fila dopo i quali il battito si ferma sul compito (proposto, da confermare). */
export const HEARTBEAT_FAILURES_STOP = 3;
/** Attesa in più, oltre l'intervallo, che gli errori di fila possono aggiungere al massimo (proposto, da confermare). */
export const HEARTBEAT_FAILURES_MAX_EXTRA_HOURS = 24;

/**
 * Che cosa dice un aggiornamento finito sul conto degli errori: `completed` lo azzera (anche con controlli non superati,
 * che sono un altro problema); `counts` è un errore che si ripeterebbe uguale; `neutral` non conta e non interrompe la fila
 * (interruzioni del worker, rifiuti che hanno già un loro motivo di salto, soggetto cambiato). La classificazione di ogni
 * codice d'esito sta nei contratti (`AGENT_TASK_UPDATE_OUTCOME_EFFECT`).
 */
export type HeartbeatUpdateEffect = 'completed' | 'counts' | 'neutral';

export interface HeartbeatFinishedUpdate {
  effect: HeartbeatUpdateEffect;
  requestedAt: Date;
}

/**
 * Errori di fila di un compito, dagli aggiornamenti finiti (qualunque origine, in qualunque ordine): si contano dal più
 * recente fino al primo completato, e solo quelli chiesti DOPO `resetAt`, cioè dopo l'ultima cosa fatta dal proprietario
 * che può aver tolto la causa (messaggio, modifica o cambio di stato del compito, modello dell'agente, versione del
 * battito). Restituisce gli errori contati, dal più recente: quanti sono è la lunghezza.
 */
export function heartbeatFailuresInARow<T extends HeartbeatFinishedUpdate>(updates: readonly T[], resetAt: Date | null): T[] {
  const failures: T[] = [];
  for (const update of [...updates].sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime())) {
    if (update.effect === 'completed' || (resetAt !== null && update.requestedAt.getTime() <= resetAt.getTime())) break;
    if (update.effect === 'counts') failures.push(update);
  }
  return failures;
}

/** Il battito è fermo sul compito per i troppi errori di fila. */
export const heartbeatStoppedByFailures = (failures: number): boolean => failures >= HEARTBEAT_FAILURES_STOP;

/**
 * Attesa fra l'ultima richiesta e la successiva: l'intervallo, raddoppiato a ogni errore di fila dopo il primo
 * (`intervallo × 2^(n-1)`), con l'attesa in più mai oltre `HEARTBEAT_FAILURES_MAX_EXTRA_HOURS`.
 * Con la fermata a tre errori conta solo il raddoppio dopo il secondo; il tetto vale se la fermata si allontana.
 */
export function heartbeatWaitMs(interval: HeartbeatInterval, failures: number): number {
  const base = heartbeatIntervalMs(interval);
  if (failures <= 1) return base;
  return base + Math.min(base * (2 ** (failures - 1) - 1), HEARTBEAT_FAILURES_MAX_EXTRA_HOURS * 3_600_000);
}

/**
 * Aggiornamento dovuto: nessuna richiesta prima, oppure dall'ultima richiesta (qualunque sia l'esito e l'origine) è
 * passata almeno l'attesa: l'intervallo, allungato dagli errori di fila. Un aggiornamento chiesto a mano conta: il battito
 * non ne chiede un altro subito dopo.
 */
export function heartbeatDue(now: Date, lastRequestedAt: Date | null, interval: HeartbeatInterval, failures = 0): boolean {
  if (lastRequestedAt === null) return true;
  return now.getTime() - lastRequestedAt.getTime() >= heartbeatWaitMs(interval, failures);
}

/**
 * Conversazione nel compito (puntata 87): un messaggio del proprietario che aspetta una risposta, o che risponde a un
 * aggiornamento con domande (puntata 98), scritto DOPO l'ultima richiesta di aggiornamento (a mano o del battito), rende
 * l'aggiornamento dovuto al giro successivo anche se l'intervallo non è passato. Un messaggio già visto da un aggiornamento (scritto prima della sua richiesta) non anticipa
 * nulla: se l'agente non gli ha risposto si aspetta l'intervallo, così non nasce un giro continuo.
 */
export function heartbeatDueForMessage(lastRequestedAt: Date | null, latestMessageAt: Date | null): boolean {
  if (latestMessageAt === null) return false;
  return lastRequestedAt === null || latestMessageAt.getTime() > lastRequestedAt.getTime();
}

/**
 * Il giro guarda il compito adesso: attesa passata, oppure un messaggio da leggere scritto dopo l'ultima richiesta, oppure
 * compito fermo per gli errori: in quest'ultimo caso il giro non chiede nulla (`heartbeatMayRequest`), ma scrive subito il
 * motivo, senza aspettare un altro intervallo.
 */
export function heartbeatDueNow(
  now: Date,
  lastRequestedAt: Date | null,
  interval: HeartbeatInterval,
  latestMessageAt: Date | null = null,
  failures = 0,
): boolean {
  return (
    heartbeatStoppedByFailures(failures) ||
    heartbeatDue(now, lastRequestedAt, interval, failures) ||
    heartbeatDueForMessage(lastRequestedAt, latestMessageAt)
  );
}

/**
 * Il battito può chiedere un aggiornamento adesso: dovuto, non fermo per gli errori e non in attesa delle risposte del
 * proprietario (`heartbeatWaitsForAnswers`). Ricontrollato sotto il lock del compito.
 */
export function heartbeatMayRequest(
  now: Date,
  lastRequestedAt: Date | null,
  interval: HeartbeatInterval,
  latestMessageAt: Date | null,
  failures: number,
  waitsForAnswers: boolean,
): boolean {
  return !waitsForAnswers && !heartbeatStoppedByFailures(failures) && heartbeatDueNow(now, lastRequestedAt, interval, latestMessageAt, failures);
}

/**
 * Un salto già scritto vale ancora? `UPDATES_FAILING` vale finché il conto degli errori non si azzera, `QUESTIONS_PENDING`
 * finché il battito aspetta le risposte: la riga si svuota al giro successivo, ma chi la legge prima non la deve dire.
 */
export function heartbeatSkipStillValid(code: string, facts: { failures: number; waitsForAnswers: boolean }): boolean {
  if (code === 'UPDATES_FAILING') return heartbeatStoppedByFailures(facts.failures);
  if (code === 'QUESTIONS_PENDING') return facts.waitsForAnswers;
  return true;
}

/**
 * Prossimo battito del compito: adesso se è già dovuto, altrimenti ultima richiesta + attesa; null se è fermo per gli errori
 * o se aspetta le risposte del proprietario.
 */
export function nextHeartbeatAt(
  now: Date,
  lastRequestedAt: Date | null,
  interval: HeartbeatInterval,
  latestMessageAt: Date | null = null,
  failures = 0,
  waitsForAnswers = false,
): Date | null {
  if (waitsForAnswers || heartbeatStoppedByFailures(failures)) return null;
  if (heartbeatDueNow(now, lastRequestedAt, interval, latestMessageAt, failures) || lastRequestedAt === null) return now;
  return new Date(lastRequestedAt.getTime() + heartbeatWaitMs(interval, failures));
}

export interface HeartbeatNothingNewInput {
  now: Date;
  /** Ultimo aggiornamento completato del compito: quando è finito e su quale versione e quante note l'ha letto. */
  lastCompleted: { finishedAt: Date; taskVersion: number; noteCount: number } | null;
  taskVersion: number;
  noteCount: number;
}

/**
 * Nulla di nuovo: l'ultimo aggiornamento completato è di meno di 24 ore fa e l'ha scritto sullo stesso compito (stessa
 * versione, che cambia con ogni modifica e ogni cambio di stato) e con le stesse note. Oltre le 24 ore se ne chiede uno
 * comunque, anche senza novità.
 */
export function heartbeatNothingNew(input: HeartbeatNothingNewInput): boolean {
  const last = input.lastCompleted;
  if (last === null) return false;
  if (input.now.getTime() - last.finishedAt.getTime() >= HEARTBEAT_NOTHING_NEW_HOURS * 3_600_000) return false;
  return last.taskVersion === input.taskVersion && last.noteCount === input.noteCount;
}

/**
 * Battiti possibili da adesso alla fine del mese di Roma con quell'intervallo (per un compito): quante volte l'intervallo
 * comincia prima della fine del mese, il battito di adesso compreso. Solo per la stima: i salti e le richieste a mano non si prevedono.
 */
export function heartbeatBeatsInMonth(now: Date, interval: HeartbeatInterval): number {
  const today = romeDate(now);
  const nextMonthFirst = `${addDays(`${today.slice(0, 7)}-01`, 32).slice(0, 7)}-01`;
  const end = romeInstant(nextMonthFirst, 0).getTime();
  const remaining = end - now.getTime();
  if (remaining <= 0) return 0;
  return Math.ceil(remaining / heartbeatIntervalMs(interval));
}

/**
 * Stima della spesa del mese, solo informativa (decimillesimi di euro, come `budget-rules`): costo massimo di una
 * chiamata di ciascun compito × battiti possibili nel mese. Null se un costo massimo non si calcola. Nulla si prenota.
 */
export function heartbeatMonthEstimate(maxCallCostsEur: readonly (bigint | null)[], beatsPerTask: number): bigint | null {
  if (!Number.isInteger(beatsPerTask) || beatsPerTask < 0) return null;
  let total = 0n;
  for (const cost of maxCallCostsEur) {
    if (cost === null) return null;
    total += cost * BigInt(beatsPerTask);
  }
  return total;
}
