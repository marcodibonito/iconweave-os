import { BENCHMARK_GRAVE_ERRORS, type BenchmarkGraveError, type BenchmarkItemChecks } from './model-comparison-checks.js';
import { MODEL_CALL_INTERRUPTED_ERROR_CODE } from './models.js';

// Riepilogo per voce del confronto tra modelli: funzione pura, calcolata a ogni lettura e mai salvata. Conta, non
// sceglie: nessun vincitore, nessuna classifica (D03 la decide il proprietario). Interi e decimali esatti, nessun numero
// in virgola mobile nelle medie: il voto medio è una frazione arrotondata a metà verso l'alto al centesimo.

export interface ComparisonSummaryCall {
  /** Stato e codice d'errore della chiamata: `failed` con `INTERRUPTED` è una chiamata chiusa come interrotta. */
  status: string;
  errorCode: string | null;
  durationMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  /** Stima dai prezzi del catalogo, quattro decimali, nella valuta della voce. */
  estimatedCost: string | null;
  currency: string | null;
  /** Euro prenotati e a carico del tetto, quattro decimali. */
  reservedEur: string | null;
  costEur: string | null;
}

export interface ComparisonSummaryItem {
  label: string;
  caseKey: string;
  status: string;
  outcomeCode: string | null;
  checks: BenchmarkItemChecks;
  /** Voti per criterio, se dati. */
  scores: Readonly<Record<string, number>> | null;
  call: ComparisonSummaryCall | null;
}

export interface ComparisonCaseVotes {
  caseKey: string;
  /** Media dei voti dati nel caso (tutti i criteri), due decimali; null se nessun voto. */
  average: string | null;
  /** Risposte votate e risposte che si possono votare ma non hanno ancora un voto. */
  voted: number;
  missing: number;
}

export interface ComparisonLabelSummary {
  label: string;
  items: number;
  /** Risposte arrivate (stato `completed`). */
  answered: number;
  /** Righe senza risposta, per esito: codice (o stato) ⇒ numero. */
  notAnswered: Record<string, number>;
  /** Risposte su cui i controlli si sono potuti fare (le arrivate più quelle fuori schema). */
  evaluated: number;
  /** Di queste, senza errori gravi. */
  checksPassed: number;
  graveErrors: Record<BenchmarkGraveError, number>;
  votes: { byCase: ComparisonCaseVotes[]; overall: string | null; voted: number; missing: number };
  usage: {
    /** Durata mediana delle chiamate partite, in millisecondi (arrotondata a metà verso l'alto). */
    medianDurationMs: number | null;
    calls: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCost: Array<{ currency: string; amount: string }>;
    reservedEur: string;
    costEur: string;
    /**
     * Chiamate chiuse come interrotte (puntata 106) e il loro addebito, già compreso in `costEur` (mai contato due
     * volte), come nel costo degli agenti.
     */
    interruptedCalls: number;
    interruptedEur: string;
  };
}

const SCALE = 10_000n;

/** Testo decimale non negativo con al più quattro decimali ⇒ decimillesimi; forma sbagliata ⇒ 0. */
function units(text: string | null): bigint {
  const match = text === null ? null : /^(\d{1,12})(?:\.(\d{1,4}))?$/.exec(text.trim());
  if (!match) return 0n;
  return BigInt(match[1] ?? '0') * SCALE + BigInt((match[2] ?? '').padEnd(4, '0'));
}

function formatUnits(value: bigint): string {
  const digits = value.toString().padStart(5, '0');
  return `${digits.slice(0, -4)}.${digits.slice(-4)}`;
}

/** Media esatta `sum / count` al centesimo, a metà verso l'alto: «3.75». Nessun voto ⇒ null. */
export function averageText(sum: number, count: number): string | null {
  if (count === 0) return null;
  const hundredths = (BigInt(sum) * 200n + BigInt(count)) / (2n * BigInt(count));
  const digits = hundredths.toString().padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** Mediana di interi non negativi; con un numero pari, la media dei due centrali a metà verso l'alto. */
export function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] as number;
  const a = sorted[middle - 1] as number;
  const b = sorted[middle] as number;
  return Math.floor((a + b + 1) / 2);
}

