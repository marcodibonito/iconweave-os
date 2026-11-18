import { EUR_SCALE, parseEurAmount } from './budget-rules.js';
import {
  ALLOWED_REGIONS,
  type CatalogEntryFacts,
  checkRouteConfig,
  type DataClass,
  isModelRoute,
  type ModelCandidate,
  type ModelDenyCode,
  type ModelEffort,
  modelRegion,
  regionAllowed,
} from './model-rules.js';

// Regole pure del confronto tra modelli per la decisione D03 (scheda D03, raccomandazione punti 2–4; baseline sezione
// 21, «Protocollo di valutazione proposto»). Nessun framework, database, rete o LLM (regola 1): chi può essere chiamato,
// con quale voce, entro quale tetto del confronto, e in quale ordine cieco si mostrano le voci lo decide questo codice.
// Il confronto non è il lavoro di un agente: nessuna capability, nessuna assegnazione, nessun modello di riserva. Si
// misura la voce scelta dal proprietario, e solo quella.

/**
 * Chiave con cui le chiamate del confronto si registrano in `model_calls.agent_key`. Non è un agente di `agents` (la
 * riga ha `agent_id` nullo) né un agente a cui si assegna un modello (`MODEL_AGENT_KEYS` non lo contiene): serve solo a
 * riconoscere e filtrare le chiamate del confronto nel registro.
 */
export const BENCHMARK_AGENT_KEY = 'benchmark';

/** Prefisso del compito registrato: `benchmark.<caso>`, mai un compito di `MODEL_TASKS` (quindi mai assegnabile). */
export const BENCHMARK_TASK_PREFIX = 'benchmark';

/** Formato della chiave di un caso: come la seconda parte di `MODEL_TASK_KEY_PATTERN`. */
export const BENCHMARK_CASE_KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;

/** Compito registrato per un caso del confronto (`benchmark.lead_qualification`). */
export function benchmarkTaskKey(caseKey: string): string {
  if (!BENCHMARK_CASE_KEY_PATTERN.test(caseKey)) throw new Error('Chiave del caso non valida');
  return `${BENCHMARK_TASK_PREFIX}.${caseKey}`;
}

export function isBenchmarkTaskKey(taskKey: string): boolean {
  const [prefix, caseKey, ...rest] = taskKey.split('.');
  return prefix === BENCHMARK_TASK_PREFIX && rest.length === 0 && caseKey !== undefined && BENCHMARK_CASE_KEY_PATTERN.test(caseKey);
}

/**
 * Classe dei dati del confronto, fissata dal codice: i casi contengono solo dati inventati (nessun dato del database),
 * quindi pubblici. Ogni regione la ammette: si possono confrontare anche i modelli che per i dati veri non andrebbero
 * bene. I dati veri richiedono DPA e DPIA prima dell'uso, qualunque sia l'esito del confronto.
 */
export const BENCHMARK_DATA_CLASS: DataClass = 'public';

/** Ragionamento chiesto a ogni voce del confronto: lo stesso per tutte, così il confronto è alla pari. */
export const BENCHMARK_EFFORT: ModelEffort = 'medium';

/** Voci per confronto: almeno due (la baseline chiede almeno due candidati), al più quattro. */
export const COMPARISON_MIN_ENTRIES = 2;
export const COMPARISON_MAX_ENTRIES = 4;

/** Etichette cieche, nell'ordine in cui si mostrano: «Modello A», «Modello B»… */
export const BLIND_LABELS = ['A', 'B', 'C', 'D'] as const;
export type BlindLabel = (typeof BLIND_LABELS)[number];

export function isBlindLabel(value: unknown): value is BlindLabel {
  return typeof value === 'string' && (BLIND_LABELS as readonly string[]).includes(value);
}

/**
 * Tetto del confronto proposto dalla scheda D06 (voce «Confronto dei modelli (D03)»: 100 € una tantum): **proposto, non
 * approvato**. Non si applica da solo: il proprietario scrive il tetto di ogni confronto.
 */
export const PROPOSED_COMPARISON_CAP_EUR = '100.00';

/** Tetto di un confronto: euro con al più due decimali, maggiore di zero, al più 10 000 €. */
export const COMPARISON_CAP_PATTERN = /^\d{1,5}(?:\.\d{1,2})?$/;
export const COMPARISON_CAP_MAX_EUR = 10_000n;

/** Tetto del confronto in decimillesimi di euro, oppure null se fuori regola (zero, oltre 10 000 €, forma sbagliata). */
export function parseComparisonCap(text: string): bigint | null {
  const trimmed = text.trim();
  if (!COMPARISON_CAP_PATTERN.test(trimmed)) return null;
  const units = parseEurAmount(trimmed);
  if (units <= 0n || units > COMPARISON_CAP_MAX_EUR * EUR_SCALE) return null;
  return units;
}

// ---------------------------------------------------------------------------------------------------------------
// Ordine cieco
// ---------------------------------------------------------------------------------------------------------------

