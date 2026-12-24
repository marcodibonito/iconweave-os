import {
  BENCHMARK_CASE_KEYS,
  BENCHMARK_CASES,
  BENCHMARK_PREAMBLE,
  BENCHMARK_SUITE_VERSION,
  BENCHMARK_UNAVAILABLE_CASES,
  type BenchmarkCaseKey,
  benchmarkInputText,
  benchmarkRuns,
  benchmarkSuiteDescriptor,
  buildBenchmarkRequest,
  checkBenchmarkAnswer,
  COMPARISON_SUMMARY_NOTES,
  type ComparisonSummaryItem,
  entryConnectionState,
  isBenchmarkCaseKey,
  type ModelComparisonCaseResponse,
  type ModelComparisonCasesResponse,
  type ModelComparisonEntryBlocker,
  type ModelComparisonEntryBrief,
  type ModelComparisonItemResponse,
  type ModelComparisonItemStatus,
  type ModelComparisonLabelResponse,
  type ModelComparisonListItem,
  type ModelComparisonResponse,
  type ModelComparisonStatus,
  type ModelComparisonStatusCounts,
  type ModelComparisonSummaryResponse,
  type ModelDataRegion,
  type ModelEndpointValue,
  type ModelEntryConnection,
  type ModelPriceCurrencyValue,
  type ModelRouteValue,
  modelCallOutcome,
  type ModelCallStatus,
  summarizeComparison,
} from '@iconweave/contracts';
import {
  BENCHMARK_DATA_CLASS,
  COMPARISON_MAX_ENTRIES,
  COMPARISON_MIN_ENTRIES,
  decideComparisonCall,
  type JsonObject,
  maxCallCostEur,
  modelRegion,
  payloadHash,
  PROPOSED_COMPARISON_CAP_EUR,
  routeEndpoint,
} from '@iconweave/core';
import {
  capabilitiesFromRow,
  type ComparisonStatusCounts,
  type ModelCatalogEntryRow,
  type ModelComparisonDetail,
  type ModelComparisonListRow,
} from '@iconweave/database';
import { modelRequestInputBytes } from '@iconweave/integrations';

// Viste pure del confronto tra modelli (D03): costi massimi, blocchi delle voci e, soprattutto, che cosa si mostra
// prima della scoperta dei nomi. Prima della scoperta l'API NON restituisce: la voce di ogni etichetta, il costo
// massimo per etichetta, e per ogni riga la chiamata (identificativo, tempi, token, costi) e gli istanti di inizio e
// fine. Tempi, token e costi sono un'impronta del modello (un modello lento o caro si riconosce) e gli istanti, messi
// accanto al registro delle chiamate, direbbero quale voce ha risposto. Restano visibili: le voci scelte (in ordine di
// chiave, senza etichette), lo stato e l'esito di ogni riga, le risposte, i controlli, i voti e la spesa totale.

/** Voce del catalogo in breve. */
export function entryBriefOf(row: ModelCatalogEntryRow): ModelComparisonEntryBrief {
  return {
    id: row.id,
    key: row.key,
    label: row.label,
    route: row.route as ModelRouteValue,
    modelId: row.modelId,
    endpoint: routeEndpoint(row.route, row.routeConfig) as ModelEndpointValue | null,
    region: modelRegion(row.route, row.modelId, row.routeConfig) as ModelDataRegion | null,
    active: row.active,
  };
}

const byKey = (a: { key: string }, b: { key: string }) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/** Impronta della raccolta dei casi: istruzioni, ingressi, schemi e griglie (JSON canonico, SHA-256). */
export function benchmarkSuiteHash(): string {
  return payloadHash(benchmarkSuiteDescriptor() as JsonObject);
}

