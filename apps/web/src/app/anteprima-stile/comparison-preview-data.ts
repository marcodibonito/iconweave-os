// Dati dimostrativi del confronto tra modelli nell'anteprima dello stile (solo in sviluppo): un confronto finito sullo
// smistamento della posta, con due risposte, una non riuscita, una saltata per il tetto, un voto dato e i nomi ancora
// nascosti. Controlli e riepilogo vengono dalle stesse funzioni pure dei contratti, non sono scritti a mano.
// Identificativi UUID fissi e dichiaratamente finti (prefisso 00000000-0000-4000-8000-…); testi inventati.
import {
  checkBenchmarkAnswer,
  COMPARISON_SUMMARY_NOTES,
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
