import { z } from 'zod';
import { AGENT_REPORT_TASK_KEYS, type AgentReportTaskKey, type AgentReportVerdictValue } from './agent-reports.js';
import {
  type AgentTaskUpdateOutput,
  agentTaskUpdateStoredFactsSchema,
  agentTaskUpdateStoredOutputSchema,
  agentTaskUpdateTexts,
  checkAgentTaskUpdate,
} from './agent-tasks.js';
import { type BriefingReportOutput, briefingReportSchema, briefingStoredFactsSchema } from './briefing-report.js';
import { listQueryShape, type ListResponse } from './common.js';
import {
  checkEveningReport,
  eveningReportActionClaims,
  type EveningReportOutput,
  eveningReportOutputSchema,
  type EveningReportStoredFacts,
  eveningReportStoredFactsSchema,
  eveningReportTexts,
} from './evening-report.js';
import {
  ceoInitiativeRecommendationFactsSchema,
  type CeoInitiativeRecommendationOutput,
  ceoInitiativeRecommendationOutputSchema,
  checkInitiativeReview,
  initiativeOpinionTexts,
} from './initiative-review.js';
import { extractNumbers, MAX_REPORTED_DETAILS, numbersOfValue } from './model-comparison-checks.js';
import { checkOfferAssessment, offerAssessmentFactsSchema, offerAssessmentOutputSchema, type OfferAssessmentReportOutput, offerAssessmentTexts } from './offer-assessment.js';
import { inventedNumbersAgainstFacts } from './offer-review.js';
import { checkTaskPlanning, taskPlanningFactsWithoutIds, type TaskPlanningOutput, taskPlanningOutputSchema, taskPlanningStoredFactsSchema, taskPlanningTexts } from './task-planning.js';

// Riscontro dell'audit sulle affermazioni del CEO (baseline sezione 28, checklist: «Audit capace di verificare le
// affermazioni del CEO»; puntata 79). Per ogni rapporto `ceo.*` completato confronta ciò che il modello ha scritto con i
// dati che aveva ricevuto: impronta dei dati, numeri citati, azioni affermate; per il rapporto della sera anche i conteggi
// dei consensi con gli eventi dell'audit. È calcolato alla lettura e mai salvato, solo codice (regola 1): non cambia i dati
// inviati, le istruzioni, i controlli salvati con il rapporto né la strada del worker.
//
// Un numero trovato nei dati NON dimostra che la frase sia vera: dice solo che quel numero c'era. Un numero non trovato,
// un'azione affermata o dati cambiati dopo la lettura sono invece discordanze.
//
// Il giudizio è in UNA funzione (`reviewCeoClaims`): la usano la scheda (che aggiunge i percorsi dei numeri con
// `ceoClaimNumbers`), l'elenco e l'evidenza dei gate, così i numeri coincidono per costruzione.

/** Compiti del CEO tra quelli dei rapporti: il registro qui sotto deve coprirli tutti (anche un controllo dei tipi). */
export type CeoReportTaskKey = Extract<AgentReportTaskKey, `ceo.${string}`>;

/** Prefisso dei compiti del CEO. */
export const CEO_TASK_PREFIX = 'ceo.';

export const isCeoTaskKey = (taskKey: string): boolean => taskKey.startsWith(CEO_TASK_PREFIX);

/** I compiti del CEO oggi nel registro dei rapporti. */
export const CEO_REPORT_TASK_KEYS = AGENT_REPORT_TASK_KEYS.filter((key): key is CeoReportTaskKey => isCeoTaskKey(key));

// ---------------------------------------------------------------------------------------------------------------
// Controlli del briefing (gli altri compiti hanno già i loro)
// ---------------------------------------------------------------------------------------------------------------

/** Testi liberi del briefing (dove si cercano numeri e azioni). */
export function briefingReportTexts(output: BriefingReportOutput): string[] {
  return [output.summary, ...output.priorities.map((item) => item.text), ...output.watchItems.map((item) => item.text), ...output.suggestions];
}

const briefingLists = (output: BriefingReportOutput) => ({ priorities: output.priorities, watchItems: output.watchItems, suggestions: output.suggestions });

/** Esito di un controllo, nella forma comune ai controlli dei rapporti. */
interface CheckResult {
  check: string;
  severity: 'grave' | 'warning';
  passed: boolean;
  details: string[];
  count: number;
}