/** Casi del confronto come li mostra l'API: istruzioni e dati esattamente come partono verso il modello. */
export function comparisonCases(): ModelComparisonCasesResponse {
  const cases: ModelComparisonCaseResponse[] = BENCHMARK_CASE_KEYS.map((key) => {
    const definition = BENCHMARK_CASES[key];
    return {
      key,
      label: definition.label,
      description: definition.description,
      inputs: definition.inputs.map((input) => ({ key: input.key, label: input.label, expectedLabel: input.expectedLabel ?? null })),
      checks: [...definition.checks],
      criteria: definition.criteria.map((criterion) => ({ key: criterion.key, label: criterion.label, description: criterion.description })),
      maxOutputTokens: definition.maxOutputTokens,
      timeoutMs: definition.timeoutMs,
      instructions: buildBenchmarkRequest(key, 'a').system,
      inputTexts: definition.inputs.map((input) => ({ key: input.key, text: benchmarkInputText(input) })),
    };
  });
  return {
    suiteVersion: BENCHMARK_SUITE_VERSION,
    suiteHash: benchmarkSuiteHash(),
    dataClass: BENCHMARK_DATA_CLASS as 'public',
    minEntries: COMPARISON_MIN_ENTRIES,
    maxEntries: COMPARISON_MAX_ENTRIES,
    proposedCapEur: PROPOSED_COMPARISON_CAP_EUR,
    preamble: BENCHMARK_PREAMBLE,
    cases,
    unavailable: BENCHMARK_UNAVAILABLE_CASES.map((c) => ({ key: c.key, label: c.label, reason: c.reason })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Costo massimo e blocchi
// ---------------------------------------------------------------------------------------------------------------

const SCALE = 10_000n;
export function formatEur4(units: bigint): string {
  const digits = units.toString().padStart(5, '0');
  return `${digits.slice(0, -4)}.${digits.slice(-4)}`;
}

export interface EntryCostResult {
  calls: number;
  /** Somma dei costi massimi delle chiamate (ognuna al centesimo per eccesso), decimillesimi di euro; null se non si calcola. */
  totalEur: bigint | null;
  maxCallEur: bigint | null;
  code: 'BUDGET_COST_UNBOUNDED' | 'BUDGET_CURRENCY_UNSUPPORTED' | null;
}

/** Byte d'ingresso di ogni coppia caso–ingresso (uguali per tutte le voci). */
export function runRequests(caseKeys: readonly BenchmarkCaseKey[]) {
  return benchmarkRuns(caseKeys).map((run) => {
    const request = buildBenchmarkRequest(run.caseKey, run.inputKey);
    return { ...run, inputBytes: modelRequestInputBytes(request), messageCount: request.messages.length, maxOutputTokens: request.maxTokens };
  });
}

/** Costo massimo di una voce su tutte le chiamate dei casi scelti, con le stesse regole della prenotazione della porta. */
export function entryMaxCost(row: ModelCatalogEntryRow, runs: ReturnType<typeof runRequests>, usdEurRate: bigint): EntryCostResult {
  let total = 0n;
  let max = 0n;
  for (const run of runs) {
    const cost = maxCallCostEur(
      { route: row.route, inputPricePerMTok: row.inputPricePerMtok, outputPricePerMTok: row.outputPricePerMtok, priceCurrency: row.priceCurrency },
      { inputBytes: run.inputBytes, messageCount: run.messageCount, maxOutputTokens: run.maxOutputTokens },
      usdEurRate,
    );
    if (!cost.ok) return { calls: runs.length, totalEur: null, maxCallEur: null, code: cost.code === 'BUDGET_COST_UNBOUNDED' ? cost.code : 'BUDGET_CURRENCY_UNSUPPORTED' };
    total += cost.reservationEur;
    if (cost.reservationEur > max) max = cost.reservationEur;
  }
  return { calls: runs.length, totalEur: total, maxCallEur: max, code: null };
}

/**
 * Perché una voce non può entrare nel confronto: la decisione pura della chiamata (senza arresto: quello è un blocco
 * generale), lo stato della strada dichiarato dal worker (non dichiarato conta come non configurato: il confronto non
 * parte alla cieca), il costo massimo non calcolabile e una chiamata che da sola supera il tetto per chiamata.
 */
export function entryBlockers(input: {
  row: ModelCatalogEntryRow;
  connection: ModelEntryConnection;
  cost: EntryCostResult | null;
  perCallLimitEur: bigint | null;
}): ModelComparisonEntryBlocker[] {
  const { row } = input;
  const blockers: ModelComparisonEntryBlocker[] = [];
  const decision = decideComparisonCall({
    emergencyStopActive: false,
    entry: { id: row.id, active: row.active, route: row.route, modelId: row.modelId, routeConfig: row.routeConfig, capabilities: capabilitiesFromRow(row.capabilities) },
  });
  if (!decision.allowed && decision.code !== 'EMERGENCY_STOP' && decision.code !== 'MODEL_DATA_CLASS_DENIED') blockers.push(decision.code);
  if (input.connection.reauthorizationRequired) blockers.push('REAUTHORIZATION_REQUIRED');
  else if (input.connection.route !== 'yes' || input.connection.endpoint === 'no' || input.connection.endpoint === 'unknown') {
    blockers.push('PROVIDER_NOT_CONFIGURED');
  }
  if (input.cost?.code) blockers.push(input.cost.code);
  if (input.cost?.maxCallEur !== null && input.cost?.maxCallEur !== undefined && input.perCallLimitEur !== null && input.cost.maxCallEur > input.perCallLimitEur) {
    blockers.push('BUDGET_CALL_EXCEEDED');
  }
  return blockers;
}

export { entryConnectionState };

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

const iso = (value: string | null): string | null => (value === null ? null : new Date(value).toISOString());

export function statusCountsOf(counts: ComparisonStatusCounts): ModelComparisonStatusCounts {
  return { ...counts };
}

function caseKeysOf(values: readonly string[]): BenchmarkCaseKey[] {
  return values.filter(isBenchmarkCaseKey);
}

export function toListItem(row: ModelComparisonListRow): ModelComparisonListItem {
  const { comparison } = row;
  return {
    id: comparison.id,
    status: comparison.status as ModelComparisonStatus,
    createdAt: new Date(comparison.createdAt).toISOString(),
    finishedAt: iso(comparison.finishedAt),
    caseKeys: caseKeysOf(comparison.caseKeys),
    candidates: row.catalog.map(entryBriefOf).sort(byKey),
    counts: statusCountsOf(row.counts),
    capEur: comparison.capEur,
    committedEur: addEur4(row.spentEur, row.reservedEur),
    revealed: comparison.revealedAt !== null,
    votes: row.votes,
  };
}

function units4(text: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,4}))?$/.exec(text.trim());
  if (!match) return 0n;
  return BigInt(match[1] ?? '0') * SCALE + BigInt((match[2] ?? '').padEnd(4, '0'));
}

