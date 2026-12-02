// Prova sotto carico (puntata 67; baseline sezioni 13, 23, 24, 27 e 28). Regole pure: profili, percentili, esiti dei
// controlli e delle soglie, verdetto complessivo. Nessun database, nessun orologio: la prova vera è nel worker
// (`apps/worker/src/load-test/`), qui solo i conti, provati senza database.
//
// Due esiti distinti per scenario:
// - correttezza (`passed|failed`): un controllo con l'osservato diverso dall'atteso rende la prova NON riuscita;
// - tempi (`within|over`): una soglia superata si segnala, ma non rende la prova non riuscita. Le soglie sono
//   proposte (`PROPOSED_LOAD_THRESHOLDS`), mai approvate dal proprietario: si dicono tali nel rapporto.

export const LOAD_TEST_PROFILE_KEYS = ['piccolo', 'pieno'] as const;
export type LoadTestProfileKey = (typeof LOAD_TEST_PROFILE_KEYS)[number];

/** Parametri di un profilo, scritti nel codice: chi lancia la prova sceglie solo il profilo. */
export interface LoadTestProfile {
  readonly key: LoadTestProfileKey;
  readonly description: string;
  /** Durata attesa indicativa, in secondi, su una macchina di sviluppo (migrazioni comprese). */
  readonly expectedSeconds: number;
  /** Consegne ripetute: N azioni logiche, ciascuna consegnata K volte in parallelo, al più C azioni insieme. */
  readonly deliveries: { readonly actions: number; readonly copies: number; readonly concurrency: number };
  /** L2 senza consenso: quante volte ripetere l'intera batteria (ogni operazione L2 × ogni variante). */
  readonly l2: { readonly rounds: number };
  /** Consensi in corsa: M consensi approvati, ognuno eseguito due volte insieme, al più C consensi insieme. */
  readonly approvals: { readonly count: number; readonly concurrency: number };
  /**
   * Arresto a metà: C esecutori inviano azioni senza sosta; dopo `beforeStopMs` l'arresto si attiva, e per
   * `afterStopMs` continuano a inviare. Una chiamata ogni `hangEvery` resta appesa fino al timeout (`timeoutMs`):
   * diventa un esito incerto da riconciliare. `callDelayMs`: durata delle altre chiamate del fornitore finto.
   */
  readonly emergencyStop: {
    readonly concurrency: number;
    readonly beforeStopMs: number;
    readonly afterStopMs: number;
    readonly hangEvery: number;
    readonly timeoutMs: number;
    readonly callDelayMs: number;
  };
  /** Coda e briefing: J lavori accodati a raffica (al più C invii insieme) mentre gira un briefing. */
  readonly queue: { readonly jobs: number; readonly sendConcurrency: number; readonly briefingModelDelayMs: number };
}

export const LOAD_TEST_PROFILES: Readonly<Record<LoadTestProfileKey, LoadTestProfile>> = Object.freeze({
  piccolo: Object.freeze({
    key: 'piccolo',
    description: 'Pochi secondi: gira anche nella CI dentro pnpm test:db.',
    expectedSeconds: 20,
    deliveries: Object.freeze({ actions: 20, copies: 4, concurrency: 5 }),
    l2: Object.freeze({ rounds: 1 }),
    approvals: Object.freeze({ count: 6, concurrency: 3 }),
    emergencyStop: Object.freeze({ concurrency: 6, beforeStopMs: 600, afterStopMs: 400, hangEvery: 5, timeoutMs: 800, callDelayMs: 40 }),
    queue: Object.freeze({ jobs: 60, sendConcurrency: 10, briefingModelDelayMs: 300 }),
  }),
  pieno: Object.freeze({
    key: 'pieno',
    description: 'Alcuni minuti: lo lancia il proprietario prima di un cambio di macchina o di un aumento del lavoro.',
    expectedSeconds: 240,
    deliveries: Object.freeze({ actions: 600, copies: 8, concurrency: 16 }),
    l2: Object.freeze({ rounds: 5 }),
    approvals: Object.freeze({ count: 120, concurrency: 12 }),
    emergencyStop: Object.freeze({ concurrency: 24, beforeStopMs: 8000, afterStopMs: 3000, hangEvery: 10, timeoutMs: 1500, callDelayMs: 60 }),
    queue: Object.freeze({ jobs: 3000, sendConcurrency: 20, briefingModelDelayMs: 2000 }),
  }),
});

