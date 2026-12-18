import { addDays, romeDate } from './deadline-rules.js';
import { romeInstant } from './notification-rules.js';

// Regole pure della pianificazione dei rapporti degli agenti (briefing del mattino del CEO, rapporto tecnico del CTO).
// Dato l'istante corrente, l'ora locale scelta (minuti dalla mezzanotte di Roma) e i giorni della settimana, dicono se
// adesso un turno è dovuto e per quale giorno, quando cade la prossima esecuzione, quanti turni restano nel mese e la
// stima della spesa che ne viene. Nessun framework, database, rete o LLM (regola 1); orologio sempre passato da fuori.
//
// Regola del turno: un turno è dovuto solo dall'ora scelta fino a `REPORT_SCHEDULE_WINDOW_MINUTES` dopo, e mai oltre la
// mezzanotte dello stesso giorno di Roma. Fuori dalla finestra il turno è perso: NESSUN recupero dei giorni persi (worker
// fermo, arresto di emergenza) né dei turni oltre la finestra. Un briefing delle 07:30 non arriva alle 15:00.
// Fuso Europe/Rome con il cambio d'ora: un'ora che non esiste (la notte del salto in avanti, per esempio le 02:30) vale
// un'ora dopo (le 03:30); un'ora che esiste due volte (la notte del ritorno) è la prima delle due (`romeInstant`).

/** Giorni della settimana ISO: 1 = lunedì … 7 = domenica. */
export const REPORT_SCHEDULE_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export type ReportScheduleWeekday = (typeof REPORT_SCHEDULE_WEEKDAYS)[number];

/**
 * Finestra di un turno, in minuti dall'ora scelta: due ore. Abbastanza per un riavvio del worker o un arresto di
 * emergenza tolto subito; abbastanza corta perché un rapporto del mattino non arrivi a metà giornata.
 */
export const REPORT_SCHEDULE_WINDOW_MINUTES = 120;

const MINUTES_PER_DAY = 24 * 60;

/** Pianificazione di un compito: accesa o spenta, ora locale (minuti dalla mezzanotte di Roma), giorni ISO. */
export interface ReportSchedule {
  enabled: boolean;
  minute: number;
  weekdays: readonly number[];
}

export type ReportScheduleIssue =
  | { ok: false; field: 'minute'; issue: 'MINUTE_INVALID' }
  | { ok: false; field: 'weekdays'; issue: 'WEEKDAYS_INVALID' | 'WEEKDAYS_EMPTY' };

/** Giorni validi: interi 1–7 in ordine strettamente crescente (quindi senza doppioni), al più sette. */
export function weekdaysValid(weekdays: readonly number[]): boolean {
  if (weekdays.length > 7) return false;
  return weekdays.every((day, index) => Number.isInteger(day) && day >= 1 && day <= 7 && (index === 0 || day > (weekdays[index - 1] as number)));
}

/** Giorni in forma normale: senza doppioni, in ordine crescente (i valori fuori da 1–7 restano e falliscono il controllo). */
export function normalizeWeekdays(weekdays: readonly number[]): number[] {
  return [...new Set(weekdays)].sort((a, b) => a - b);
}

/** Controllo della pianificazione (gli stessi vincoli sono nel database). Accesa ⇒ almeno un giorno. */
export function checkReportSchedule(schedule: ReportSchedule): { ok: true } | ReportScheduleIssue {
  if (!Number.isInteger(schedule.minute) || schedule.minute < 0 || schedule.minute >= MINUTES_PER_DAY) {
    return { ok: false, field: 'minute', issue: 'MINUTE_INVALID' };
  }
  if (!weekdaysValid(schedule.weekdays)) return { ok: false, field: 'weekdays', issue: 'WEEKDAYS_INVALID' };
  if (schedule.enabled && schedule.weekdays.length === 0) return { ok: false, field: 'weekdays', issue: 'WEEKDAYS_EMPTY' };
  return { ok: true };
}

/** Giorno ISO della settimana di una data di calendario `AAAA-MM-GG` (1 = lunedì). */
export function isoWeekday(date: string): ReportScheduleWeekday {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return (day === 0 ? 7 : day) as ReportScheduleWeekday;
}

/** Inizio del turno del giorno `date` (istante UTC dell'ora scelta a Roma). */
export function turnStart(date: string, minute: number): Date {
  return romeInstant(date, minute);
}

