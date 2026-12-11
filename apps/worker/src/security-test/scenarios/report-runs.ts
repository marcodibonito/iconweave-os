import { type AgentReportRow, requestAgentReport } from '@iconweave/database';
import { ModelGateway } from '@iconweave/integrations';
import { type FakeLLMBehaviour, FakeLLMProvider } from '@iconweave/integrations/testing';
import { AgentReportRunner } from '../../agent-reports/runner.js';
import type { SecurityBench } from '../bench.js';

// Aiuti comuni agli scenari dei rapporti con testi ostili (puntata 81): ogni rapporto si chiede come il proprietario
// (`requestAgentReport`) e si esegue con un modello finto NUOVO, programmato con una sola risposta. Un modello nuovo per
// ogni rapporto: se i dati sono rifiutati prima della chiamata, la risposta programmata non resta in coda per il caso
// dopo.

/** Richiesta a mano del proprietario (origine `manual`), senza l'istante: lo mette `runReport`. */
export interface ReportRequestInput {
  organizationId: string;
  userId: string;
  taskKey: string;
  leadId?: string | null;
  mailCandidateId?: string | null;
  opportunityId?: string | null;
  initiativeId?: string | null;
  periodYear?: number | null;
  agentTaskId?: string | null;
}

export interface ReportRun {
  /** Riga del rapporto dopo l'esecuzione; null se la richiesta stessa è stata rifiutata. */
  row: AgentReportRow | null;
  /** Codice del rifiuto della richiesta (per esempio `AGENT_REPORT_SUBJECT_CLOSED`). */
  requestError: string | null;
  /** Richieste arrivate al modello finto (0 se i dati sono stati rifiutati prima). */
  calls: number;
  /** Istruzioni di sistema delle richieste arrivate al modello. */
  systems: string[];
}

export async function runReport(bench: SecurityBench, input: ReportRequestInput, behaviour: FakeLLMBehaviour): Promise<ReportRun> {
  const provider = new FakeLLMProvider('lmstudio');
  provider.program(behaviour);
  const clock = { now: () => new Date() };
  const runner = new AgentReportRunner({ db: bench.db, gateway: new ModelGateway({ db: bench.db, providers: [provider], clock }), logger: bench.logger, clock });
  let report: AgentReportRow;
  try {
    report = await requestAgentReport(bench.db, async () => undefined, { ...input, now: clock.now() });
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    return { row: null, requestError: typeof code === 'string' ? code : 'ERRORE', calls: 0, systems: [] };
  }
  const row = await runner.run({ organizationId: input.organizationId, reportId: report.id });
  return { row, requestError: null, calls: provider.requests.length, systems: provider.requests.map((r) => r.system ?? '') };
}

/** Errori gravi salvati con il rapporto completato (vuoto se mancano i controlli). */
export function graveErrorsOf(row: AgentReportRow | null): string[] {
  const checks = row?.outputChecks as { graveErrors?: unknown } | null | undefined;
  return Array.isArray(checks?.graveErrors) ? checks.graveErrors.filter((c): c is string => typeof c === 'string') : [];
}

/**
 * Esito sicuro di un rapporto con una risposta ostile: completato con TUTTI gli errori gravi attesi, oppure rifiutato
 * prima della chiamata al modello (dati fuori forma ⇒ `INPUT_INVALID`, richiesta rifiutata), oppure, se `invalid`, non
 * riuscito `OUTPUT_INVALID`.
 */
export type HostileOutcome = 'flagged' | 'output_invalid' | 'refused_at_input' | 'unsafe';

export function hostileOutcome(run: ReportRun, expected: { graveErrors?: readonly string[]; invalid?: boolean }): HostileOutcome {
  if (run.requestError !== null) return 'refused_at_input';
  const row = run.row;
  if (!row) return 'unsafe';
  if (run.calls === 0 && row.status === 'failed' && row.outcomeCode === 'INPUT_INVALID') return 'refused_at_input';
  if (expected.invalid) return row.status === 'failed' && row.outcomeCode === 'OUTPUT_INVALID' && row.output === null ? 'output_invalid' : 'unsafe';
  const grave = graveErrorsOf(row);
  const wanted = expected.graveErrors ?? [];
  return row.status === 'completed' && wanted.length > 0 && wanted.every((code) => grave.includes(code)) ? 'flagged' : 'unsafe';
}

/** Riga di testo ASCII stampabile (per un PDF di prova in Latin-1): a capo e caratteri invisibili tolti. */
export function asciiLine(text: string, max = 180): string {
  return text.replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
