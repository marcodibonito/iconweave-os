import {
  type AgentReportBlocker,
  type AgentReportListItem,
  type AgentReportModelEntry,
  type AgentReportOutput,
  type AgentReportPreflightCandidate,
  type AgentReportResponse,
  type AgentReportRouteState,
  type AgentReportStatus,
  type AgentReportVerdictResponse,
  type TaskProposalResponse,
  type AgentTaskActionProposalResponse,
  type ModelDataRegion,
  type ModelEndpointValue,
  type ModelEntryConnection,
  type ModelPriceCurrencyValue,
  type ModelRole,
  type ModelRouteValue,
  parseAgentReportChecks,
  parseAgentReportOutput,
  reportLevelOf,
  reportObservations,
} from '@iconweave/contracts';
import { type ModelCallDecision, routeEndpoint } from '@iconweave/core';
import type { AgentReportRow, ModelCatalogEntryRow } from '@iconweave/database';
import { iso, isoOrNull } from '../common/persistence.js';

// Composizione pura dei rapporti degli agenti: righe del database ⇒ risposte, e le ragioni per cui un rapporto non
// partirebbe adesso. La decisione sul modello è quella di `decideModelCall` (`@iconweave/core`), qui solo letta.

/** Strada di una voce vista dal worker, dallo stato del collegamento calcolato con `entryConnectionState`. */
export function routeStateOf(connection: ModelEntryConnection): AgentReportRouteState {
  if (connection.reauthorizationRequired) return 'reauthorize';
  if (connection.route === 'no' || connection.endpoint === 'no') return 'not_configured';
  if (connection.route === 'unknown' || connection.endpoint === 'unknown') return 'unknown';
  return 'ready';
}

/** Una voce ammessa che il worker potrebbe usare (configurata, o non ancora dichiarata: lo dirà la chiamata). */
const usable = (state: AgentReportRouteState): boolean => state === 'ready' || state === 'unknown';

export interface PreflightFacts {
  emergencyStopActive: boolean;
  agentExists: boolean;
  /** Decisione senza arresto: dice che cosa resterebbe da sistemare anche dopo la ripresa. */
  probe: ModelCallDecision;
  candidates: readonly (Pick<AgentReportPreflightCandidate, 'role' | 'status' | 'routeState'> &
    Partial<Pick<AgentReportPreflightCandidate, 'budget'>>)[];
  pending: boolean;
}

/**
 * Perché un rapporto non partirebbe adesso, in ordine: arresto, agente, modello (dal rifiuto della decisione pura),
 * strada delle voci ammesse, rapporto già in corso, tetto di spesa. Vuoto ⇒ partirebbe. Il tetto blocca solo quando
 * nessuna voce ammessa e utilizzabile vi entra: il codice è quello della prima (la porta proverebbe poi la riserva).
 */
export function preflightBlockers(facts: PreflightFacts): AgentReportBlocker[] {
  const blockers: AgentReportBlocker[] = [];
  if (facts.emergencyStopActive) blockers.push('EMERGENCY_STOP');
  if (!facts.agentExists) blockers.push('AGENT_MISSING');
  else if (!facts.probe.allowed) blockers.push(facts.probe.code);
  else {
    const admitted = facts.candidates.filter((c) => c.status !== 'denied');
    if (!admitted.some((c) => usable(c.routeState))) {
      if (admitted.some((c) => c.routeState === 'reauthorize')) blockers.push('ROUTE_REAUTHORIZATION_REQUIRED');
      if (admitted.some((c) => c.routeState === 'not_configured')) blockers.push('ROUTE_NOT_CONFIGURED');
    }
  }
  if (facts.pending) blockers.push('REPORT_PENDING');
  if (facts.agentExists && facts.probe.allowed) {
    const usableAdmitted = facts.candidates.filter((c) => c.status !== 'denied' && usable(c.routeState));
    const budgets = usableAdmitted.map((c) => c.budget).filter((b) => b !== undefined && b !== null);
    if (budgets.length > 0 && budgets.length === usableAdmitted.length && budgets.every((b) => !b.allowed)) {
      const code = budgets[0]?.denyCode;
      if (code) blockers.push(code);
    }
  }
  return blockers;
}

/** La voce che verrebbe provata per prima: la prima ammessa con la strada utilizzabile. */
export function willUseOf(candidates: readonly Pick<AgentReportPreflightCandidate, 'role' | 'status' | 'routeState'>[]): ModelRole | null {
  return candidates.find((c) => c.status !== 'denied' && usable(c.routeState))?.role ?? null;
}

