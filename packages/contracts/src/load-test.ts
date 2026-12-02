import { z } from 'zod';

// Rapporto della prova sotto carico (puntata 67): file JSON scritto da `pnpm load:test` accanto al Markdown. Nessuna
// tabella, nessun indirizzo dell'API: il rapporto vive nella cartella scelta (predefinita `docs/capacita/`). Le liste
// chiuse sono copie di quelle di core (`load-test-rules.ts`), controllate da una prova del worker.
// Mai segreti: l'indirizzo del database compare solo con la password mascherata.

/** Copia di `LOAD_TEST_PROFILE_KEYS` di core. */
export const LOAD_TEST_PROFILE_VALUES = ['piccolo', 'pieno'] as const;
/** Copia di `LOAD_CHECK_OUTCOMES` di core. */
export const LOAD_CHECK_OUTCOME_VALUES = ['passed', 'failed'] as const;
/** Copia di `LOAD_THRESHOLD_OUTCOMES` di core. */
export const LOAD_THRESHOLD_OUTCOME_VALUES = ['within', 'over', 'not_measured'] as const;
/** Scenari della prova, nell'ordine del rapporto. */
export const LOAD_SCENARIO_KEYS = [
  'repeated_deliveries',
  'l2_without_consent',
  'concurrent_approvals',
  'emergency_stop',
  'queue_and_briefing',
  'database',
  'process',
] as const;
export type LoadScenarioKey = (typeof LOAD_SCENARIO_KEYS)[number];

/** Testo segnaposto della versione del codice quando `git` non risponde. */
export const LOAD_TEST_UNKNOWN_VERSION = 'non nota';

const checkValue = z.union([z.number(), z.string(), z.boolean()]);

export const loadCheckSchema = z.strictObject({
  code: z.string().regex(/^[A-Z][A-Z0-9_]{0,79}$/),
  label: z.string().min(1).max(300),
  expected: checkValue,
  observed: checkValue,
  outcome: z.enum(LOAD_CHECK_OUTCOME_VALUES),
});

export const loadThresholdSchema = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/),
  label: z.string().min(1).max(200),
  unit: z.enum(['ms', 'connessioni', 'MB']),
  limit: z.number(),
  observed: z.number().nullable(),
  outcome: z.enum(LOAD_THRESHOLD_OUTCOME_VALUES),
});

export const loadLatencySchema = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/),
  label: z.string().min(1).max(200),
  count: z.number().int().nonnegative(),
  p50: z.number().nullable(),
  p95: z.number().nullable(),
  p99: z.number().nullable(),
  max: z.number().nullable(),
});

export const loadMeasureSchema = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/),
  label: z.string().min(1).max(200),
  unit: z.string().max(20),
  value: z.number().nullable(),
});

export const loadScenarioSchema = z.strictObject({
  key: z.enum(LOAD_SCENARIO_KEYS),
  title: z.string().min(1).max(120),
  description: z.string().min(1).max(600),
  /** Esecutori o richieste contemporanee (0: non applicabile). */
  concurrency: z.number().int().nonnegative(),
  durationMs: z.number().nonnegative(),
  /** Lo scenario si è fermato per un errore: messaggio fisso, mai dati né indirizzi. */
  interrupted: z.boolean(),
  error: z.string().max(300).nullable(),
  latencies: z.array(loadLatencySchema),
  measures: z.array(loadMeasureSchema),
  checks: z.array(loadCheckSchema),
  thresholds: z.array(loadThresholdSchema),
  checkOutcome: z.enum(LOAD_CHECK_OUTCOME_VALUES),
  thresholdOutcome: z.enum(['within', 'over']),
});

export const loadTestReportSchema = z.strictObject({
  schemaVersion: z.literal(1),
  generatedAt: z.iso.datetime(),
  profile: z.enum(LOAD_TEST_PROFILE_VALUES),
  durationMs: z.number().nonnegative(),
  codeVersion: z.string().min(1).max(40),
  machine: z.strictObject({
    cpuModel: z.string().max(200),
    cpuCount: z.number().int().nonnegative(),
    memoryTotalMb: z.number().nonnegative(),
    platform: z.string().max(40),
    release: z.string().max(80),
    arch: z.string().max(20),
    node: z.string().max(40),
  }),
  database: z.strictObject({
    /** Indirizzo del server con la password mascherata (`***`). */
    server: z.string().max(300),
    postgresVersion: z.string().max(200).nullable(),
    /** Database usa e getta della prova, già cancellato quando il rapporto si scrive. */
    temporaryDatabase: z.string().regex(/^iw_load_[0-9a-f]{16}$/).nullable(),
    dropped: z.boolean(),
  }),
  aborted: z.boolean(),
  abortReason: z.string().max(300).nullable(),
  scenarios: z.array(loadScenarioSchema),
  verdict: z.strictObject({
    outcome: z.enum(LOAD_CHECK_OUTCOME_VALUES),
    thresholds: z.enum(['within', 'over']),
    checksTotal: z.number().int().nonnegative(),
    checksFailed: z.number().int().nonnegative(),
    thresholdsOver: z.number().int().nonnegative(),
    thresholdsNotMeasured: z.number().int().nonnegative(),
    exitCode: z.union([z.literal(0), z.literal(1)]),
  }),
  /** Le soglie sono proposte, mai approvate: sempre `true` finché il proprietario non ne approva. */
  thresholdsProposed: z.literal(true),
  sustainableConcurrency: z.number().int().nonnegative().nullable(),
  repeatWhen: z.array(z.string().min(1).max(300)),
});
export type LoadTestReport = z.output<typeof loadTestReportSchema>;
export type LoadScenarioReport = z.output<typeof loadScenarioSchema>;
