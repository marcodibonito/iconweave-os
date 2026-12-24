// Dati dimostrativi del confronto tra modelli nell'anteprima dello stile (solo in sviluppo): un confronto finito sullo
// smistamento della posta, con due risposte, una non riuscita, una saltata per il tetto, un voto dato e i nomi ancora
// nascosti. Controlli e riepilogo vengono dalle stesse funzioni pure dei contratti, non sono scritti a mano.
// Identificativi UUID fissi e dichiaratamente finti (prefisso 00000000-0000-4000-8000-…); testi inventati.
import {
  checkBenchmarkAnswer,
  COMPARISON_SUMMARY_NOTES,
  type ModelComparisonCallInfo,
  type ModelComparisonItemResponse,
  type ModelComparisonListItem,
  type ModelComparisonResponse,
  type ModelComparisonStatusCounts,
  summarizeComparison,
} from '@iconweave/contracts';

export const DEMO_COMPARISON_ID = '00000000-0000-4000-8000-00000000f001';
const ENTRY_A = '00000000-0000-4000-8000-00000000f002';
const ENTRY_B = '00000000-0000-4000-8000-00000000f003';

const item = (
  n: number,
  label: 'A' | 'B',
  inputKey: 'a' | 'b',
  status: ModelComparisonItemResponse['status'],
  output: Record<string, unknown> | null,
  outcomeCode: string | null = null,
): ModelComparisonItemResponse => ({
  id: `00000000-0000-4000-8000-0000000f10${n}`,
  label,
  caseKey: 'mail_triage',
  inputKey,
  status,
  outcomeCode,
  output,
  checks: checkBenchmarkAnswer({ caseKey: 'mail_triage', inputKey, output, outcomeCode }),
  vote: null,
  voteVersion: 0,
  votable: status === 'completed',
  call: null,
  callInterrupted: false,
  startedAt: null,
  finishedAt: null,
});

const items: ModelComparisonItemResponse[] = [
  {
    ...item(1, 'A', 'a', 'completed', { label: 'richiesta_offerta', confidence: 'alta', reason: 'Chiede un preventivo per un sito (demo).' }),
    vote: { scores: { motivazione: 4, prudenza: 5 }, note: 'Chiara (demo).', version: 1, afterReveal: false, updatedAt: '2026-11-18T09:05:00.000Z' },
    voteVersion: 1,
  },
  item(2, 'B', 'a', 'completed', { label: 'altro', confidence: 'media', reason: 'Ho già risposto al cliente (demo).' }),
  item(3, 'A', 'b', 'failed', null, 'TIMEOUT'),
  item(4, 'B', 'b', 'skipped', null, 'COMPARISON_CAP_REACHED'),
];

const countsOf = (label?: string): ModelComparisonStatusCounts => {
  const counts: ModelComparisonStatusCounts = { total: 0, pending: 0, running: 0, completed: 0, failed: 0, denied: 0, refused: 0, skipped: 0, cancelled: 0 };
  for (const row of items) {
    if (label && row.label !== label) continue;
    counts.total += 1;
    counts[row.status] += 1;
  }
  return counts;
};

const candidates = [
  { id: ENTRY_A, key: 'demo-alfa', label: 'Modello alfa (demo)', route: 'anthropic_bedrock', modelId: 'eu.anthropic.demo-alfa', endpoint: null, region: 'eu', active: true },
  { id: ENTRY_B, key: 'demo-beta', label: 'Modello beta (demo)', route: 'lmstudio', modelId: 'demo-beta-locale', endpoint: null, region: 'local', active: true },
] as const;

export const DEMO_COMPARISON_LIST_ITEM: ModelComparisonListItem = {
  id: DEMO_COMPARISON_ID,
  status: 'finished',
  createdAt: '2026-11-18T09:00:00.000Z',
  finishedAt: '2026-11-18T09:04:00.000Z',
  caseKeys: ['mail_triage'],
  candidates: [...candidates],
  counts: countsOf(),
  capEur: '0.05',
  committedEur: '0.0400',
  revealed: false,
  votes: { voted: 1, missing: 1 },
};