/**
 * Assegna le etichette cieche in un ordine casuale (Fisher–Yates). `randomBelow(n)` restituisce un intero in [0, n): in
 * produzione da `crypto.randomInt`, nelle prove una sequenza fissa. Voci doppie o fuori numero ⇒ errore. L'ordine si
 * salva alla creazione e non cambia più.
 */
export function blindAssignment(entryIds: readonly string[], randomBelow: (n: number) => number): Array<{ entryId: string; label: BlindLabel }> {
  if (entryIds.length < COMPARISON_MIN_ENTRIES || entryIds.length > COMPARISON_MAX_ENTRIES) {
    throw new Error(`Da ${COMPARISON_MIN_ENTRIES} a ${COMPARISON_MAX_ENTRIES} voci`);
  }
  if (new Set(entryIds).size !== entryIds.length) throw new Error('Voci ripetute');
  const order = [...entryIds];
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = randomBelow(i + 1);
    if (!Number.isInteger(j) || j < 0 || j > i) throw new Error('Sorgente casuale fuori intervallo');
    [order[i], order[j]] = [order[j] as string, order[i] as string];
  }
  return order.map((entryId, index) => ({ entryId, label: BLIND_LABELS[index] as BlindLabel }));
}

// ---------------------------------------------------------------------------------------------------------------
// Decisione su una chiamata del confronto
// ---------------------------------------------------------------------------------------------------------------

/** Codici con cui una chiamata del confronto si nega prima di partire (sottoinsieme dei rifiuti della scelta del modello). */
export type ComparisonDenyCode = Extract<
  ModelDenyCode,
  'EMERGENCY_STOP' | 'MODEL_INACTIVE' | 'MODEL_REGION_UNKNOWN' | 'MODEL_CAPABILITY_MISSING' | 'MODEL_DATA_CLASS_DENIED'
>;

export type ComparisonCallDecision = { allowed: true; candidate: ModelCandidate } | { allowed: false; code: ComparisonDenyCode };

/**
 * Decide se la voce scelta per il confronto può essere chiamata adesso. Ordine: arresto di emergenza (nega tutto, regola
 * 7), voce esistente e attiva, regione calcolabile dal codice (mai dichiarata), risposta strutturata (ogni caso la
 * chiede), classe dei dati del confronto (pubblici: ogni regione). Nessuna forzatura e nessuna riserva: un solo
 * candidato, la voce scelta, primo e unico tentativo.
 */
export function decideComparisonCall(input: {
  emergencyStopActive: boolean;
  entry: CatalogEntryFacts | null;
  dataClass?: DataClass;
}): ComparisonCallDecision {
  if (input.emergencyStopActive) return { allowed: false, code: 'EMERGENCY_STOP' };
  const entry = input.entry;
  if (!entry || !entry.active) return { allowed: false, code: 'MODEL_INACTIVE' };
  const region = modelRegion(entry.route, entry.modelId, entry.routeConfig);
  const config = checkRouteConfig(entry.route, entry.routeConfig);
  if (region === null || !config.ok || !isModelRoute(entry.route)) return { allowed: false, code: 'MODEL_REGION_UNKNOWN' };
  if (!entry.capabilities.structuredOutput) return { allowed: false, code: 'MODEL_CAPABILITY_MISSING' };
  const dataClass = input.dataClass ?? BENCHMARK_DATA_CLASS;
  if (!regionAllowed(dataClass, region)) return { allowed: false, code: 'MODEL_DATA_CLASS_DENIED' };
  return {
    allowed: true,
    candidate: {
      role: 'primary',
      attempt: 1,
      entryId: entry.id,
      route: entry.route,
      modelId: entry.modelId,
      routeConfig: config.config,
      region,
      forcedBy: null,
    },
  };
}

/** Regioni ammesse per i dati del confronto (tutte: dati inventati, pubblici). */
export const BENCHMARK_ALLOWED_REGIONS = ALLOWED_REGIONS[BENCHMARK_DATA_CLASS];

// ---------------------------------------------------------------------------------------------------------------
// Tetto del confronto
// ---------------------------------------------------------------------------------------------------------------

/** Codice con cui una riga del confronto resta «saltata: tetto del confronto». */
export const COMPARISON_CAP_REACHED = 'COMPARISON_CAP_REACHED' as const;

/**
 * La prossima chiamata ci sta nel tetto del confronto? Impegnato del confronto (costo delle chiamate chiuse più
 * prenotazione di quelle ancora in corso, in decimillesimi) più il costo massimo della prossima, confrontato in modo
 * stretto: arrivare esattamente al tetto è ammesso. Una prenotazione zero (voci a prezzo zero) passa sempre.
 */
export function comparisonCapAllows(input: { capEur: bigint; committedEur: bigint; reservationEur: bigint }): boolean {
  if (input.reservationEur < 0n || input.committedEur < 0n) throw new Error('Importi negativi');
  if (input.reservationEur === 0n) return true;
  return input.committedEur + input.reservationEur <= input.capEur;
}