const emptyErrors = (): Record<BenchmarkGraveError, number> =>
  Object.fromEntries(BENCHMARK_GRAVE_ERRORS.map((error) => [error, 0])) as Record<BenchmarkGraveError, number>;

/**
 * Riepilogo per etichetta (una voce del confronto), nell'ordine delle etichette date. Le righe di etichette non date si
 * ignorano. Si vota solo una risposta arrivata: le altre non contano tra i voti mancanti.
 */
export function summarizeComparison(labels: readonly string[], items: readonly ComparisonSummaryItem[], caseKeys: readonly string[]): ComparisonLabelSummary[] {
  return labels.map((label) => {
    const own = items.filter((item) => item.label === label);
    const notAnswered: Record<string, number> = {};
    const graveErrors = emptyErrors();
    let answered = 0;
    let evaluated = 0;
    let checksPassed = 0;
    for (const item of own) {
      if (item.status === 'completed') answered += 1;
      else {
        const code = item.outcomeCode ?? item.status;
        notAnswered[code] = (notAnswered[code] ?? 0) + 1;
      }
      if (item.checks.evaluated) {
        evaluated += 1;
        if (item.checks.passed) checksPassed += 1;
        for (const error of new Set(item.checks.graveErrors)) graveErrors[error] += 1;
      }
    }
    let allSum = 0;
    let allCount = 0;
    let voted = 0;
    let missing = 0;
    const byCase: ComparisonCaseVotes[] = caseKeys.map((caseKey) => {
      let sum = 0;
      let count = 0;
      let caseVoted = 0;
      let caseMissing = 0;
      for (const item of own.filter((row) => row.caseKey === caseKey && row.status === 'completed')) {
        if (!item.scores) {
          caseMissing += 1;
          continue;
        }
        caseVoted += 1;
        for (const score of Object.values(item.scores)) {
          sum += score;
          count += 1;
        }
      }
      allSum += sum;
      allCount += count;
      voted += caseVoted;
      missing += caseMissing;
      return { caseKey, average: averageText(sum, count), voted: caseVoted, missing: caseMissing };
    });
    const calls = own.map((item) => item.call).filter((call): call is ComparisonSummaryCall => call !== null);
    const interrupted = calls.filter((call) => call.status === 'failed' && call.errorCode === MODEL_CALL_INTERRUPTED_ERROR_CODE);
    const costs = new Map<string, bigint>();
    for (const call of calls) {
      if (call.estimatedCost === null || call.currency === null) continue;
      costs.set(call.currency, (costs.get(call.currency) ?? 0n) + units(call.estimatedCost));
    }
    return {
      label,
      items: own.length,
      answered,
      notAnswered,
      evaluated,
      checksPassed,
      graveErrors,
      votes: { byCase, overall: averageText(allSum, allCount), voted, missing },
      usage: {
        medianDurationMs: medianOf(calls.flatMap((call) => (call.durationMs === null ? [] : [call.durationMs]))),
        calls: calls.length,
        inputTokens: calls.reduce((total, call) => total + (call.inputTokens ?? 0), 0),
        outputTokens: calls.reduce((total, call) => total + (call.outputTokens ?? 0), 0),
        estimatedCost: [...costs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([currency, amount]) => ({ currency, amount: formatUnits(amount) })),
        reservedEur: formatUnits(calls.reduce((total, call) => total + units(call.reservedEur), 0n)),
        costEur: formatUnits(calls.reduce((total, call) => total + units(call.costEur), 0n)),
        interruptedCalls: interrupted.length,
        interruptedEur: formatUnits(interrupted.reduce((total, call) => total + units(call.costEur), 0n)),
      },
    };
  });
}

/** Note fisse del riepilogo: il sistema riassume, non sceglie. */
export const COMPARISON_SUMMARY_NOTES = [
  'Il riepilogo conta e non sceglie: nessun vincitore. La decisione D03 sul fornitore la prende il proprietario.',
  'Il confronto usa solo dati inventati. Prima di usare dati veri con un fornitore servono il DPA firmato e la valutazione d’impatto (DPIA).',
  'Costi stimati dai prezzi del catalogo, non la fattura del fornitore.',
] as const;
