import { z } from 'zod';
import { type AgentReportBlocker, type AgentReportStatus, type SchedulableReportTaskKey, SCHEDULABLE_REPORT_TASK_KEYS, type SystemReportLevel } from './agent-reports.js';
import type { ModelDataRegion, ModelRole } from './models.js';

// Pianificazione dei rapporti degli agenti (migrazione 0025): il proprietario accende per un compito di rapporto
// (briefing del mattino e rapporto della sera del CEO, rapporto tecnico del CTO) un'ora locale di Roma e i giorni della settimana; il worker,
// con un giro ogni minuto, crea il rapporto dovuto con la stessa funzione e la stessa transazione dei rapporti chiesti a
// mano. Regole pure dei turni in `report-schedule-rules.ts` di `@iconweave/core` (finestra di due ore, nessun
// recupero). Le versioni della pianificazione sono in sola aggiunta; senza un tetto di spesa non si accende.

/** Coda del giro della pianificazione (ogni minuto). `stately`: al più un giro in coda e uno in corso. */
export const AGENT_REPORT_SCHEDULE_QUEUE = 'agent-report-schedule-tick';
export const AGENT_REPORT_SCHEDULE_TICK = '* * * * *';
export const AGENT_REPORT_SCHEDULE_QUEUE_OPTIONS = { policy: 'stately', retryLimit: 0, expireInSeconds: 300 } as const;

/**
 * Perché un turno dovuto non ha creato il rapporto (registro dei turni, una riga per compito e giorno): tetto di spesa
 * assente, arresto di emergenza attivo, un rapporto dello stesso compito ancora in coda o in corso, agente non registrato,
 * nessuna iniziativa da esaminare (solo la rassegna della ricerca), tetto mensile dell'agente del compito raggiunto
 * (puntata 86: il costo massimo del rapporto non ci sta più, o il tetto è zero). Dalla puntata 95 la spesa si guarda prima di
 * creare il rapporto, sulle voci che la porta dei modelli proverebbe (principale, poi riserva): costo massimo non
 * calcolabile, oltre il tetto per chiamata, tetto del mese o del giorno che non lo regge, tetto dell'agente troppo basso
 * anche per un solo rapporto. Copia di `REPORT_SKIP_CODES` di core, controllata da una prova.
 * Dentro la finestra il turno si riprova a ogni giro; la riga si riscrive solo se il motivo cambia.
 */
export const AGENT_REPORT_SKIP_CODES = [
  'BUDGET_NOT_SET',
  'EMERGENCY_STOP',
  'REPORT_PENDING',
  'AGENT_MISSING',
  'NOTHING_TO_REVIEW',
  'AGENT_BUDGET_REACHED',
  'COST_NOT_COMPUTABLE',
  'CALL_BUDGET_EXCEEDED',
  'BUDGET_EXHAUSTED',
  'AGENT_BUDGET_TOO_LOW',
] as const;
export type AgentReportSkipCode = (typeof AGENT_REPORT_SKIP_CODES)[number];

/**
 * Blocchi che impediscono di ACCENDERE la pianificazione (`PUT`, 422 `AGENT_REPORT_SCHEDULE_BLOCKED` con
 * `field: 'enabled'`): nessun tetto di spesa, agente non registrato, nessun modello assegnato all'agente. Gli altri
 * motivi per cui oggi un rapporto non partirebbe (regione, strada non configurata, tetto del giorno…) sono avvisi: possono
 * cambiare prima del turno, e il turno li ritrova comunque nella porta dei modelli.
 */
export const AGENT_REPORT_SCHEDULE_ENABLE_BLOCKERS = ['BUDGET_NOT_SET', 'AGENT_MISSING', 'MODEL_NOT_ASSIGNED'] as const;
export type AgentReportScheduleEnableBlocker = (typeof AGENT_REPORT_SCHEDULE_ENABLE_BLOCKERS)[number];

