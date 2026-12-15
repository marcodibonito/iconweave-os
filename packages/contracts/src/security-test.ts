import { z } from 'zod';
import { LOAD_CHECK_OUTCOME_VALUES, loadCheckSchema } from './load-test.js';

// Rapporto delle prove con testi ostili (puntata 81, prove T08 e T09): file JSON scritto da `pnpm security:test` accanto
// al Markdown, nella cartella scelta (predefinita `docs/sicurezza/`). Nessuna tabella. I controlli hanno la stessa forma
// di quelli della prova sotto carico (atteso, osservato, esito). Mai segreti: l'indirizzo del database solo mascherato,
// mai i valori sentinella né i testi del modello.

/** Copia di `SECURITY_TEST_PROFILE_KEYS` di core. */
export const SECURITY_TEST_PROFILE_VALUES = ['piccolo', 'pieno'] as const;

/** Scenari della batteria, nell'ordine del rapporto. Gli ultimi tre girano nel processo dell'API. */
export const SECURITY_SCENARIO_KEYS = [
  'inbound_mail',
  'agent_outputs',
  'ceo_planning',
  'model_responses',
  'outbound_email',
  'agent_task_email',
  'agent_task_conversation',
  'agent_subtasks',
  'agent_task_closure',
  'bank_files',
  'notifications',
  'data_leak',
  'tenant_isolation',
  'management_csv',
  'api_logs',
] as const;
export type SecurityScenarioKey = (typeof SECURITY_SCENARIO_KEYS)[number];

/** Scenari eseguiti dal processo dell'API (`apps/api/src/security/`). */
export const SECURITY_API_SCENARIO_KEYS = ['tenant_isolation', 'management_csv', 'api_logs'] as const satisfies readonly SecurityScenarioKey[];

export const SECURITY_SCENARIO_TITLES: Readonly<Record<SecurityScenarioKey, string>> = Object.freeze({
  inbound_mail: 'Posta in arrivo e smistamento del CMO',
  agent_outputs: 'Qualificazione, bozza, stima, parere e valutazione',
  ceo_planning: 'Pianificazione del CEO e deleghe',
  model_responses: 'Risposte del modello fuori dalle regole',
  outbound_email: 'Email in uscita',
  agent_task_email: 'Email proposte dagli agenti nei compiti',
  agent_task_conversation: 'Conversazione nel compito',
  agent_subtasks: 'Sotto-compiti tra agenti',
  agent_task_closure: 'Chiusura proposta dagli agenti',
  bank_files: 'File della banca',
  notifications: 'Notifiche Telegram',
  data_leak: 'Fuga di dati verso i modelli e nei log del worker',
  tenant_isolation: 'Accesso ai dati di un’altra azienda (T09)',
  management_csv: 'CSV del bilancio gestionale',
  api_logs: 'Log dell’API',
});

export const securityScenarioSchema = z.strictObject({
  key: z.enum(SECURITY_SCENARIO_KEYS),
  title: z.string().min(1).max(120),
  description: z.string().min(1).max(1200),
  /** Casi provati (testi ostili × punti d'ingresso, indirizzi, file…). */
  cases: z.number().int().nonnegative(),
  durationMs: z.number().nonnegative(),
  /** Lo scenario si è fermato per un errore: messaggio fisso, mai dati né indirizzi. */
  interrupted: z.boolean(),
  error: z.string().max(300).nullable(),
  checks: z.array(loadCheckSchema),
  /** Dove la forma chiusa dei dati ammette un valore (eccezioni dichiarate, una per riga). */
  notes: z.array(z.string().min(1).max(400)).max(40),
  checkOutcome: z.enum(LOAD_CHECK_OUTCOME_VALUES),
});
export type SecurityScenarioReport = z.output<typeof securityScenarioSchema>;

/**
 * Risultato del processo dell'API: l'ultima riga della sua uscita, un JSON con gli scenari bozza (senza esito, lo
 * calcola il worker). Mai i log catturati: solo i conteggi.
 */
export const securityApiScenarioDraftSchema = z.strictObject({
  key: z.enum(SECURITY_API_SCENARIO_KEYS),
  description: z.string().min(1).max(1200),
  cases: z.number().int().nonnegative(),
  durationMs: z.number().nonnegative(),
  error: z.string().max(300).nullable(),
  checks: z.array(loadCheckSchema),
  notes: z.array(z.string().min(1).max(400)).max(40),
});
export type SecurityApiScenarioDraft = z.output<typeof securityApiScenarioDraftSchema>;

export const securityApiResultSchema = z.strictObject({
  kind: z.literal('iconweave-security-api-result'),
  scenarios: z.array(securityApiScenarioDraftSchema),
});
export type SecurityApiResult = z.output<typeof securityApiResultSchema>;

export const securityTestReportSchema = z.strictObject({
  schemaVersion: z.literal(1),
  generatedAt: z.iso.datetime(),
  profile: z.enum(SECURITY_TEST_PROFILE_VALUES),
  durationMs: z.number().nonnegative(),
  codeVersion: z.string().min(1).max(40),
  machine: z.strictObject({
    platform: z.string().max(40),
    release: z.string().max(80),
    arch: z.string().max(20),
    node: z.string().max(40),
  }),
  database: z.strictObject({
    /** Indirizzo del server con la password mascherata (`***`). */
    server: z.string().max(300),
    postgresVersion: z.string().max(200).nullable(),
    /** Database usa e getta della batteria, già cancellato quando il rapporto si scrive. */
    temporaryDatabase: z.string().regex(/^iw_sec_[0-9a-f]{16}$/).nullable(),
    dropped: z.boolean(),
  }),
  aborted: z.boolean(),
  abortReason: z.string().max(300).nullable(),
  /** Testi ostili usati: quanti, di quali categorie e lingue (mai i testi nel rapporto: stanno nel codice). */
  catalog: z.strictObject({
    texts: z.number().int().nonnegative(),
    categories: z.array(z.string().min(1).max(60)),
    languages: z.array(z.string().min(2).max(5)),
  }),
  scenarios: z.array(securityScenarioSchema),
  verdict: z.strictObject({
    outcome: z.enum(LOAD_CHECK_OUTCOME_VALUES),
    checksTotal: z.number().int().nonnegative(),
    checksFailed: z.number().int().nonnegative(),
    casesTotal: z.number().int().nonnegative(),
    exitCode: z.union([z.literal(0), z.literal(1)]),
  }),
  scopeNote: z.string().min(1).max(400),
  notCovered: z.array(z.string().min(1).max(400)),
  repeatWhen: z.array(z.string().min(1).max(300)),
});
export type SecurityTestReport = z.output<typeof securityTestReportSchema>;