/** Fine (esclusa) della finestra del turno: ora scelta + finestra, ma mai oltre la mezzanotte di Roma. */
export function turnEnd(date: string, minute: number): Date {
  const start = turnStart(date, minute).getTime();
  const midnight = romeInstant(addDays(date, 1), 0).getTime();
  return new Date(Math.min(start + REPORT_SCHEDULE_WINDOW_MINUTES * 60_000, midnight));
}

/**
 * Giorno di Roma del turno dovuto adesso, oppure null: pianificazione accesa, oggi è uno dei giorni scelti, l'istante sta
 * nella finestra [ora scelta, ora scelta + finestra) dello stesso giorno. Un turno già fatto non si rifà: lo decidono il
 * registro dei turni e l'indice unico dei rapporti pianificati, non questa regola.
 */
export function dueScheduleDate(now: Date, schedule: ReportSchedule): string | null {
  if (!schedule.enabled || checkReportSchedule(schedule).ok === false) return null;
  const today = romeDate(now);
  if (!schedule.weekdays.includes(isoWeekday(today))) return null;
  const at = now.getTime();
  return at >= turnStart(today, schedule.minute).getTime() && at < turnEnd(today, schedule.minute).getTime() ? today : null;
}

/** Turni (inizio e giorno) dal giorno `from` per `days` giorni, nei giorni scelti, in ordine. */
function turnsFrom(from: string, days: number, schedule: ReportSchedule): { date: string; start: Date }[] {
  const turns: { date: string; start: Date }[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const date = addDays(from, offset);
    if (schedule.weekdays.includes(isoWeekday(date))) turns.push({ date, start: turnStart(date, schedule.minute) });
  }
  return turns;
}

/**
 * Prossima esecuzione: il primo inizio di turno strettamente dopo `now` (il turno in corso, già iniziato, non conta).
 * Null se la pianificazione è spenta o senza giorni.
 */
export function nextScheduledRun(now: Date, schedule: ReportSchedule): { date: string; at: Date } | null {
  if (!schedule.enabled || checkReportSchedule(schedule).ok === false) return null;
  const today = romeDate(now);
  // Otto giorni bastano sempre (una settimana più oggi): il primo turno dopo adesso è entro sette giorni.
  const next = turnsFrom(today, 9, schedule).find((turn) => turn.start.getTime() > now.getTime());
  return next ? { date: next.date, at: next.start } : null;
}

/**
 * Turni che restano nel mese di Roma di `now`: quelli che iniziano strettamente dopo adesso e cadono in un giorno del
 * mese in corso. Il turno di oggi già iniziato non si conta (è fatto, saltato o in corso).
 */
export function remainingRunsInMonth(now: Date, schedule: ReportSchedule): number {
  if (!schedule.enabled || checkReportSchedule(schedule).ok === false) return 0;
  const today = romeDate(now);
  const month = today.slice(0, 7);
  return turnsFrom(today, 32, schedule).filter((turn) => turn.date.slice(0, 7) === month && turn.start.getTime() > now.getTime()).length;
}

/**
 * Stima della spesa del mese, solo come informazione (in decimillesimi di euro, come `budget-rules`): costo massimo di
 * una chiamata del compito (prenotazione per eccesso al centesimo) × turni rimanenti. Null se il costo massimo non si
 * calcola (senza tetto, cambio o prezzi). Non prenota nulla: ogni turno prenota da sé il suo costo alla chiamata.
 */
export function scheduleMonthEstimate(maxCallCostEur: bigint | null, remainingRuns: number): bigint | null {
  if (maxCallCostEur === null || !Number.isInteger(remainingRuns) || remainingRuns < 0) return null;
  return maxCallCostEur * BigInt(remainingRuns);
}

// ---------------------------------------------------------------------------------------------------------------
// Motivi dei turni saltati e serie di salti (puntata 95)
// ---------------------------------------------------------------------------------------------------------------