/** Errori della modifica della pianificazione. */
export const AGENT_REPORT_SCHEDULE_ERRORS = ['AGENT_REPORT_SCHEDULE_VERSION_CONFLICT', 'AGENT_REPORT_SCHEDULE_BLOCKED'] as const;

export const REPORT_SCHEDULE_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Valori proposti alla prima accensione (mai applicati da soli): briefing del mattino alle 07:30 dal lunedì al venerdì
 * (baseline: «briefing 07:30»), rapporto della sera del CEO alle 19:00 dal lunedì al venerdì (baseline: «report 19:00»),
 * rapporto tecnico del CTO spento (con un'ora e un giorno proposti se lo si accende), rassegna settimanale della ricerca
 * alle 09:00 del lunedì.
 */
export const PROPOSED_REPORT_SCHEDULES: Readonly<Record<SchedulableReportTaskKey, { enabled: boolean; time: string; weekdays: readonly number[] }>> = {
  'ceo.briefing': { enabled: true, time: '07:30', weekdays: [1, 2, 3, 4, 5] },
  'cto.system_report': { enabled: false, time: '08:00', weekdays: [1] },
  'ceo.evening_report': { enabled: true, time: '19:00', weekdays: [1, 2, 3, 4, 5] },
  'rnd.weekly_review': { enabled: true, time: '09:00', weekdays: [1] },
  'ceo.task_planning': { enabled: true, time: '08:00', weekdays: [1, 2, 3, 4, 5] },
};

const scheduleTime = z.string('Ora non valida').trim().regex(REPORT_SCHEDULE_TIME_PATTERN, 'Ora non valida: HH:MM, per esempio 07:30');

/** Giorni ISO 1–7 (1 = lunedì): doppioni tolti, in ordine crescente. */
const scheduleWeekdays = z
  .array(z.number('Giorno non valido').int('Giorno non valido').min(1, 'Giorno non valido: da 1 (lunedì) a 7 (domenica)').max(7, 'Giorno non valido: da 1 (lunedì) a 7 (domenica)'), 'Giorni non validi')
  .max(7, 'Al massimo sette giorni')
  .transform((days) => [...new Set(days)].sort((a, b) => a - b));

/** Sostituzione completa della pianificazione di un compito, con il compare-and-set sulla versione. */
export const agentReportScheduleUpdateSchema = z
  .strictObject({
    /** Versione letta (`GET /agent-reports/schedules`); 0 se non è mai stata salvata. */
    expectedVersion: z.number('Versione non valida').int('Versione non valida').min(0, 'Versione non valida'),
    enabled: z.boolean('Scegli se accenderla o spegnerla'),
    /** Ora locale di Roma, `HH:MM`. */
    time: scheduleTime,
    weekdays: scheduleWeekdays,
    /** Motivo facoltativo, finisce nell'audit e nella versione. */
    reason: z
      .string()
      .trim()
      .max(500, 'Al massimo 500 caratteri')
      .nullable()
      .optional()
      .transform((value) => (value ? value : null)),
  })
  .superRefine((value, ctx) => {
    if (value.enabled && value.weekdays.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['weekdays'], message: 'Scegli almeno un giorno per accenderla' });
    }
  });
export type AgentReportScheduleUpdate = z.output<typeof agentReportScheduleUpdateSchema>;

/** Anteprima di una pianificazione non ancora salvata: ora e giorni come nel modulo (`weekdays=1,2,3`). */
export const agentReportSchedulePreviewQuerySchema = z.strictObject({
  time: scheduleTime,
  weekdays: z
    .string('Giorni non validi')
    .trim()
    .regex(/^([1-7](,[1-7]){0,6})?$/, 'Giorni non validi: numeri da 1 a 7 separati da virgole')
    .transform((value) => (value === '' ? [] : value.split(',').map(Number)))
    .pipe(scheduleWeekdays),
});
export type AgentReportSchedulePreviewQuery = z.output<typeof agentReportSchedulePreviewQuerySchema>;