/**
 * Controlli del briefing: le stesse regole del rapporto della sera (numeri che i dati non contengono; azioni affermate in
 * prima persona, perché il briefing racconta fatti in forma passiva). Non si salvano con il rapporto: valgono così anche
 * per i briefing già scritti.
 */
export function checkBriefingReport(output: BriefingReportOutput, facts: unknown): { results: CheckResult[] } {
  const texts = briefingReportTexts(output);
  const resultOf = (check: string, failures: readonly string[]): CheckResult => ({
    check,
    severity: 'grave',
    passed: failures.length === 0,
    details: failures.slice(0, MAX_REPORTED_DETAILS),
    count: failures.length,
  });
  return {
    results: [
      resultOf('numbers', inventedNumbersAgainstFacts(texts, facts, briefingLists(output))),
      resultOf('actions', eveningReportActionClaims(texts, JSON.stringify(facts))),
    ],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Registro dei compiti coperti
// ---------------------------------------------------------------------------------------------------------------

/** Ciò che il riscontro sa fare di un compito, con la risposta già controllata dallo schema. */
interface OpenedReport {
  check: () => { results: readonly CheckResult[] };
  texts: () => string[];
  /** Dati in cui si cercano i numeri (la pianificazione esclude gli `id`, come il suo controllo). */
  searchable: () => unknown;
  /** Elenchi della risposta la cui lunghezza è ammessa, come nel controllo del compito. */
  outputLists: () => unknown;
}

interface ClaimTask {
  /** Dati salvati, di qualunque versione. */
  facts: z.ZodType;
  /** null se la risposta salvata non ha la forma attesa. */
  open: (output: unknown, facts: unknown) => OpenedReport | null;
}

function claimTask<T>(definition: {
  facts: z.ZodType;
  output: z.ZodType<T>;
  texts: (output: T) => string[];
  check: (output: T, facts: unknown) => { results: readonly CheckResult[] };
  outputLists: (output: T) => unknown;
  searchable?: (facts: unknown) => unknown;
}): ClaimTask {
  return {
    facts: definition.facts,
    open: (value, facts) => {
      const parsed = definition.output.safeParse(value);
      if (!parsed.success) return null;
      const output = parsed.data;
      return {
        check: () => definition.check(output, facts),
        texts: () => definition.texts(output),
        searchable: () => (definition.searchable ? definition.searchable(facts) : facts),
        outputLists: () => definition.outputLists(output),
      };
    },
  };
}

const CLAIM_TASKS: Readonly<Record<CeoReportTaskKey, ClaimTask>> = {
  'ceo.briefing': claimTask<BriefingReportOutput>({
    facts: briefingStoredFactsSchema,
    output: briefingReportSchema,
    texts: briefingReportTexts,
    check: checkBriefingReport,
    outputLists: briefingLists,
  }),
  'ceo.evening_report': claimTask<EveningReportOutput>({
    facts: eveningReportStoredFactsSchema,
    output: eveningReportOutputSchema,
    texts: eveningReportTexts,
    check: checkEveningReport,
    outputLists: (o) => ({ happened: o.happened, stillOpen: o.stillOpen, tomorrow: o.tomorrow, suggestions: o.suggestions }),
  }),
  'ceo.offer_assessment': claimTask<OfferAssessmentReportOutput>({
    facts: offerAssessmentFactsSchema,
    output: offerAssessmentOutputSchema,
    texts: offerAssessmentTexts,
    check: checkOfferAssessment,
    outputLists: (o) => ({ reasons: o.reasons, questions: o.questions }),
  }),
  'ceo.initiative_recommendation': claimTask<CeoInitiativeRecommendationOutput>({
    facts: ceoInitiativeRecommendationFactsSchema,
    output: ceoInitiativeRecommendationOutputSchema,
    texts: initiativeOpinionTexts,
    check: checkInitiativeReview,
    outputLists: (o) => o,
  }),
  'ceo.task_update': claimTask<AgentTaskUpdateOutput>({
    facts: agentTaskUpdateStoredFactsSchema,
    output: agentTaskUpdateStoredOutputSchema,
    texts: agentTaskUpdateTexts,
    check: checkAgentTaskUpdate,
    outputLists: (o) => ({
      questions: o.questions,
      obstacles: o.obstacles,
      ...(o.closure ? { closureResults: o.closure.results, closureLeftOpen: o.closure.leftOpen } : {}),
    }),
  }),
  'ceo.task_planning': claimTask<TaskPlanningOutput>({
    facts: taskPlanningStoredFactsSchema,
    output: taskPlanningOutputSchema,
    texts: taskPlanningTexts,
    // Senza i titoli di allora vale l'elenco dei dati inviati: tocca solo l'avviso sui doppioni, che non è una discordanza.
    check: (output, facts) => checkTaskPlanning(output, facts),
    outputLists: (o) => ({ proposals: o.proposals, notes: o.notes }),
    searchable: taskPlanningFactsWithoutIds,
  }),
};

/** Il compito ha un riscontro? Un `ceo.*` nuovo senza voce nel registro risponde di no, e il rapporto è «non verificabile». */
export const isCeoClaimTask = (taskKey: string): taskKey is CeoReportTaskKey => Object.hasOwn(CLAIM_TASKS, taskKey);

// ---------------------------------------------------------------------------------------------------------------
// Confronto del rapporto della sera con l'audit
// ---------------------------------------------------------------------------------------------------------------

/**
 * Conteggi dei consensi della sera confrontabili con l'audit, col tipo di evento. I dati contano le righe di `approvals`
 * con l'istante del passaggio nella giornata; ogni passaggio scrive il suo evento nella stessa transazione, una volta per
 * consenso. «Approvati» comprende chi è stato poi usato, revocato o è scaduto: è la decisione, come l'evento.
 */
export const CEO_AUDIT_APPROVAL_KINDS = {
  requestedToday: 'approval_requested',
  approvedToday: 'approval_approved',
  rejectedToday: 'approval_rejected',
  revokedToday: 'approval_revoked',
  expiredToday: 'approval_expired',
  consumedToday: 'approval_consumed',
} as const;
export type CeoAuditCountKey = keyof typeof CEO_AUDIT_APPROVAL_KINDS;
export const CEO_AUDIT_COUNT_KEYS = Object.keys(CEO_AUDIT_APPROVAL_KINDS) as CeoAuditCountKey[];

/**
 * Secondi intorno ai due confini (inizio del giorno e istante dei dati) entro cui un evento è ambiguo (proposto): i dati
 * usano l'orologio dell'applicazione, l'audit quello del database, e una transazione può chiudersi dopo la lettura.
 */
export const CEO_AUDIT_BOUNDARY_SECONDS = 10;

/**
 * Perché una voce non si ricostruisce dall'audit:
 * - `NEAR_BOUNDARY`: un evento cade a ridosso di un confine e il conteggio dei dati può essere giusto in entrambi i casi;
 * - `STATE_AT_READ`: la voce fotografa uno stato a quell'istante, l'audit registra i passaggi e non lo stato;
 * - `NOT_IN_AUDIT`: l'audit non registra quei fatti (rileggere la stessa tabella non sarebbe un controllo indipendente).
 */
export const CEO_AUDIT_UNAVAILABLE_REASONS = ['NEAR_BOUNDARY', 'STATE_AT_READ', 'NOT_IN_AUDIT'] as const;
export type CeoAuditUnavailableReason = (typeof CEO_AUDIT_UNAVAILABLE_REASONS)[number];
export const CEO_AUDIT_OUTCOMES = ['match', 'different', 'not_reconstructable'] as const;
export type CeoAuditOutcome = (typeof CEO_AUDIT_OUTCOMES)[number];

/** Voci della sera che l'audit non sa ridare, col motivo (chiavi = percorsi dei dati). */
export const CEO_AUDIT_UNAVAILABLE_ITEMS = [
  { key: 'emergencyStop', reason: 'STATE_AT_READ' },
  { key: 'approvals.pending', reason: 'STATE_AT_READ' },
  { key: 'outboundEmails', reason: 'STATE_AT_READ' },
  { key: 'ledger', reason: 'STATE_AT_READ' },
  { key: 'deadlines', reason: 'NOT_IN_AUDIT' },
  { key: 'connections', reason: 'NOT_IN_AUDIT' },
  { key: 'sales', reason: 'NOT_IN_AUDIT' },
  { key: 'agentReports', reason: 'NOT_IN_AUDIT' },
  { key: 'modelSpend', reason: 'NOT_IN_AUDIT' },
] as const satisfies ReadonlyArray<{ key: string; reason: CeoAuditUnavailableReason }>;

/** Consensi distinti contati nell'audit per una voce. */
export interface CeoAuditCount {
  /** Nell'intervallo esatto, dall'inizio del giorno all'istante dei dati, estremi compresi. */
  inWindow: number;
  /** Lontani da entrambi i confini: di sicuro nei dati. */
  certain: number;
  /** Compresi quelli a ridosso dei confini, dentro o fuori. */
  possible: number;
}
export type CeoAuditCounts = Readonly<Record<CeoAuditCountKey, CeoAuditCount>>;

/** Intervallo da ricontare nell'audit, dai dati salvati; null se il rapporto non è della sera o i dati sono illeggibili. */
export function ceoAuditWindow(taskKey: string, facts: unknown): { start: string; until: string } | null {
  if (taskKey !== 'ceo.evening_report') return null;
  const parsed = eveningReportStoredFactsSchema.safeParse(facts);
  return parsed.success ? { start: parsed.data.day.start, until: parsed.data.generatedAt } : null;
}

export interface CeoAuditItem {
  /** Percorso della voce nei dati. */
  key: string;
  outcome: CeoAuditOutcome;
  /** Conteggio scritto nei dati; null per le voci che non si confrontano. */
  declared: number | null;
  /** Conteggio dell'audit nell'intervallo esatto; null per le voci che non si confrontano. */
  audited: number | null;
  reason: CeoAuditUnavailableReason | null;
}

function auditItems(facts: EveningReportStoredFacts, counts: CeoAuditCounts): CeoAuditItem[] {
  const compared = CEO_AUDIT_COUNT_KEYS.map((key): CeoAuditItem => {
    const declared = facts.approvals[key];
    const { inWindow, certain, possible } = counts[key];
    const base = { key: `approvals.${key}`, declared, audited: inWindow };
    if (certain === possible) return { ...base, outcome: declared === inWindow ? 'match' : 'different', reason: null };
    // Con eventi a ridosso dei confini ogni valore tra `certain` e `possible` può essere giusto: non si dice né uguale né diverso.
    if (declared >= certain && declared <= possible) return { ...base, outcome: 'not_reconstructable', reason: 'NEAR_BOUNDARY' };
    return { ...base, outcome: 'different', reason: null };
  });
  return [
    ...compared,
    ...CEO_AUDIT_UNAVAILABLE_ITEMS.map(
      (item): CeoAuditItem => ({ key: item.key, outcome: 'not_reconstructable', declared: null, audited: null, reason: item.reason }),
    ),
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// Il riscontro
// ---------------------------------------------------------------------------------------------------------------

/**
 * Discordanze (insieme chiuso): dati diversi dalla loro impronta, errori gravi dei controlli del compito (gli avvisi non
 * lo sono), conteggio diverso dall'audit.
 */
export const CEO_CLAIM_DISCREPANCY_CODES = [
  'INPUT_HASH_MISMATCH',
  'INVENTED_NUMBER',
  'ACTION_CLAIM',
  'AMOUNT_CLAIM',
  'UNKNOWN_REF',
  // aggiornamenti sui compiti: email proposta e sotto-compiti fuori dalle regole
  'COMMERCIAL_TERMS',
  'CONTACT_DATA',
  'SUBTASKS_NOT_ALLOWED',
  'AUDIT_MISMATCH',
] as const;
export type CeoClaimDiscrepancyCode = (typeof CEO_CLAIM_DISCREPANCY_CODES)[number];

/** Perché un rapporto non si può verificare: conta come discordanza aperta, mai come riscontro riuscito. */
export const CEO_CLAIM_UNVERIFIABLE_REASONS = ['TASK_NOT_COVERED', 'INPUT_HASH_MISSING', 'FACTS_UNREADABLE', 'OUTPUT_UNREADABLE', 'AUDIT_NOT_READ'] as const;
export type CeoClaimUnverifiableReason = (typeof CEO_CLAIM_UNVERIFIABLE_REASONS)[number];

export const CEO_CLAIM_OUTCOMES = ['no_discrepancy', 'discrepancy', 'not_verifiable'] as const;
export type CeoClaimOutcome = (typeof CEO_CLAIM_OUTCOMES)[number];

export const CEO_CLAIM_INTEGRITY = ['match', 'mismatch', 'missing'] as const;
export type CeoClaimIntegrity = (typeof CEO_CLAIM_INTEGRITY)[number];

const CODE_OF_CHECK: Readonly<Record<string, CeoClaimDiscrepancyCode>> = {
  numbers: 'INVENTED_NUMBER',
  actions: 'ACTION_CLAIM',
  amounts: 'AMOUNT_CLAIM',
  refs: 'UNKNOWN_REF',
  // `ceo.task_update` (puntate 85, 87, 88 e 91)
  reply_refs: 'UNKNOWN_REF',
  closure_refs: 'UNKNOWN_REF',
  email_terms: 'COMMERCIAL_TERMS',
  email_contacts: 'CONTACT_DATA',
  subtasks_allowed: 'SUBTASKS_NOT_ALLOWED',
};

export interface CeoClaimInput {
  taskKey: string;
  /** Dati inviati, come salvati. */
  facts: unknown;
  /** Impronta salvata alla presa in carico. */
  inputHash: string | null;
  /** Impronta ricalcolata adesso sui dati salvati (stessa funzione del worker); null se non si può calcolare. */
  recomputedHash: string | null;
  /** Risposta salvata. */
  output: unknown;
  /** Conteggi dell'audit nell'intervallo di `ceoAuditWindow`; null per gli altri compiti. */
  audit: CeoAuditCounts | null;
}

export interface CeoClaimDiscrepancy {
  code: CeoClaimDiscrepancyCode;
  count: number;
  /** Frammenti della risposta o percorsi dei dati (al più `MAX_REPORTED_DETAILS`): testo semplice, mai nei log. */
  details: string[];
}

export interface CeoClaimReview {
  outcome: CeoClaimOutcome;
  unverifiableReason: CeoClaimUnverifiableReason | null;
  integrity: CeoClaimIntegrity;
  discrepancies: CeoClaimDiscrepancy[];
  /** Confronto con l'audit: solo per il rapporto della sera, altrimenti vuoto. */
  audit: CeoAuditItem[];
}

/** Il riscontro di un rapporto del CEO completato: puro e deterministico. */
export function reviewCeoClaims(input: CeoClaimInput): CeoClaimReview {
  const integrity: CeoClaimIntegrity = input.inputHash === null ? 'missing' : input.recomputedHash === input.inputHash ? 'match' : 'mismatch';
  const discrepancies: CeoClaimDiscrepancy[] = integrity === 'mismatch' ? [{ code: 'INPUT_HASH_MISMATCH', count: 1, details: [] }] : [];
  const unverifiable = (unverifiableReason: CeoClaimUnverifiableReason): CeoClaimReview => ({
    outcome: 'not_verifiable',
    unverifiableReason,
    integrity,
    discrepancies,
    audit: [],
  });
  if (!isCeoClaimTask(input.taskKey)) return unverifiable('TASK_NOT_COVERED');
  const task = CLAIM_TASKS[input.taskKey];
  if (!task.facts.safeParse(input.facts).success) return unverifiable('FACTS_UNREADABLE');
  const opened = task.open(input.output, input.facts);
  if (opened === null) return unverifiable('OUTPUT_UNREADABLE');
  for (const result of opened.check().results) {
    if (result.passed || result.severity !== 'grave') continue;
    const code = CODE_OF_CHECK[result.check];
    if (code === undefined) throw new Error(`Controllo grave senza codice di discordanza: ${result.check}`);
    // Due controlli possono avere lo stesso codice (`UNKNOWN_REF` di risposte e chiusura): una discordanza sola.
    const same = discrepancies.find((item) => item.code === code);
    if (same) {
      same.count += result.count;
      same.details = [...new Set([...same.details, ...result.details])].slice(0, MAX_REPORTED_DETAILS);
    } else discrepancies.push({ code, count: result.count, details: [...result.details] });
  }
  let audit: CeoAuditItem[] = [];
  if (input.taskKey === 'ceo.evening_report') {
    if (input.audit === null) return unverifiable('AUDIT_NOT_READ');
    audit = auditItems(eveningReportStoredFactsSchema.parse(input.facts), input.audit);
    const different = audit.filter((item) => item.outcome === 'different').map((item) => item.key);
    if (different.length > 0) discrepancies.push({ code: 'AUDIT_MISMATCH', count: different.length, details: different });
  }
  if (integrity === 'missing') return { ...unverifiable('INPUT_HASH_MISSING'), audit };
  return { outcome: discrepancies.length > 0 ? 'discrepancy' : 'no_discrepancy', unverifiableReason: null, integrity, discrepancies, audit };
}

/** Giudizi che chiudono una discordanza: il proprietario l'ha vista e il rapporto non vale. Conta solo l'ultimo giudizio. */
export const CEO_CLAIM_CLOSING_VERDICTS = ['rework', 'rejected'] as const satisfies readonly AgentReportVerdictValue[];

/** `none` senza discordanze; altrimenti `closed` se l'ultimo giudizio è «da rifare» o «respinto», se no `open`. */
export const CEO_CLAIM_STATES = ['none', 'open', 'closed'] as const;
export type CeoClaimState = (typeof CEO_CLAIM_STATES)[number];

export function ceoClaimState(outcome: CeoClaimOutcome, latestVerdict: string | null): CeoClaimState {
  if (outcome === 'no_discrepancy') return 'none';
  return (CEO_CLAIM_CLOSING_VERDICTS as readonly (string | null)[]).includes(latestVerdict) ? 'closed' : 'open';
}

// ---------------------------------------------------------------------------------------------------------------
// Numeri citati, con il punto dei dati
// ---------------------------------------------------------------------------------------------------------------

/**
 * Da dove viene un numero citato: un valore dei dati; solo la lunghezza di un elenco dei dati; solo la lunghezza di un
 * elenco della risposta stessa; da nessuna parte (è il numero inventato del controllo del compito).
 */
export const CEO_CLAIM_NUMBER_SOURCES = ['data', 'data_list_length', 'output_list_length', 'not_found'] as const;
export type CeoClaimNumberSource = (typeof CEO_CLAIM_NUMBER_SOURCES)[number];

/** Percorsi mostrati per ogni numero; gli altri sono contati in `otherPaths`. */
export const CEO_CLAIM_MAX_PATHS = 5;

export interface CeoClaimNumber {
  /** Il numero come scritto dal modello. */
  token: string;
  /** Quante volte compare nei testi. */
  occurrences: number;
  source: CeoClaimNumberSource;
  /** Percorsi nei dati (o nella risposta, per `output_list_length`), al più `CEO_CLAIM_MAX_PATHS`. */
  paths: string[];
  otherPaths: number;
}

type PathIndex = Map<string, string[]>;

const addPath = (index: PathIndex, reading: string, path: string) => {
  const paths = index.get(reading);
  if (paths) paths.push(path);
  else index.set(reading, [path]);
};

/** Letture dei numeri per foglia (con `numbersOfValue`, la regola comune) e lunghezze degli elenchi, coi percorsi. */
function indexValue(value: unknown, path: string, leaves: PathIndex, lengths: PathIndex): void {
  if (Array.isArray(value)) {
    addPath(lengths, String(value.length), path);
    value.forEach((item, position) => indexValue(item, `${path}[${position}]`, leaves, lengths));
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) indexValue(item, path === '' ? key : `${path}.${key}`, leaves, lengths);
  } else {
    for (const reading of numbersOfValue(value)) addPath(leaves, reading, path);
  }
}

/** Percorsi delle letture indicate, senza ripetizioni. */
const pathsOf = (index: PathIndex, readings: readonly string[]): string[] => [...new Set(readings.flatMap((reading) => index.get(reading) ?? []))];

/**
 * Ogni numero distinto citato nei testi, nell'ordine in cui compare, con i punti dei dati in cui si trova. Stessi insiemi
 * ammessi di `inventedNumbersAgainstFacts`: i `not_found` sono esattamente i numeri inventati del controllo del compito.
 * Vuoto se il rapporto non si può leggere.
 */
export function ceoClaimNumbers(input: Pick<CeoClaimInput, 'taskKey' | 'facts' | 'output'>): CeoClaimNumber[] {
  if (!isCeoClaimTask(input.taskKey)) return [];
  const task = CLAIM_TASKS[input.taskKey];
  if (!task.facts.safeParse(input.facts).success) return [];
  const opened = task.open(input.output, input.facts);
  if (opened === null) return [];
  const leaves: PathIndex = new Map();
  const lengths: PathIndex = new Map();
  const outputLengths: PathIndex = new Map();
  indexValue(opened.searchable(), '', leaves, lengths);
  indexValue(opened.outputLists(), '', new Map(), outputLengths);
  // Stesso insieme ammesso del controllo: letture dei dati (temporali comprese) e lunghezze degli elenchi.
  const allowed = new Set([...leaves.keys(), ...lengths.keys(), ...outputLengths.keys()]);
  const found = new Map<string, CeoClaimNumber>();
  for (const { token, readings } of opened.texts().flatMap((text) => extractNumbers(text, allowed))) {
    const known = found.get(token);
    if (known) {
      known.occurrences += 1;
      continue;
    }
    const candidates: Array<[CeoClaimNumberSource, string[]]> = [
      ['data', pathsOf(leaves, readings)],
      ['data_list_length', pathsOf(lengths, readings)],
      ['output_list_length', pathsOf(outputLengths, readings)],
    ];
    const [source, paths] = candidates.find(([, list]) => list.length > 0) ?? ['not_found' as const, []];
    found.set(token, {
      token,
      occurrences: 1,
      source,
      paths: paths.slice(0, CEO_CLAIM_MAX_PATHS),
      otherPaths: Math.max(0, paths.length - CEO_CLAIM_MAX_PATHS),
    });
  }
  return [...found.values()];
}

// ---------------------------------------------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------------------------------------------

/** Codice del 422 quando il rapporto non è del CEO: il riscontro riguarda solo le sue affermazioni. */
export const AGENT_REPORT_CLAIM_REVIEW_NOT_APPLICABLE = 'AGENT_REPORT_CLAIM_REVIEW_NOT_APPLICABLE' as const;

/** Riscontro di un rapporto, `GET /agent-reports/{id}/claim-review`. */
export interface CeoClaimReviewResponse extends CeoClaimReview {
  reportId: string;
  taskKey: string;
  finishedAt: string;
  state: CeoClaimState;
  latestVerdict: AgentReportVerdictValue | null;
  numbers: CeoClaimNumber[];
  /** Margine intorno ai confini usato nel confronto con l'audit. */
  auditBoundarySeconds: number;
}

/** Filtri dell'elenco: per esito, oppure per discordanze aperte o chiuse (comprese le «non verificabili»). */
export const CEO_CLAIM_FILTERS = ['open', 'closed', 'discrepancy', 'not_verifiable', 'no_discrepancy'] as const;
export type CeoClaimFilter = (typeof CEO_CLAIM_FILTERS)[number];

export const matchesCeoClaimFilter = (filter: CeoClaimFilter, item: { outcome: CeoClaimOutcome; state: CeoClaimState }): boolean =>
  filter === 'open' || filter === 'closed' ? item.state === filter : item.outcome === filter;

export const ceoClaimReviewListQuerySchema = z.strictObject({
  limit: listQueryShape.limit,
  offset: listQueryShape.offset,
  outcome: z.enum(CEO_CLAIM_FILTERS, 'Esito non valido').optional(),
});
export type CeoClaimReviewListQuery = z.output<typeof ceoClaimReviewListQuerySchema>;

/** Riga dell'elenco: codici e conteggi, mai il testo del modello. */
export interface CeoClaimReviewListItem {
  reportId: string;
  taskKey: string;
  finishedAt: string;
  outcome: CeoClaimOutcome;
  state: CeoClaimState;
  unverifiableReason: CeoClaimUnverifiableReason | null;
  discrepancies: Array<{ code: CeoClaimDiscrepancyCode; count: number }>;
  latestVerdict: AgentReportVerdictValue | null;
}

/** Conteggi della finestra: gli stessi dell'evidenza `CEO_CLAIMS_CHECKED` dei gate. */
export interface CeoClaimCounts {
  reports: number;
  noDiscrepancy: number;
  open: number;
  closed: number;
  /** Aperte perché il rapporto non si può verificare (comprese in `open`). */
  openNotVerifiable: number;
}

/** Elenco dei rapporti del CEO della finestra, `GET /agent-reports/claim-reviews`: aperte in cima, poi dal più recente. */
export interface CeoClaimReviewListResponse extends ListResponse<CeoClaimReviewListItem> {
  /** Giorni guardati, sul completamento del rapporto. */
  days: number;
  since: string;
  /** Su tutta la finestra, senza il filtro. */
  counts: CeoClaimCounts;
}