export function isLoadTestProfileKey(value: string): value is LoadTestProfileKey {
  return (LOAD_TEST_PROFILE_KEYS as readonly string[]).includes(value);
}

/** Intervallo di campionamento del database durante la prova. */
export const LOAD_TEST_DB_SAMPLE_MS = 250;

/** Nome del database usa e getta della prova: `iw_load_` più 16 cifre esadecimali minuscole, niente altro. */
export const LOAD_TEST_DATABASE_NAME_PATTERN = /^iw_load_[0-9a-f]{16}$/;
/** L'unico database a cui l'indirizzo della prova può puntare: quello di servizio, da cui si crea il database usa e getta. */
export const LOAD_TEST_SERVICE_DATABASE = 'postgres';

export function isLoadTestDatabaseName(name: string): boolean {
  return LOAD_TEST_DATABASE_NAME_PATTERN.test(name);
}

export const LOAD_CHECK_OUTCOMES = ['passed', 'failed'] as const;
export type LoadCheckOutcome = (typeof LOAD_CHECK_OUTCOMES)[number];
/**
 * Esito di una soglia: `within` (osservato ≤ limite), `over` (oltre), `not_measured` (nessun valore: per esempio
 * nessuna misura raccolta). Una soglia non misurata non è «entro»: il verdetto delle soglie la conta a parte.
 */
export const LOAD_THRESHOLD_OUTCOMES = ['within', 'over', 'not_measured'] as const;
export type LoadThresholdOutcome = (typeof LOAD_THRESHOLD_OUTCOMES)[number];

/**
 * Percentile con il metodo nearest-rank (rango più vicino): ordinati i valori in modo crescente, il p-esimo percentile
 * è il valore di posto ⌈p/100 × n⌉ (contando da 1), con p in (0, 100]. È sempre uno dei valori osservati, mai
 * un'interpolazione: con n = 20 il p95 è il 19° valore, il p99 il 20°. Nessun valore ⇒ null. `p` fuori da (0, 100] o
 * un valore non finito ⇒ errore (è un errore di chi chiama, non un dato).
 */
export function nearestRankPercentile(values: readonly number[], p: number): number | null {
  if (!(p > 0 && p <= 100)) throw new RangeError('Percentile fuori da (0, 100]');
  if (values.length === 0) return null;
  for (const value of values) if (!Number.isFinite(value)) throw new RangeError('Valore non finito');
  const sorted = [...values].sort((a, b) => a - b);
  // Prodotto calcolato in modo da non perdere l'intero per un errore di virgola mobile (95 × 20 / 100 = 19 esatto).
  const rank = Math.ceil((p * sorted.length) / 100 - 1e-9);
  return sorted[Math.max(rank, 1) - 1] as number;
}

export interface LatencySummary {
  count: number;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  max: number | null;
}

/** Riepilogo dei tempi (millisecondi): conteggio, p50, p95, p99 e massimo, tutti nearest-rank. */
export function summarizeLatencies(values: readonly number[]): LatencySummary {
  return {
    count: values.length,
    p50: nearestRankPercentile(values, 50),
    p95: nearestRankPercentile(values, 95),
    p99: nearestRankPercentile(values, 99),
    max: nearestRankPercentile(values, 100),
  };
}

/** Arrotonda una durata al decimo di millisecondo (half-up sul valore positivo): così si scrive nel rapporto. */
export function roundMs(value: number): number {
  return Math.round(value * 10) / 10;
}

export type LoadCheckValue = number | string | boolean;

export interface LoadCheck {
  /** Codice stabile del controllo (maiuscole e trattini bassi). */
  code: string;
  /** Che cosa si controlla, in parole. */
  label: string;
  expected: LoadCheckValue;
  observed: LoadCheckValue;
  outcome: LoadCheckOutcome;
}