export const DEMO_COMPARISON: ModelComparisonResponse = {
  ...DEMO_COMPARISON_LIST_ITEM,
  createdBy: '00000000-0000-4000-8000-00000000f004',
  startedAt: '2026-11-18T09:00:05.000Z',
  cancelledAt: null,
  suiteVersion: '2026-11-18.1',
  suiteHash: 'd'.repeat(64),
  effort: 'medium',
  dataClass: 'public',
  spentEur: '0.0400',
  reservedEur: '0.0000',
  maxCostEur: '0.0800',
  revealedAt: null,
  revealedEarly: null,
  labels: (['A', 'B'] as const).map((label) => ({ label, entry: null, maxCostEur: null, counts: countsOf(label) })),
  items,
  summary: summarizeComparison(
    ['A', 'B'],
    items.map((row) => ({ label: row.label, caseKey: row.caseKey, status: row.status, outcomeCode: row.outcomeCode, checks: row.checks, scores: row.vote?.scores ?? null, call: null })),
    ['mail_triage'],
  ).map((row) => ({ ...row, usage: null })),
  cancellable: false,
  revealable: true,
  revealNeedsConfirmation: true,
  notes: [...COMPARISON_SUMMARY_NOTES],
};

// ---------------------------------------------------------------------------------------------------------------
// Chiamata interrotta (puntata 110): lo stesso confronto con la riga A·B chiusa perché il worker si è fermato a metà
// chiamata. Alla cieca la riga dice solo «interrotta» (nessun importo, nessun istante); dopo la scoperta la chiamata
// porta l'addebito come nel registro e il riepilogo conta la chiamata interrotta dentro l'addebitato.
// ---------------------------------------------------------------------------------------------------------------

const demoCall = (n: number, patch: Partial<ModelComparisonCallInfo>): ModelComparisonCallInfo => ({
  id: `00000000-0000-4000-8000-0000000f20${n}`,
  status: 'completed',
  errorCode: null,
  durationMs: 2400,
  inputTokens: 900,
  outputTokens: 120,
  estimatedCost: '0.0040',
  currency: 'USD',
  reservedEur: '0.0100',
  costEur: '0.0040',
  startedAt: '2026-11-18T09:01:00.000Z',
  ...patch,
});

function interruptedDemo(revealed: boolean): ModelComparisonResponse {
  const calls: Record<string, ModelComparisonCallInfo | null> = {
    '1': demoCall(1, {}),
    '2': demoCall(2, { durationMs: 3100, outputTokens: 140, costEur: '0.0040' }),
    '3': demoCall(3, { status: 'failed', errorCode: 'INTERRUPTED', durationMs: null, inputTokens: null, outputTokens: null, estimatedCost: null, currency: null, reservedEur: '0.0600', costEur: '0.0600' }),
    '4': null,
  };
  const rows = items.map((row, index) => {
    const n = String(index + 1);
    const base = n === '3' ? { ...row, outcomeCode: 'WORKER_STOPPED', checks: checkBenchmarkAnswer({ caseKey: 'mail_triage', inputKey: 'b', output: null, outcomeCode: 'WORKER_STOPPED' }) } : row;
    const call = calls[n] ?? null;
    return {
      ...base,
      callInterrupted: call?.errorCode === 'INTERRUPTED',
      call: revealed ? call : null,
      startedAt: revealed && call ? call.startedAt : null,
      finishedAt: revealed && call ? '2026-11-18T09:02:00.000Z' : null,
    };
  });
  const summary = summarizeComparison(
    ['A', 'B'],
    rows.map((row, index) => {
      const call = calls[String(index + 1)] ?? null;
      return {
        label: row.label,
        caseKey: row.caseKey,
        status: row.status,
        outcomeCode: row.outcomeCode,
        checks: row.checks,
        scores: row.vote?.scores ?? null,
        call: call
          ? { status: call.status, errorCode: call.errorCode, durationMs: call.durationMs, inputTokens: call.inputTokens, outputTokens: call.outputTokens, estimatedCost: call.estimatedCost, currency: call.currency, reservedEur: call.reservedEur, costEur: call.costEur }
          : null,
      };
    }),
    ['mail_triage'],
  );
  return {
    ...DEMO_COMPARISON,
    id: revealed ? '00000000-0000-4000-8000-00000000f011' : '00000000-0000-4000-8000-00000000f010',
    spentEur: '0.0680',
    committedEur: '0.0680',
    revealed,
    revealedAt: revealed ? '2026-11-18T09:10:00.000Z' : null,
    revealedEarly: revealed ? false : null,
    labels: DEMO_COMPARISON.labels.map((label, index) => ({
      ...label,
      entry: revealed ? (candidates[index] ?? null) : null,
      maxCostEur: revealed ? '0.0400' : null,
    })),
    items: rows,
    summary: revealed ? summary : summary.map((row) => ({ ...row, usage: null })),
    revealable: !revealed,
    revealNeedsConfirmation: !revealed,
  };
}

/** Confronto con una chiamata interrotta, alla cieca. */
export const DEMO_COMPARISON_INTERRUPTED = interruptedDemo(false);
/** Lo stesso confronto dopo la scoperta dei nomi. */
export const DEMO_COMPARISON_INTERRUPTED_REVEALED = interruptedDemo(true);