export function addEur4(a: string, b: string): string {
  return formatEur4(units4(a) + units4(b));
}

const ITEM_STATUSES: readonly ModelComparisonItemStatus[] = ['pending', 'running', 'completed', 'failed', 'denied', 'refused', 'skipped', 'cancelled'];

/** Il confronto come lo vede il proprietario, con le parti nascoste finché i nomi non sono scoperti. */
export function toComparisonResponse(detail: ModelComparisonDetail, extra: { revealEarly: boolean }): ModelComparisonResponse {
  const { comparison } = detail;
  const revealed = comparison.revealedAt !== null;
  const caseKeys = caseKeysOf(comparison.caseKeys);
  const entryById = new Map(detail.entries.map((entry) => [entry.id, entry]));
  const voteByItem = new Map(detail.votes.map((vote) => [vote.itemId, vote]));
  const callByItem = new Map(detail.calls.map((call) => [call.comparisonItemId, call]));
  const status = comparison.status as ModelComparisonStatus;

  const items: ModelComparisonItemResponse[] = detail.items.map((item) => {
    const label = entryById.get(item.comparisonEntryId)?.label ?? '?';
    const caseKey = isBenchmarkCaseKey(item.caseKey) ? item.caseKey : 'mail_triage';
    const vote = voteByItem.get(item.id);
    const call = callByItem.get(item.id);
    return {
      id: item.id,
      label,
      caseKey,
      inputKey: item.inputKey === 'b' ? 'b' : 'a',
      status: (ITEM_STATUSES.includes(item.status as ModelComparisonItemStatus) ? item.status : 'failed') as ModelComparisonItemStatus,
      outcomeCode: item.outcomeCode,
      output: item.output ?? null,
      checks: checkBenchmarkAnswer({ caseKey, inputKey: item.inputKey, output: item.output, outcomeCode: item.outcomeCode }),
      vote: vote
        ? {
            scores: vote.scores as Record<string, number>,
            note: vote.note,
            version: vote.version,
            afterReveal: vote.afterReveal,
            updatedAt: new Date(vote.updatedAt).toISOString(),
          }
        : null,
      voteVersion: vote?.version ?? 0,
      votable: item.status === 'completed',
      call:
        revealed && call
          ? {
              id: call.id,
              status: call.status,
              errorCode: call.errorCode,
              durationMs: call.durationMs,
              inputTokens: call.inputTokens,
              outputTokens: call.outputTokens,
              estimatedCost: call.estimatedCost,
              currency: (call.currency as ModelPriceCurrencyValue | null) ?? null,
              reservedEur: call.reservedEur,
              costEur: call.costEur,
              startedAt: new Date(call.startedAt).toISOString(),
            }
          : null,
      // Anche prima della scoperta: solo se la chiamata è stata interrotta, senza tempi, token, costi né identificativo.
      callInterrupted: call !== undefined && modelCallOutcome({ status: call.status as ModelCallStatus, errorCode: call.errorCode }) === 'interrupted',
      startedAt: revealed ? iso(item.startedAt) : null,
      finishedAt: revealed ? iso(item.finishedAt) : null,
    };
  });

  const labels: ModelComparisonLabelResponse[] = detail.entries.map((entry) => {
    const counts: ModelComparisonStatusCounts = { total: 0, pending: 0, running: 0, completed: 0, failed: 0, denied: 0, refused: 0, skipped: 0, cancelled: 0 };
    for (const item of items) {
      if (item.label !== entry.label) continue;
      counts.total += 1;
      counts[item.status] += 1;
    }
    return {
      label: entry.label,
      entry: revealed ? entryBriefOf(entry.catalog) : null,
      maxCostEur: revealed ? entry.maxCostEur : null,
      counts,
    };
  });

  const summaryItems: ComparisonSummaryItem[] = items.map((item) => {
    const call = callByItem.get(item.id);
    return {
      label: item.label,
      caseKey: item.caseKey,
      status: item.status,
      outcomeCode: item.outcomeCode,
      checks: item.checks,
      scores: item.vote?.scores ?? null,
      call: call
        ? {
            status: call.status,
            errorCode: call.errorCode,
            durationMs: call.durationMs,
            inputTokens: call.inputTokens,
            outputTokens: call.outputTokens,
            estimatedCost: call.estimatedCost,
            currency: call.currency,
            reservedEur: call.reservedEur,
            costEur: call.costEur,
          }
        : null,
    };
  });
  const summary: ModelComparisonSummaryResponse[] = summarizeComparison(
    labels.map((label) => label.label),
    summaryItems,
    caseKeys,
  ).map((entry) => (revealed ? entry : { ...entry, usage: null }));

  const counts: ModelComparisonStatusCounts = { total: 0, pending: 0, running: 0, completed: 0, failed: 0, denied: 0, refused: 0, skipped: 0, cancelled: 0 };
  for (const item of items) {
    counts.total += 1;
    counts[item.status] += 1;
  }
  const missing = items.filter((item) => item.votable && item.vote === null).length;
  const open = status === 'queued' || status === 'running';
  return {
    id: comparison.id,
    status,
    createdAt: new Date(comparison.createdAt).toISOString(),
    finishedAt: iso(comparison.finishedAt),
    caseKeys,
    candidates: detail.entries.map((entry) => entryBriefOf(entry.catalog)).sort(byKey),
    counts,
    capEur: comparison.capEur,
    committedEur: addEur4(detail.spentEur, detail.reservedEur),
    revealed,
    votes: { voted: counts.completed - missing, missing },
    createdBy: comparison.createdBy,
    startedAt: iso(comparison.startedAt),
    cancelledAt: status === 'cancelled' ? iso(comparison.finishedAt) : null,
    suiteVersion: comparison.suiteVersion,
    suiteHash: comparison.suiteHash,
    effort: comparison.effort,
    dataClass: 'public',
    spentEur: detail.spentEur,
    reservedEur: detail.reservedEur,
    maxCostEur: comparison.maxCostEur,
    revealedAt: iso(comparison.revealedAt),
    revealedEarly: comparison.revealedEarly,
    labels,
    items,
    summary,
    cancellable: open && counts.pending > 0,
    revealable: !revealed,
    revealNeedsConfirmation: !revealed && extra.revealEarly,
    notes: [...COMPARISON_SUMMARY_NOTES],
  };
}
