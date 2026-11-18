import {
  AGENT_REPORT_TASKS,
  type AgentReportOutput,
  type AgentReportTaskKey,
  type BriefingFacts,
  type SystemReportFacts,
} from '@iconweave/contracts';
import { type Database, readBriefingFacts, readSystemReportFacts } from '@iconweave/database';
import type { ModelRequest } from '@iconweave/integrations';
import { buildBriefingRequest } from './briefing.js';
import { buildSystemReportRequest } from './system-report.js';

// Registro dei compiti di rapporto nel worker: per ogni compito la lettura dei dati (una transazione di sola lettura
// del database), lo schema chiuso che li ricontrolla, e la richiesta al modello (istruzioni fisse, dati, schema della
// risposta). Il runner sceglie da qui, senza condizioni sparse sul compito.

export interface WorkerReportTask {
  /** Legge i dati dell'azienda (forma chiusa). */
  readFacts(db: Database, input: { organizationId: string; now: Date }): Promise<Record<string, unknown>>;
  /** Ricontrolla i dati con lo schema chiuso del compito: fuori forma ⇒ eccezione (`ZodError`). */
  checkFacts(facts: unknown): Record<string, unknown>;
  /** Richiesta al modello: istruzioni fisse, i dati, lo schema della risposta e i tetti. */
  buildRequest(facts: Record<string, unknown>): ModelRequest<AgentReportOutput>;
}

export const WORKER_REPORT_TASKS: Readonly<Record<AgentReportTaskKey, WorkerReportTask>> = {
  'cto.system_report': {
    readFacts: (db, input) => readSystemReportFacts(db, input),
    checkFacts: (facts) => AGENT_REPORT_TASKS['cto.system_report'].factsSchema.parse(facts),
    buildRequest: (facts) => buildSystemReportRequest(facts as SystemReportFacts),
  },
  'ceo.briefing': {
    readFacts: (db, input) => readBriefingFacts(db, input),
    checkFacts: (facts) => AGENT_REPORT_TASKS['ceo.briefing'].factsSchema.parse(facts),
    buildRequest: (facts) => buildBriefingRequest(facts as BriefingFacts),
  },
};