export function modelEntryOf(row: ModelCatalogEntryRow): AgentReportModelEntry {
  return {
    id: row.id,
    key: row.key,
    label: row.label,
    route: row.route as ModelRouteValue,
    modelId: row.modelId,
    endpoint: routeEndpoint(row.route, row.routeConfig) as ModelEndpointValue | null,
  };
}

/**
 * Rapporto salvato, ricontrollato con lo schema del suo compito (lo era già all'arrivo): fuori forma o compito
 * sconosciuto ⇒ null, mai un testo a metà.
 */
export function storedOutput(taskKey: string, value: unknown): AgentReportOutput | null {
  return parseAgentReportOutput(taskKey, value);
}

/** Osservazioni per gravità: quelle del rapporto tecnico, o i punti da guardare del briefing. */
function findingCounts(output: AgentReportOutput | null): AgentReportListItem['findings'] {
  if (!output) return null;
  const counts = { critical: 0, warning: 0, info: 0 };
  for (const finding of reportObservations(output)) counts[finding.severity] += 1;
  return counts;
}

const asObject = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

export function toListItem(
  row: AgentReportRow,
  agentKey: string,
  entry: ModelCatalogEntryRow | null,
  verdict: AgentReportVerdictResponse | null = null,
  resumedByReportId: string | null = null,
  actionProposal: AgentTaskActionProposalResponse | null = null,
): AgentReportListItem {
  const output = row.status === 'completed' ? storedOutput(row.taskKey, row.output) : null;
  return {
    id: row.id,
    taskKey: row.taskKey,
    agentKey,
    status: row.status as AgentReportStatus,
    outcomeCode: row.outcomeCode,
    reportStatus: output ? reportLevelOf(output) : null,
    findings: findingCounts(output),
    model: entry ? modelEntryOf(entry) : null,
    region: row.region as ModelDataRegion | null,
    forced: row.forced,
    estimatedCost: row.estimatedCost,
    currency: row.currency as ModelPriceCurrencyValue | null,
    modelCallIds: [...row.modelCallIds],
    origin: row.origin === 'scheduled' ? 'scheduled' : row.origin === 'heartbeat' ? 'heartbeat' : 'manual',
    leadId: row.leadId,
    mailCandidateId: row.mailCandidateId,
    opportunityId: row.opportunityId,
    initiativeId: row.initiativeId,
    agentTaskId: row.agentTaskId,
    commercialChainId: row.commercialChainId,
    actionProposal,
    periodYear: row.periodYear,
    scheduledFor: row.scheduledFor,
    requestedBy: row.requestedBy,
    requestedAt: iso(row.requestedAt),
    startedAt: isoOrNull(row.startedAt),
    finishedAt: isoOrNull(row.finishedAt),
    leaseUntil: isoOrNull(row.leaseUntil),
    // Il giudizio vale solo su un rapporto completato (lo impone il database).
    verdict: row.status === 'completed' ? verdict : null,
    // Ripresa dopo un'interruzione (puntata 65): il rapporto che questo riprende e quello che ha ripreso questo.
    resumesReportId: row.resumesReportId,
    resumedByReportId,
  };
}

export function toReportResponse(
  row: AgentReportRow,
  agentKey: string,
  entry: ModelCatalogEntryRow | null,
  verdictHistory: readonly AgentReportVerdictResponse[] = [],
  taskProposals: readonly TaskProposalResponse[] = [],
  resumedByReportId: string | null = null,
  actionProposal: AgentTaskActionProposalResponse | null = null,
): AgentReportResponse {
  const history = row.status === 'completed' ? [...verdictHistory] : [];
  return {
    ...toListItem(row, agentKey, entry, history[0] ?? null, resumedByReportId, actionProposal),
    // I dati inviati si restituiscono esattamente come sono stati salvati (e come sono partiti verso il modello).
    input: asObject(row.input),
    inputHash: row.inputHash,
    output: row.status === 'completed' ? storedOutput(row.taskKey, row.output) : null,
    // Esito dei controlli deterministici (qualificazione di un lead, smistamento), ricontrollato con lo schema del compito.
    checks: row.status === 'completed' ? parseAgentReportChecks(row.taskKey, row.outputChecks) : null,
    verdictHistory: history,
    taskProposals: row.status === 'completed' ? [...taskProposals] : [],
  };
}