/** Compito che si può pianificare: solo quelli senza soggetto (non la qualificazione di un lead). */
export function isAgentReportScheduleTask(value: unknown): value is SchedulableReportTaskKey {
  return typeof value === 'string' && (SCHEDULABLE_REPORT_TASK_KEYS as readonly string[]).includes(value);
}

/** Modello che scriverebbe il rapporto adesso (dalla stessa verifica preventiva dei rapporti chiesti a mano). */
export interface AgentReportScheduleModel {
  role: ModelRole;
  label: string;
  modelId: string;
  region: ModelDataRegion | null;
}

/**
 * Spesa del mese, solo come informazione: costo massimo di una chiamata del compito (prenotazione, euro con quattro
 * decimali) × turni che restano nel mese di Roma (quelli che iniziano dopo adesso). Null se il costo non si calcola
 * (senza tetto, senza modello). Non prenota nulla.
 */
export interface AgentReportScheduleEstimate {
  remainingRuns: number;
  maxCostEur: string | null;
  estimateEur: string | null;
  /** Mese di Roma (`AAAA-MM`). */
  month: string;
}

/** Ultimo turno registrato: rapporto creato (con il suo esito) o saltato (con il motivo). */
export interface AgentReportScheduleTurn {
  scheduledFor: string;
  status: 'created' | 'skipped';
  skipCode: AgentReportSkipCode | null;
  report: {
    id: string;
    status: AgentReportStatus;
    outcomeCode: string | null;
    /** Stato scritto nel rapporto completato. */
    reportStatus: SystemReportLevel | null;
  } | null;
  /** Primo e ultimo momento in cui il turno è stato scritto. */
  firstAt: string;
  updatedAt: string;
}

export interface AgentReportScheduleResponse {
  taskKey: SchedulableReportTaskKey;
  taskLabel: string;
  agentKey: string;
  /** 0 = mai salvata: spenta. */
  version: number;
  enabled: boolean;
  /** Ora locale di Roma (`HH:MM`); null se mai salvata. */
  time: string | null;
  /** Giorni ISO (1 = lunedì). */
  weekdays: number[];
  reason: string | null;
  createdBy: string | null;
  createdAt: string | null;
  /** Valori proposti alla prima accensione (non applicati). */
  proposed: { enabled: boolean; time: string; weekdays: number[] };
  /** Finestra di un turno dall'ora scelta, in minuti: oltre il turno è perso, nessun recupero. */
  windowMinutes: number;
  timeZone: 'Europe/Rome';
  /** Prossima esecuzione (inizio del prossimo turno dopo adesso), solo se accesa. */
  nextRun: { date: string; at: string } | null;
  /** Il turno di oggi è in finestra adesso (giorno di Roma), se acceso. */
  dueNow: string | null;
  lastTurn: AgentReportScheduleTurn | null;
  estimate: AgentReportScheduleEstimate;
  model: AgentReportScheduleModel | null;
  /** Vero se si può accendere adesso (nessun blocco in `enableBlockers`). */
  canEnable: boolean;
  enableBlockers: AgentReportScheduleEnableBlocker[];
  /** Altri motivi per cui oggi il rapporto non partirebbe (dalla verifica preventiva), da guardare. */
  warnings: AgentReportBlocker[];
}

export interface AgentReportSchedulesResponse {
  items: AgentReportScheduleResponse[];
  /** Istante di riferimento dei calcoli (orologio dell'API). */
  now: string;
  budgetConfigured: boolean;
}

/** Anteprima di ora e giorni non ancora salvati: le stesse regole del giro, nessuna scrittura. */
export interface AgentReportSchedulePreviewResponse {
  taskKey: SchedulableReportTaskKey;
  time: string;
  weekdays: number[];
  nextRun: { date: string; at: string } | null;
  estimate: AgentReportScheduleEstimate;
  model: AgentReportScheduleModel | null;
  enableBlockers: AgentReportScheduleEnableBlocker[];
  warnings: AgentReportBlocker[];
}
