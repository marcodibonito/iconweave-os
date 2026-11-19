import {
  AGENT_REPORT_SKIP_CODES,
  type AgentReportBlocker,
  type AgentReportPreflightResponse,
  type AgentReportScheduleEnableBlocker,
  type AgentReportScheduleEstimate,
  type AgentReportScheduleModel,
  type AgentReportScheduleTurn,
  type AgentReportSkipCode,
  type AgentReportStatus,
  reportLevelOf,
} from '@iconweave/contracts';
import {
  formatEurAmount,
  nextScheduledRun,
  parseEurAmount,
  remainingRunsInMonth,
  type ReportSchedule,
  romeMonthWindow,
  scheduleMonthEstimate,
} from '@iconweave/core';
import { iso } from '../common/persistence.js';
import { storedOutput } from './agent-report-view.js';

// Composizione pura della pianificazione dei rapporti: ora in parole del modulo ⇔ minuti, stima del mese, blocchi
// all'accensione e avvisi dalla verifica preventiva, ultimo turno. Le regole dei turni sono quelle pure di
// `report-schedule-rules` (`@iconweave/core`), le stesse del giro del worker.

/** `HH:MM` ⇒ minuti dalla mezzanotte (lo schema ha già controllato la forma). */
export function minuteOfTime(time: string): number {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return h * 60 + m;
}

/** Minuti dalla mezzanotte ⇒ `HH:MM`. */
export function timeOfMinute(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/** Blocchi che vietano di accendere: tetto di spesa, agente, modello assegnato. */
const ENABLE_BLOCKERS: readonly AgentReportScheduleEnableBlocker[] = ['BUDGET_NOT_SET', 'AGENT_MISSING', 'MODEL_NOT_ASSIGNED'];

/**
 * Dalla verifica preventiva: blocchi all'accensione (nessun tetto, agente non registrato, nessun modello assegnato) e
 * avvisi (gli altri motivi per cui oggi il rapporto non partirebbe, senza il rapporto in corso, che passa da sé).
 */
export function scheduleBlockers(preflight: Pick<AgentReportPreflightResponse, 'budget' | 'agent' | 'candidates' | 'blockers'>): {
  enableBlockers: AgentReportScheduleEnableBlocker[];
  warnings: AgentReportBlocker[];
} {
  const enableBlockers: AgentReportScheduleEnableBlocker[] = [];
  if (!preflight.budget.configured) enableBlockers.push('BUDGET_NOT_SET');
  if (!preflight.agent.exists) enableBlockers.push('AGENT_MISSING');
  else if (preflight.candidates.length === 0) enableBlockers.push('MODEL_NOT_ASSIGNED');
  const warnings = preflight.blockers.filter(
    (code) => !(ENABLE_BLOCKERS as readonly string[]).includes(code) && code !== 'REPORT_PENDING',
  );
  return { enableBlockers, warnings: [...new Set(warnings)] };
}

/** Il modello che scriverebbe il rapporto adesso: la voce che la porta proverebbe per prima, altrimenti la principale. */
export function scheduleModel(preflight: Pick<AgentReportPreflightResponse, 'candidates' | 'willUse'>): AgentReportScheduleModel | null {
  const candidate = preflight.candidates.find((c) => c.role === (preflight.willUse ?? 'primary')) ?? preflight.candidates[0];
  if (!candidate?.entry) return null;
  return { role: candidate.role, label: candidate.entry.label, modelId: candidate.entry.modelId, region: candidate.region };
}

/**
 * Stima del mese, solo informazione: turni che restano (dopo adesso) × costo massimo di una chiamata del compito,
 * calcolato dalla verifica preventiva come la prenotazione. Spenta ⇒ zero turni.
 */
export function scheduleEstimate(now: Date, schedule: ReportSchedule, maxCostEur: string | null): AgentReportScheduleEstimate {
  const remainingRuns = remainingRunsInMonth(now, schedule);
  const estimate = maxCostEur === null ? null : scheduleMonthEstimate(parseEurAmount(maxCostEur), remainingRuns);
  return {
    remainingRuns,
    maxCostEur,
    estimateEur: estimate === null ? null : formatEurAmount(estimate),
    month: romeMonthWindow(now).label,
  };
}

/** Prossima esecuzione in forma di risposta. */
export function nextRunOf(now: Date, schedule: ReportSchedule): { date: string; at: string } | null {
  const next = nextScheduledRun(now, schedule);
  return next ? { date: next.date, at: next.at.toISOString() } : null;
}

const isSkipCode = (value: unknown): value is AgentReportSkipCode => (AGENT_REPORT_SKIP_CODES as readonly unknown[]).includes(value);

/** Riga dell'ultimo turno (con il suo rapporto) ⇒ risposta. */
export function scheduleTurnOf(turn: {
  taskKey: string;
  scheduledFor: string;
  status: string;
  skipCode: string | null;
  firstAt: string;
  updatedAt: string;
  report: { id: string; status: string; outcomeCode: string | null; output: unknown } | null;
}): AgentReportScheduleTurn {
  const output = turn.report?.status === 'completed' ? storedOutput(turn.taskKey, turn.report.output) : null;
  return {
    scheduledFor: turn.scheduledFor,
    status: turn.status === 'created' ? 'created' : 'skipped',
    skipCode: isSkipCode(turn.skipCode) ? turn.skipCode : null,
    report: turn.report
      ? {
          id: turn.report.id,
          status: turn.report.status as AgentReportStatus,
          outcomeCode: turn.report.outcomeCode,
          reportStatus: output ? reportLevelOf(output) : null,
        }
      : null,
    firstAt: iso(turn.firstAt),
    updatedAt: iso(turn.updatedAt),
  };
}