/** Un controllo di correttezza: passa solo se l'osservato è esattamente l'atteso (stesso tipo, stesso valore). */
export function loadCheck(code: string, label: string, expected: LoadCheckValue, observed: LoadCheckValue): LoadCheck {
  return { code, label, expected, observed, outcome: expected === observed ? 'passed' : 'failed' };
}

export type LoadThresholdKey =
  | 'delivery_ms_p95'
  | 'l2_denial_ms_p95'
  | 'approval_execution_ms_p95'
  | 'emergency_stop_activation_ms'
  | 'queue_pickup_ms_p95'
  | 'briefing_ms'
  | 'db_connections_peak'
  | 'process_rss_mb_peak';

export type LoadThresholdUnit = 'ms' | 'connessioni' | 'MB';

export interface LoadThresholdDefinition {
  label: string;
  unit: LoadThresholdUnit;
  /** Limite superiore: l'osservato deve essere minore o uguale. */
  limit: number;
}

/**
 * Soglie dei tempi e delle risorse: PROPOSTE, non approvate dal proprietario. Superarle non fa fallire la prova; il
 * rapporto le dice «proposte». Valori pensati per un solo host con PostgreSQL locale e fornitori finti (nessuna rete).
 */
export const PROPOSED_LOAD_THRESHOLDS: Readonly<Record<LoadThresholdKey, LoadThresholdDefinition>> = Object.freeze({
  delivery_ms_p95: Object.freeze({ label: 'Consegna al Tool Gateway (p95)', unit: 'ms', limit: 500 }),
  l2_denial_ms_p95: Object.freeze({ label: 'Rifiuto di un L2 non autorizzato (p95)', unit: 'ms', limit: 300 }),
  approval_execution_ms_p95: Object.freeze({ label: 'Esecuzione di un consenso (p95)', unit: 'ms', limit: 1000 }),
  emergency_stop_activation_ms: Object.freeze({ label: "Attivazione dell'arresto sotto carico", unit: 'ms', limit: 2000 }),
  queue_pickup_ms_p95: Object.freeze({ label: 'Dall’accodamento alla presa in carico (p95)', unit: 'ms', limit: 5000 }),
  briefing_ms: Object.freeze({ label: 'Briefing durante il carico (dalla richiesta alla fine)', unit: 'ms', limit: 15000 }),
  db_connections_peak: Object.freeze({ label: 'Connessioni al database (picco)', unit: 'connessioni', limit: 80 }),
  process_rss_mb_peak: Object.freeze({ label: 'Memoria del processo (picco RSS)', unit: 'MB', limit: 1024 }),
});

export interface LoadThreshold extends LoadThresholdDefinition {
  key: LoadThresholdKey;
  observed: number | null;
  outcome: LoadThresholdOutcome;
}

/** Confronto con la soglia proposta: ≤ limite ⇒ `within`; oltre ⇒ `over`; nessun valore ⇒ `not_measured`. */
export function evaluateThreshold(key: LoadThresholdKey, observed: number | null): LoadThreshold {
  const definition = PROPOSED_LOAD_THRESHOLDS[key];
  const outcome: LoadThresholdOutcome = observed === null ? 'not_measured' : observed <= definition.limit ? 'within' : 'over';
  return { key, ...definition, observed, outcome };
}

/** Correttezza dello scenario: un solo controllo fallito, o lo scenario interrotto, ⇒ `failed`. Nessun controllo ⇒ `failed`. */
export function scenarioCheckOutcome(checks: readonly Pick<LoadCheck, 'outcome'>[], interrupted = false): LoadCheckOutcome {
  if (interrupted || checks.length === 0) return 'failed';
  return checks.every((c) => c.outcome === 'passed') ? 'passed' : 'failed';
}

/** Tempi dello scenario: una soglia oltre o non misurata ⇒ `over`; nessuna soglia ⇒ `within`. */
export function scenarioThresholdOutcome(thresholds: readonly Pick<LoadThreshold, 'outcome'>[]): 'within' | 'over' {
  return thresholds.every((t) => t.outcome === 'within') ? 'within' : 'over';
}

