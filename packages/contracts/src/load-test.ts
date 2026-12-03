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
  /** Limite usato dalla prova: quello approvato in vigore o, senza versioni, il proposto. */
  limit: z.number(),
  /** Limite proposto dal codice (`PROPOSED_LOAD_THRESHOLDS`), riferimento accanto a quello usato. */
  proposedLimit: z.number(),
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

// --- Soglie approvate dal proprietario (puntata 71): `docs/capacita/soglie.json`, scritto solo da `pnpm load:thresholds`.

/** Copia di `LOAD_THRESHOLD_KEYS` di core, nello stesso ordine. */
export const LOAD_THRESHOLD_KEY_VALUES = [
  'delivery_ms_p95',
  'l2_denial_ms_p95',
  'approval_execution_ms_p95',
  'emergency_stop_activation_ms',
  'queue_pickup_ms_p95',
  'briefing_ms',
  'db_connections_peak',
  'process_rss_mb_peak',
] as const;
export type LoadThresholdKeyValue = (typeof LOAD_THRESHOLD_KEY_VALUES)[number];

/** Copia di `LOAD_THRESHOLD_BOUNDS` di core: limiti di buon senso, estremi compresi. */
export const LOAD_THRESHOLD_BOUNDS_COPY: Readonly<Record<LoadThresholdKeyValue, { readonly min: number; readonly max: number }>> = {
  delivery_ms_p95: { min: 1, max: 60_000 },
  l2_denial_ms_p95: { min: 1, max: 60_000 },
  approval_execution_ms_p95: { min: 1, max: 120_000 },
  emergency_stop_activation_ms: { min: 1, max: 120_000 },
  queue_pickup_ms_p95: { min: 1, max: 600_000 },
  briefing_ms: { min: 1, max: 1_800_000 },
  db_connections_peak: { min: 1, max: 10_000 },
  process_rss_mb_peak: { min: 1, max: 65_536 },
};

/** Nome di un rapporto della prova (copia di `LOAD_TEST_REPORT_FILE_PATTERN` di core). */
export const LOAD_TEST_REPORT_FILE_REGEX = /^prova-carico-\d{8}-\d{6}-(piccolo|pieno)\.(json|md)$/;

const thresholdValue = (key: LoadThresholdKeyValue) =>
  z
    .number()
    .int()
    .min(LOAD_THRESHOLD_BOUNDS_COPY[key].min)
    .max(LOAD_THRESHOLD_BOUNDS_COPY[key].max);

/** Tutte e sole le chiavi delle soglie, ciascuna un intero positivo dentro i suoi limiti. */
export const loadThresholdLimitsSchema = z.strictObject(
  Object.fromEntries(LOAD_THRESHOLD_KEY_VALUES.map((key) => [key, thresholdValue(key)])) as {
    [K in LoadThresholdKeyValue]: ReturnType<typeof thresholdValue>;
  },
);

export const loadThresholdVersionSchema = z.strictObject({
  version: z.number().int().positive(),
  /** Istante ISO 8601 con il fuso (`Z` o `+01:00`). */
  approvedAt: z.iso.datetime({ offset: true }),
  /** Chi approva: testo libero breve su una riga, mai un indirizzo email. */
  approvedBy: z
    .string()
    .min(1)
    .max(60)
    .refine((value) => value.trim() === value && !/[@\n\r\t]/.test(value), 'Testo breve su una riga, senza indirizzi email'),
  reason: z
    .string()
    .max(500)
    .refine((value) => value.trim().length > 0, 'Motivo obbligatorio'),
  /** Rapporto della prova guardato prima di approvare (solo il nome del file). */
  basedOnReport: z.string().regex(LOAD_TEST_REPORT_FILE_REGEX).optional(),
  thresholds: loadThresholdLimitsSchema,
});
export type LoadThresholdVersion = z.output<typeof loadThresholdVersionSchema>;

/**
 * File delle soglie approvate: versioni in fila da 1, istanti non decrescenti (stesse regole di
 * `checkLoadThresholdVersions` di core). Solo aggiunte in fondo: le versioni precedenti non si riscrivono.
 */
export const loadThresholdsFileSchema = z
  .strictObject({
    formatVersion: z.literal(1),
    versions: z.array(loadThresholdVersionSchema).max(1000),
  })
  .superRefine((file, ctx) => {
    let previous: number | null = null;
    file.versions.forEach((entry, index) => {
      if (entry.version !== index + 1) {
        ctx.addIssue({ code: 'custom', path: ['versions', index, 'version'], message: `Versione ${entry.version} fuori fila: attesa ${index + 1}` });
      }
      const at = Date.parse(entry.approvedAt);
      if (previous !== null && at < previous) {
        ctx.addIssue({ code: 'custom', path: ['versions', index, 'approvedAt'], message: 'Data precedente a quella della versione prima' });
      }
      previous = at;
    });
  });
export type LoadThresholdsFile = z.output<typeof loadThresholdsFileSchema>;

/** Da dove vengono le soglie di una prova (stessa forma di `LoadThresholdSource` di core). */
export const loadThresholdSourceSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('proposed') }),
  z.strictObject({
    status: z.literal('approved'),
    version: z.number().int().positive(),
    approvedAt: z.iso.datetime({ offset: true }),
    approvedBy: z.string().min(1).max(60),
    reason: z.string().min(1).max(500),
    basedOnReport: z.string().regex(LOAD_TEST_REPORT_FILE_REGEX).nullable(),
  }),
]);
export type LoadThresholdSourceReport = z.output<typeof loadThresholdSourceSchema>;

/**
 * Lettura tollerante di un rapporto salvato (anche `schemaVersion` 1, di prima della puntata 71): solo ciò che serve
 * a `pnpm load:thresholds` per mostrare i valori osservati.
 */
export const loadTestReportObservedSchema = z.looseObject({
  schemaVersion: z.union([z.literal(1), z.literal(2)]),
  generatedAt: z.iso.datetime(),
  profile: z.enum(LOAD_TEST_PROFILE_VALUES),
  scenarios: z.array(
    z.looseObject({
      thresholds: z.array(z.looseObject({ key: z.string(), observed: z.number().nullable() })),
    }),
  ),
});

export const loadTestReportSchema = z.strictObject({
  /** 2 dalla puntata 71: soglie con il proposto accanto e la loro provenienza. */
  schemaVersion: z.literal(2),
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
  /** Soglie usate: l'ultima versione approvata in `docs/capacita/soglie.json`, altrimenti le proposte. */
  thresholdSource: loadThresholdSourceSchema,
  sustainableConcurrency: z.number().int().nonnegative().nullable(),
  repeatWhen: z.array(z.string().min(1).max(300)),
});
export type LoadTestReport = z.output<typeof loadTestReportSchema>;
export type LoadScenarioReport = z.output<typeof loadScenarioSchema>;
