import type { z } from 'zod';
import {
  type AgentReportOutput,
  type AgentReportTaskKey,
  isAgentReportTaskKey,
  SYSTEM_REPORT_DATA_GROUPS,
  systemReportFactsSchema,
  systemReportOutputSchema,
  type SystemReportOutput,
  type SystemReportSeverity,
} from './agent-reports.js';
import { BRIEFING_DATA_GROUPS, briefingFactsSchema, briefingReportSchema, type BriefingReportOutput } from './briefing-report.js';

// Registro dei compiti di rapporto: per ognuno lo schema chiuso dei dati inviati, lo schema della risposta e i gruppi
// di dati. Database, worker, API e interfaccia scelgono da qui invece di condizioni sparse sul compito. Le istruzioni
// fisse e la lettura dei dati stanno nel worker e nel database, registrate per lo stesso compito.

export interface AgentReportTaskSpec<Output extends AgentReportOutput = AgentReportOutput> {
  factsSchema: z.ZodType<Record<string, unknown>>;
  outputSchema: z.ZodType<Output>;
  dataGroups: readonly string[];
}

export const AGENT_REPORT_TASKS: {
  readonly 'cto.system_report': AgentReportTaskSpec<SystemReportOutput>;
  readonly 'ceo.briefing': AgentReportTaskSpec<BriefingReportOutput>;
} = {
  'cto.system_report': { factsSchema: systemReportFactsSchema, outputSchema: systemReportOutputSchema, dataGroups: SYSTEM_REPORT_DATA_GROUPS },
  'ceo.briefing': { factsSchema: briefingFactsSchema, outputSchema: briefingReportSchema, dataGroups: BRIEFING_DATA_GROUPS },
};

export function agentReportTask(taskKey: AgentReportTaskKey): AgentReportTaskSpec {
  return AGENT_REPORT_TASKS[taskKey];
}

/** Rapporto salvato, ricontrollato con lo schema del suo compito: compito sconosciuto o fuori forma ⇒ null. */
export function parseAgentReportOutput(taskKey: string, value: unknown): AgentReportOutput | null {
  if (!isAgentReportTaskKey(taskKey)) return null;
  const parsed = AGENT_REPORT_TASKS[taskKey].outputSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function isBriefingOutput(output: AgentReportOutput): output is BriefingReportOutput {
  return 'priorities' in output;
}

/** Osservazioni di un rapporto (punti da guardare nel briefing), per gravità. */
export function reportObservations(output: AgentReportOutput): ReadonlyArray<{ severity: SystemReportSeverity }> {
  return isBriefingOutput(output) ? output.watchItems : output.findings;
}