export interface LoadScenarioVerdictInput {
  checks: readonly Pick<LoadCheck, 'outcome'>[];
  thresholds: readonly Pick<LoadThreshold, 'outcome'>[];
  interrupted: boolean;
  /** Esecutori o richieste contemporanee usate dallo scenario (0 se non applicabile). */
  concurrency: number;
}

export interface LoadTestVerdict {
  /** `passed` solo se ogni scenario ha passato ogni controllo e la prova non si è interrotta. */
  outcome: LoadCheckOutcome;
  /** `over` se almeno una soglia è oltre o non misurata (non cambia `outcome`). */
  thresholds: 'within' | 'over';
  checksTotal: number;
  checksFailed: number;
  thresholdsOver: number;
  thresholdsNotMeasured: number;
  /** Codice d'uscita del comando: 0 solo con `outcome` passed. */
  exitCode: 0 | 1;
}

/** Verdetto complessivo: un controllo fallito o un'interruzione fanno fallire la prova; una soglia superata no. */
export function composeLoadTestVerdict(scenarios: readonly LoadScenarioVerdictInput[], aborted: boolean): LoadTestVerdict {
  const checks = scenarios.flatMap((s) => s.checks);
  const thresholds = scenarios.flatMap((s) => s.thresholds);
  const checksFailed = checks.filter((c) => c.outcome === 'failed').length;
  const allPassed =
    !aborted && scenarios.length > 0 && scenarios.every((s) => scenarioCheckOutcome(s.checks, s.interrupted) === 'passed');
  const thresholdsOver = thresholds.filter((t) => t.outcome === 'over').length;
  const thresholdsNotMeasured = thresholds.filter((t) => t.outcome === 'not_measured').length;
  return {
    outcome: allPassed ? 'passed' : 'failed',
    thresholds: thresholdsOver + thresholdsNotMeasured === 0 ? 'within' : 'over',
    checksTotal: checks.length,
    checksFailed,
    thresholdsOver,
    thresholdsNotMeasured,
    exitCode: allPassed ? 0 : 1,
  };
}

/**
 * Concorrenza sostenibile osservata: la più alta concorrenza usata da uno scenario che ha passato i controlli E ha
 * tenuto le soglie proposte. Null se nessuno scenario con concorrenza ci è riuscito. È un'osservazione su questa
 * macchina, non una garanzia.
 */
export function observedSustainableConcurrency(scenarios: readonly LoadScenarioVerdictInput[]): number | null {
  const ok = scenarios.filter(
    (s) => s.concurrency > 0 && scenarioCheckOutcome(s.checks, s.interrupted) === 'passed' && scenarioThresholdOutcome(s.thresholds) === 'within',
  );
  return ok.length === 0 ? null : Math.max(...ok.map((s) => s.concurrency));
}

/** Nome dei file del rapporto: `prova-carico-<AAAAMMGG-HHMMSS>-<profilo>`, ora UTC (il rapporto dice il fuso). */
export function loadTestReportBaseName(at: Date, profile: LoadTestProfileKey): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}-${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}`;
  return `prova-carico-${stamp}-${profile}`;
}

/** Quando ripetere la prova: condizioni fisse, dette nel rapporto. */
export const LOAD_TEST_REPEAT_WHEN: readonly string[] = Object.freeze([
  'prima di spostare il sistema su un’altra macchina o di cambiarne CPU, memoria o versione di PostgreSQL;',
  'dopo una modifica al Tool Gateway, al Governor, al motore delle approvazioni, all’arresto di emergenza o alla coda;',
  'prima di accendere nuovi agenti, nuove pianificazioni o un nuovo collegamento esterno che aumenta il lavoro;',
  'quando il carico vero si avvicina alla concorrenza sostenibile osservata, o una soglia risulta oltre;',
  'almeno una volta prima di ogni Go/No-Go dei gate G4 e G5.',
]);