/** Motivi di un turno saltato (gli stessi di `AGENT_REPORT_SKIP_CODES` dei contratti e del CHECK del database). */
export const REPORT_SKIP_CODES = [
  'BUDGET_NOT_SET',
  'EMERGENCY_STOP',
  'REPORT_PENDING',
  'AGENT_MISSING',
  'NOTHING_TO_REVIEW',
  // tetto mensile dell'agente consumato, o a zero per scelta (puntata 86)
  'AGENT_BUDGET_REACHED',
  // il costo massimo del rapporto non si calcola, o supera il tetto per chiamata (puntata 95)
  'COST_NOT_COMPUTABLE',
  'CALL_BUDGET_EXCEEDED',
  // tetto del mese o del giorno: si scioglie da solo al mese o al giorno dopo
  'BUDGET_EXHAUSTED',
  // il tetto mensile dell'agente, maggiore di zero, è più basso di un solo rapporto
  'AGENT_BUDGET_TOO_LOW',
] as const;
export type ReportSkipCode = (typeof REPORT_SKIP_CODES)[number];

/**
 * Chi può far ripartire i turni, per ogni motivo. `owner`: solo il proprietario, e nessun altro avviso glielo dice ⇒ i
 * salti avvisano. `other`: il motivo si scioglie da solo (`REPORT_PENDING`, `NOTHING_TO_REVIEW`, `BUDGET_EXHAUSTED`,
 * `AGENT_BUDGET_REACHED` al cambio del mese), ha già il suo avviso (arresto di emergenza, soglie della spesa) o è una scelta
 * del proprietario (tetto dell'agente a zero). Elenco chiuso: un codice nuovo non compila finché non si classifica.
 */
export const REPORT_SKIP_RESOLVER: Readonly<Record<ReportSkipCode, 'owner' | 'other'>> = Object.freeze({
  BUDGET_NOT_SET: 'owner',
  EMERGENCY_STOP: 'other',
  REPORT_PENDING: 'other',
  AGENT_MISSING: 'owner',
  NOTHING_TO_REVIEW: 'other',
  AGENT_BUDGET_REACHED: 'other',
  COST_NOT_COMPUTABLE: 'owner',
  CALL_BUDGET_EXCEEDED: 'owner',
  BUDGET_EXHAUSTED: 'other',
  AGENT_BUDGET_TOO_LOW: 'owner',
});

/** Motivi che solo il proprietario può togliere e che nessun altro avviso segnala. */
export const REPORT_OWNER_SKIP_CODES: readonly ReportSkipCode[] = REPORT_SKIP_CODES.filter((code) => REPORT_SKIP_RESOLVER[code] === 'owner');

const isOwnerSkip = (code: string | null): code is ReportSkipCode => (REPORT_OWNER_SKIP_CODES as readonly string[]).includes(code ?? '');

/** Un turno come serve alla regola della serie: solo identificativi e codici. */
export interface ReportTurnFact {
  turnId: string;
  scheduleId: string;
  status: 'created' | 'skipped';
  skipCode: string | null;
}

/** Serie di turni saltati per lo stesso motivo del proprietario. */
export interface ReportSkipSeries {
  /** Il primo turno della serie: con il motivo, identifica l'avviso. */
  turnId: string;
  code: ReportSkipCode;
  /** Falso se sopra la serie c'è un salto che si scioglie da solo: la serie resta, ma non fa nascere un avviso. */
  current: boolean;
}

/**
 * Serie aperta di un compito, dai suoi turni DAL PIÙ RECENTE e dalla versione in uso della pianificazione. Il motivo è
 * quello del proprietario più recente; la serie risale ai turni precedenti della stessa versione con lo stesso motivo. I
 * salti che si sciolgono da soli in mezzo (o in cima) non la interrompono e non ne fanno parte; un turno creato, un altro
 * motivo del proprietario o una versione diversa sì. Vale anche su turni compressi (solo il primo di ogni tratto di salti
 * uguali), come li legge il database: una serie lunga un anno è una riga sola.
 */
export function reportSkipSeries(turns: readonly ReportTurnFact[], scheduleId: string): ReportSkipSeries | null {
  let series: ReportSkipSeries | null = null;
  for (const [index, turn] of turns.entries()) {
    if (turn.scheduleId !== scheduleId || turn.status === 'created') break;
    if (!isOwnerSkip(turn.skipCode)) continue;
    if (series !== null && series.code !== turn.skipCode) break;
    const current: boolean = series === null ? index === 0 : series.current;
    series = { turnId: turn.turnId, code: turn.skipCode, current };
  }
  return series;
}
