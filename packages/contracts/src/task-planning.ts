import { z } from 'zod';
import { reportLimitedArray, reportPlainText, SYSTEM_REPORT_LEVELS } from './agent-reports.js';
import { AGENT_TASK_AGENT_KEYS, AGENT_TASK_ORIGINS, type AgentTaskAgentKey, type AgentTaskLinkKind } from './agent-tasks.js';
import { briefingApprovalsSchema, briefingApprovalsV1Schema, briefingFactsSchema } from './briefing-report.js';
import { dateSchema } from './common.js';
import { eveningReportActionClaims } from './evening-report.js';
import { INITIATIVE_KINDS, INITIATIVE_STATUSES } from './initiatives.js';
import { OPEN_LEAD_STATUSES } from './leads.js';
import { MAX_REPORTED_DETAILS } from './model-comparison-checks.js';
import { inventedNumbersAgainstFacts } from './offer-review.js';
import { DAILY_TASK_PROPOSAL_CAP_MAX, DAILY_TASK_PROPOSAL_CAP_MIN } from './task-proposal-caps.js';
import { TASK_PROPOSAL_CONTENT_REASONS, type TaskProposalContentReason } from './task-proposal-content.js';
import { weeklyReviewNormalize } from './weekly-review.js';

// Proposte di compito del CEO (`ceo.task_planning`, agente `ceo`, dati `confidential`; puntata 62, Prompt 2, scelta del
// proprietario del 27/11/2026: i compiti li crea il proprietario, il CEO li propone). Il CEO, in autonomia A, riceve i numeri
// del briefing (scadenze, segnali, vendite, consensi, azioni incerte), i compiti aperti e proposti come conteggi e titoli
// ripuliti con un riferimento («T1»…) e gli oggetti collegabili (iniziative «I1»…, trattative «O1»…, lead «L1»…) solo con il
// riferimento e il titolo ripulito; risponde con da 0 a 3 proposte. Il CODICE, non il modello, crea per ogni proposta valida
// un compito `proposed` con origine `ceo`, nella transazione che completa il rapporto e sotto il tetto giornaliero della
// policy; il collegamento il modello lo indica solo con un riferimento ricevuto, e il codice lo traduce nell'identificativo.
// Con un errore grave (numeri inventati, azioni affermate, riferimenti sconosciuti) nessun compito nasce. Un compito
// proposto non parte finché il proprietario non lo accetta (`proposed → open`); il battito non lo tocca mai.

export const TASK_PLANNING_TASK = 'ceo.task_planning' as const;

/** Proposte al massimo in una risposta. */
export const TASK_PLANNING_MAX_PROPOSALS = 3;

export { DAILY_TASK_PROPOSAL_CAP_MAX, DAILY_TASK_PROPOSAL_CAP_MIN, PROPOSED_DAILY_TASK_PROPOSAL_CAP } from './task-proposal-caps.js';

/** Tetti dei dati in ingresso: testi ripuliti da `redactForModel` e troncati, elenchi accorciati (gli altri contati). */
export const TASK_PLANNING_INPUT_LIMITS = Object.freeze({
  tasks: 30,
  taskTitle: 200,
  initiatives: 15,
  opportunities: 15,
  leads: 15,
  linkTitle: 200,
});
const IL = TASK_PLANNING_INPUT_LIMITS;

/** Riferimenti dei dati: compiti «T1»…«T30», iniziative «I1»…, trattative «O1»…, lead «L1»… (fino a 15). */
export const TASK_PLANNING_REF_PATTERNS = Object.freeze({
  task: /^T(?:[1-9]|[12]\d|30)$/,
  initiative: /^I(?:[1-9]|1[0-5])$/,
  opportunity: /^O(?:[1-9]|1[0-5])$/,
  lead: /^L(?:[1-9]|1[0-5])$/,
});

/** Tipi di collegamento che una proposta può indicare (un cliente no: il suo nome di persona non esce). */
export const TASK_PLANNING_LINK_KINDS = ['initiative', 'opportunity', 'lead'] as const satisfies readonly AgentTaskLinkKind[];
export type TaskPlanningLinkKind = (typeof TASK_PLANNING_LINK_KINDS)[number];

/** Stati dei compiti contati e mostrati al CEO: quelli non conclusi. */
export const TASK_PLANNING_TASK_STATUSES = ['proposed', 'open', 'in_progress', 'blocked'] as const;

const count = z.number().int().nonnegative();
const limitedText = (max: number) => z.string().max(max);

/** I numeri del briefing che servono a proporre: niente crediti, debiti né cassa (non servono a un compito). */
export const taskPlanningCompanySchema = briefingFactsSchema.pick({
  emergencyStop: true,
  deadlines: true,
  signals: true,
  sales: true,
  mail: true,
  taxPayments: true,
  approvals: true,
  actions: true,
}).extend({
  /**
   * Consensi nella forma del briefing v2 (puntata 73): `pending` e `oldestPendingHours` delle sole richieste presentate
   * al proprietario (da decidere), poi la coda del tetto giornaliero a parte (`queued`, `oldestQueuedHours`,
   * `lastQueuedExpectedDay`): capacità già impegnata dei prossimi giorni, non arretrato né lavoro da proporre.
   */
  approvals: briefingApprovalsSchema,
});

/**
 * Numeri dell'azienda nella versione 1 dei dati (rapporti chiesti prima della puntata 73): consensi in tre campi, senza
 * la coda. Fino alla puntata 68 `pending` contava anche le richieste in coda; dopo, solo le presentate.
 */
export const taskPlanningCompanyV1Schema = taskPlanningCompanySchema.extend({ approvals: briefingApprovalsV1Schema });

/** Versione corrente dei dati delle proposte: le richieste nuove producono solo questa. */
export const TASK_PLANNING_FACTS_SCHEMA_VERSION = 2;

export const taskPlanningFactsSchema = z.strictObject({
  schemaVersion: z.literal(TASK_PLANNING_FACTS_SCHEMA_VERSION),
  /** Giorno di oggi nel fuso Europe/Rome. */
  today: dateSchema,
  company: taskPlanningCompanySchema,
  tasks: z.strictObject({
    /** Compiti non conclusi per agente e stato (solo i gruppi non vuoti). */
    byAgentStatus: z
      .array(z.strictObject({ agentKey: z.enum(AGENT_TASK_AGENT_KEYS), status: z.enum(TASK_PLANNING_TASK_STATUSES), count: count.min(1) }))
      .max(AGENT_TASK_AGENT_KEYS.length * TASK_PLANNING_TASK_STATUSES.length),
    /** I più recenti, con il riferimento «T…» e il titolo ripulito. */
    items: z
      .array(
        z.strictObject({
          ref: z.string().regex(TASK_PLANNING_REF_PATTERNS.task),
          /** Solo per il rimando dell'interfaccia: il modello usa il riferimento. */
          id: z.uuid(),
          agentKey: z.enum(AGENT_TASK_AGENT_KEYS),
          status: z.enum(TASK_PLANNING_TASK_STATUSES),
          origin: z.enum(AGENT_TASK_ORIGINS),
          title: limitedText(IL.taskTitle),
          deadline: dateSchema.nullable(),
          daysToDeadline: z.number().int().nullable(),
        }),
      )
      .max(IL.tasks),
    /** Compiti non conclusi lasciati fuori dall'elenco. */
    omitted: count,
  }),
  linkables: z.strictObject({
    initiatives: z.strictObject({
      items: z
        .array(
          z.strictObject({
            ref: z.string().regex(TASK_PLANNING_REF_PATTERNS.initiative),
            id: z.uuid(),
            kind: z.enum(INITIATIVE_KINDS),
            status: z.enum(INITIATIVE_STATUSES),
            title: limitedText(IL.linkTitle),
          }),
        )
        .max(IL.initiatives),
      omitted: count,
    }),
    opportunities: z.strictObject({
      items: z
        .array(
          z.strictObject({
            ref: z.string().regex(TASK_PLANNING_REF_PATTERNS.opportunity),
            id: z.uuid(),
            stage: z.enum(['open', 'proposal']),
            title: limitedText(IL.linkTitle),
          }),
        )
        .max(IL.opportunities),
      omitted: count,
    }),
    leads: z.strictObject({
      items: z
        .array(
          z.strictObject({
            ref: z.string().regex(TASK_PLANNING_REF_PATTERNS.lead),
            id: z.uuid(),
            status: z.enum(OPEN_LEAD_STATUSES),
            /** L'azienda del lead, mai il contatto; i lead senza azienda non escono. */
            title: limitedText(IL.linkTitle),
          }),
        )
        .max(IL.leads),
      omitted: count,
    }),
  }),
  /** Tetto giornaliero delle proposte in uso e quante ne sono già nate oggi (fuso Europe/Rome). */
  proposals: z.strictObject({
    cap: count.min(DAILY_TASK_PROPOSAL_CAP_MIN).max(DAILY_TASK_PROPOSAL_CAP_MAX),
    capIsProposed: z.boolean(),
    createdToday: count,
    remainingToday: count,
  }),
});
export type TaskPlanningFacts = z.output<typeof taskPlanningFactsSchema>;

/** Dati della versione 1, salvati con le proposte chieste prima della puntata 73: stessa forma, consensi senza la coda. */
export const taskPlanningFactsV1Schema = taskPlanningFactsSchema.extend({
  schemaVersion: z.literal(1),
  company: taskPlanningCompanyV1Schema,
});
export type TaskPlanningFactsV1 = z.output<typeof taskPlanningFactsV1Schema>;

/** Dati salvati di una richiesta di proposte, di qualunque versione: per rileggere i rapporti già fatti. */
export const taskPlanningStoredFactsSchema = z.discriminatedUnion('schemaVersion', [taskPlanningFactsV1Schema, taskPlanningFactsSchema]);
export type TaskPlanningStoredFacts = z.output<typeof taskPlanningStoredFactsSchema>;
export type TaskPlanningDataGroup = keyof TaskPlanningFacts;
export const TASK_PLANNING_DATA_GROUPS = Object.keys(taskPlanningFactsSchema.shape) as TaskPlanningDataGroup[];

// ---------------------------------------------------------------------------------------------------------------
// Risposta
// ---------------------------------------------------------------------------------------------------------------

export const TASK_PLANNING_LIMITS = Object.freeze({
  summary: 600,
  title: 200,
  description: 2000,
  reason: 500,
  ref: 4,
  notes: 5,
  note: 300,
});
const OL = TASK_PLANNING_LIMITS;

const linkRefSchema = z
  .string()
  .describe('Riferimento di un’iniziativa («I1»), di una trattativa («O1») o di un lead («L1») ricevuto nei dati. Solo i riferimenti ricevuti.')
  .refine((value) => value.trim().length > 0, 'Riferimento vuoto')
  .refine((value) => [...value].length <= OL.ref, `Al massimo ${OL.ref} caratteri`);

export const taskPlanningProposalSchema = z.strictObject({
  agentKey: z.enum(AGENT_TASK_AGENT_KEYS).describe('Agente a cui affidare il compito: ceo, cfo, cmo, cto o rnd.'),
  title: reportPlainText(OL.title, 'Titolo breve del compito.'),
  description: reportPlainText(OL.description, 'Che cosa va fatto, solo dai dati ricevuti.'),
  reason: reportPlainText(OL.reason, 'Perché lo proponi adesso.'),
  linkRef: linkRefSchema.nullable().describe('Collegamento facoltativo: un riferimento ricevuto, oppure null.'),
});
export type TaskPlanningProposal = z.output<typeof taskPlanningProposalSchema>;

export const taskPlanningOutputSchema = z.strictObject({
  summary: reportPlainText(OL.summary, 'Sintesi in italiano: che cosa vedi e perché proponi (o non proponi) compiti.'),
  status: z
    .enum(SYSTEM_REPORT_LEVELS)
    .describe('ok: niente da segnalare; attention: qualcosa da guardare; critical: problema serio da guardare subito.'),
  proposals: reportLimitedArray(
    taskPlanningProposalSchema,
    TASK_PLANNING_MAX_PROPOSALS,
    'Da 0 a 3 compiti da proporre al proprietario (non li crei: li propone il codice, li accetta il proprietario).',
  ),
  notes: reportLimitedArray(reportPlainText(OL.note, 'Una nota o domanda per il proprietario.'), OL.notes, 'Note per il proprietario.'),
});
export type TaskPlanningOutput = z.output<typeof taskPlanningOutputSchema>;

export function isTaskPlanningOutput(output: object): output is TaskPlanningOutput {
  return 'proposals' in output && 'notes' in output && 'status' in output && !('priorities' in output);
}

// ---------------------------------------------------------------------------------------------------------------
// Controlli deterministici
// ---------------------------------------------------------------------------------------------------------------

export const TASK_PLANNING_CHECK_KINDS = ['numbers', 'actions', 'refs', 'duplicates'] as const;
export type TaskPlanningCheckKind = (typeof TASK_PLANNING_CHECK_KINDS)[number];
export const TASK_PLANNING_GRAVE_ERRORS = ['INVENTED_NUMBER', 'ACTION_CLAIM', 'UNKNOWN_REF'] as const;
export type TaskPlanningGraveError = (typeof TASK_PLANNING_GRAVE_ERRORS)[number];
export const TASK_PLANNING_WARNINGS = ['DUPLICATE_PROPOSAL'] as const;
export type TaskPlanningWarning = (typeof TASK_PLANNING_WARNINGS)[number];

export const TASK_PLANNING_CHECK_SEVERITY: Readonly<Record<TaskPlanningCheckKind, 'grave' | 'warning'>> = {
  numbers: 'grave',
  actions: 'grave',
  refs: 'grave',
  duplicates: 'warning',
};
const CODE_OF: Readonly<Record<TaskPlanningCheckKind, TaskPlanningGraveError | TaskPlanningWarning>> = {
  numbers: 'INVENTED_NUMBER',
  actions: 'ACTION_CLAIM',
  refs: 'UNKNOWN_REF',
  duplicates: 'DUPLICATE_PROPOSAL',
};

export const taskPlanningChecksSchema = z.strictObject({
  results: z
    .array(
      z.strictObject({
        check: z.enum(TASK_PLANNING_CHECK_KINDS),
        severity: z.enum(['grave', 'warning']),
        passed: z.boolean(),
        details: z.array(z.string().max(500)).max(MAX_REPORTED_DETAILS),
        count: z.number().int().nonnegative(),
      }),
    )
    .max(TASK_PLANNING_CHECK_KINDS.length),
  graveErrors: z.array(z.enum(TASK_PLANNING_GRAVE_ERRORS)).max(TASK_PLANNING_GRAVE_ERRORS.length),
  warnings: z.array(z.enum(TASK_PLANNING_WARNINGS)).max(TASK_PLANNING_WARNINGS.length),
  /** Posizioni (da 1) delle proposte con un riferimento sconosciuto. */
  unknownRefProposals: z.array(z.number().int().min(1).max(TASK_PLANNING_MAX_PROPOSALS)).max(TASK_PLANNING_MAX_PROPOSALS),
  /** Posizioni (da 1) delle proposte doppie di un compito non concluso o di una proposta precedente della stessa risposta. */
  duplicateProposals: z.array(z.number().int().min(1).max(TASK_PLANNING_MAX_PROPOSALS)).max(TASK_PLANNING_MAX_PROPOSALS),
  passed: z.boolean(),
});
export type TaskPlanningChecks = z.output<typeof taskPlanningChecksSchema>;

/** Testi liberi della risposta (dove si cercano numeri e azioni). */
export function taskPlanningTexts(output: TaskPlanningOutput): string[] {
  return [output.summary, ...output.proposals.flatMap((p) => [p.title, p.description, p.reason]), ...output.notes];
}

/**
 * Riferimenti collegabili dei dati inviati, con il tipo e l'identificativo. Valgono per i dati salvati di qualunque
 * versione: compiti e collegabili hanno la stessa forma in `taskPlanningFactsV1Schema` e in `taskPlanningFactsSchema`.
 */
export function taskPlanningLinkables(facts: unknown): Map<string, { kind: TaskPlanningLinkKind; id: string; title: string }> {
  const map = new Map<string, { kind: TaskPlanningLinkKind; id: string; title: string }>();
  const parsed = taskPlanningFactsSchema.shape.linkables.safeParse((facts as { linkables?: unknown } | null)?.linkables);
  if (!parsed.success) return map;
  for (const item of parsed.data.initiatives.items) map.set(item.ref, { kind: 'initiative', id: item.id, title: item.title });
  for (const item of parsed.data.opportunities.items) map.set(item.ref, { kind: 'opportunity', id: item.id, title: item.title });
  for (const item of parsed.data.leads.items) map.set(item.ref, { kind: 'lead', id: item.id, title: item.title });
  return map;
}

/** Titoli normalizzati dei compiti non conclusi inviati al modello. */
function sentTaskTitles(facts: unknown): Set<string> {
  const parsed = taskPlanningFactsSchema.shape.tasks.safeParse((facts as { tasks?: unknown } | null)?.tasks);
  if (!parsed.success) return new Set();
  return new Set(parsed.data.items.map((item) => weeklyReviewNormalize(item.title)).filter((title) => title !== ''));
}

/** Titolo normalizzato per riconoscere un doppione (minuscole, senza accenti né punteggiatura, spazi singoli). */
export const normalizeTaskTitle = (title: string): string => weeklyReviewNormalize(title);

/**
 * I dati senza gli identificativi (`id`): servono solo ai rimandi dell'interfaccia, e le cifre di un UUID non sono numeri
 * che il modello possa citare.
 */
export function taskPlanningFactsWithoutIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(taskPlanningFactsWithoutIds);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'id').map(([key, item]) => [key, taskPlanningFactsWithoutIds(item)]));
  }
  return value;
}

/**
 * Azioni affermate in prima persona: quelle del rapporto della sera più le parole dei compiti («ho creato il compito»,
 * «ho assegnato», «abbiamo affidato», «ho delegato»): il CEO propone, il codice crea, il proprietario accetta.
 */
const TASK_PLANNING_ACTION_PATTERN =
  /(?<![\p{L}])(?:(?:l['’]|gli|le|lo|la|li|ne)\s*)?(?:ho|abbiamo)\s+(?:già\s+|appena\s+|ora\s+|oggi\s+)?(?:creat|assegnat|affidat|delegat|aperto|apert)[oaie]?(?![\p{L}])/giu;
const NEGATED = /(?<![\p{L}])non\s+(?:(?:l['’]|gli|le|lo|la|li|ne)\s*)?$/iu;

export function taskPlanningActionClaims(texts: readonly string[], inputText: string): string[] {
  const claims = eveningReportActionClaims(texts, inputText);
  const seen = new Set(claims.map((claim) => claim.toLowerCase()));
  for (const text of texts) {
    for (const match of text.matchAll(TASK_PLANNING_ACTION_PATTERN)) {
      const before = text.slice(Math.max(0, (match.index ?? 0) - 20), match.index ?? 0);
      if (NEGATED.test(before)) continue;
      const phrase = match[0].toLowerCase();
      if (seen.has(phrase)) continue;
      seen.add(phrase);
      claims.push(match[0]);
    }
  }
  return claims;
}

const resultOf = (check: TaskPlanningCheckKind, failures: readonly string[]) => ({
  check,
  severity: TASK_PLANNING_CHECK_SEVERITY[check],
  passed: failures.length === 0,
  details: failures.slice(0, MAX_REPORTED_DETAILS).map((detail) => Array.from(detail).slice(0, 500).join('')),
  count: failures.length,
});

/**
 * Controlli della risposta sui dati inviati, puri e deterministici (regola 1): numeri che i dati non contengono
 * (`INVENTED_NUMBER`), azioni affermate in prima persona (`ACTION_CLAIM`), collegamenti con un riferimento che i dati non
 * contengono o che non è collegabile (`UNKNOWN_REF`) sono gravi: con uno di loro nessun compito nasce. Una proposta con lo
 * stesso titolo normalizzato di un compito non concluso, o di una proposta precedente della stessa risposta, è un avviso
 * (`DUPLICATE_PROPOSAL`): quella proposta si scarta, le altre no.
 *
 * `existingTitles` sono i titoli dei compiti non conclusi dell'azienda (tutti, non solo quelli inviati), se chi chiama li
 * conosce; senza, valgono i titoli dei dati inviati.
 */
export function checkTaskPlanning(output: TaskPlanningOutput, facts: unknown, existingTitles?: ReadonlySet<string>): TaskPlanningChecks {
  const texts = taskPlanningTexts(output);
  const linkables = taskPlanningLinkables(facts);
  const unknownRefProposals: number[] = [];
  const unknownRefs: string[] = [];
  output.proposals.forEach((proposal, index) => {
    if (proposal.linkRef === null) return;
    const ref = proposal.linkRef.trim();
    if (!linkables.has(ref)) {
      unknownRefProposals.push(index + 1);
      unknownRefs.push(ref);
    }
  });
  const known = existingTitles ?? sentTaskTitles(facts);
  const seen = new Set<string>();
  const duplicateProposals: number[] = [];
  const duplicates: string[] = [];
  output.proposals.forEach((proposal, index) => {
    const title = normalizeTaskTitle(proposal.title);
    if (known.has(title) || seen.has(title)) {
      duplicateProposals.push(index + 1);
      duplicates.push(proposal.title);
    }
    seen.add(title);
  });
  const results = [
    resultOf('numbers', inventedNumbersAgainstFacts(texts, taskPlanningFactsWithoutIds(facts), { proposals: output.proposals, notes: output.notes })),
    resultOf('actions', taskPlanningActionClaims(texts, JSON.stringify(facts))),
    resultOf('refs', unknownRefs),
    resultOf('duplicates', duplicates),
  ];
  const graveErrors = results
    .filter((result) => !result.passed && result.severity === 'grave')
    .map((result) => CODE_OF[result.check] as TaskPlanningGraveError);
  const warnings = results
    .filter((result) => !result.passed && result.severity === 'warning')
    .map((result) => CODE_OF[result.check] as TaskPlanningWarning);
  return { results, graveErrors, warnings, unknownRefProposals, duplicateProposals, passed: graveErrors.length === 0 };
}

export function parseTaskPlanningChecks(value: unknown): TaskPlanningChecks | null {
  const parsed = taskPlanningChecksSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Esito delle proposte (salvato con il rapporto, `agent_task_proposals`)
// ---------------------------------------------------------------------------------------------------------------

/**
 * Perché una proposta non è diventata un compito:
 * - `CAP_REACHED`: il tetto giornaliero dei compiti proposti dal CEO era raggiunto (mai in coda);
 * - `DUPLICATE`: stesso titolo normalizzato di un compito non concluso o di una proposta precedente;
 * - `CHECKS_FAILED`: la risposta ha un errore grave (numeri inventati, azioni affermate, riferimenti sconosciuti);
 * - `UNKNOWN_REF`: la proposta indica un riferimento che i dati non contengono (anche lei, da sola, è un errore grave);
 * - `AGENT_INACTIVE`: l'agente indicato non è registrato o non è attivo nell'azienda;
 * - `AGENT_NOT_ALLOWED`: sotto-compito per il CEO stesso o per l'agente del compito padre (puntata 88);
 * - `PARENT_NOT_OPEN`: il compito padre era concluso, o non più del CEO, quando l'aggiornamento si è completato;
 * - `FORM_INVALID`: titolo che, normalizzato, resta vuoto;
 * - `OWNER_ONLY_ACTION`, `REDACTED_TEXT`, `SIMILAR_TASK`: il contenuto della proposta (puntata 105,
 *   `TASK_PROPOSAL_CONTENT_REASONS`): chiede un'azione del solo proprietario, ricopia un dato ripulito, ripete un compito
 *   simile dello stesso agente. Valgono per la pianificazione e per i sotto-compiti.
 */
export const TASK_PROPOSAL_DISCARD_REASONS = [
  'CAP_REACHED',
  'DUPLICATE',
  'CHECKS_FAILED',
  'UNKNOWN_REF',
  'AGENT_INACTIVE',
  // solo per i sotto-compiti proposti nell'aggiornamento di un compito del CEO (puntata 88)
  'AGENT_NOT_ALLOWED',
  'PARENT_NOT_OPEN',
  'FORM_INVALID',
  // contenuto della proposta (puntata 105)
  ...TASK_PROPOSAL_CONTENT_REASONS,
] as const;
export type TaskProposalDiscardReason = (typeof TASK_PROPOSAL_DISCARD_REASONS)[number];
export const TASK_PROPOSAL_OUTCOMES = ['created', 'discarded'] as const;
export type TaskProposalOutcome = (typeof TASK_PROPOSAL_OUTCOMES)[number];

/** Una proposta del rapporto con il suo esito. */
export interface TaskProposalResponse {
  id: string;
  /** Posizione nella risposta, da 1. */
  position: number;
  agentKey: AgentTaskAgentKey;
  title: string;
  description: string;
  reason: string;
  /** Riferimento indicato dal modello, così come l'ha scritto. */
  linkRef: string | null;
  /** Collegamento tradotto dal codice (solo con un riferimento noto). */
  link: { kind: TaskPlanningLinkKind; id: string } | null;
  outcome: TaskProposalOutcome;
  discardReason: TaskProposalDiscardReason | null;
  /** Compito nato dalla proposta (solo `created`). */
  agentTaskId: string | null;
  /** Compito padre, per una proposta di sotto-compito nell'aggiornamento di un compito del CEO (puntata 88). */
  parentTaskId: string | null;
  /** Il compito nato è stato aperto da una delega (uso ammesso): null se non è nato o se nessuna delega è stata valutata. */
  openedByDelegation: boolean | null;
  createdAt: string;
}

/**
 * Problemi del contenuto di una proposta (puntata 105), dati da chi chiama con le regole di `@iconweave/core`
 * (`taskProposalIssues`): riceve la proposta e le proposte precedenti della stessa risposta, per lo stesso agente, che
 * sono nate come compiti; restituisce i codici nell'ordine di `TASK_PROPOSAL_CONTENT_REASONS`.
 */
export type TaskProposalContentCheck = <P extends { agentKey: string; title: string; description: string; reason: string }>(
  proposal: P,
  earlierSameAgent: readonly P[],
) => readonly TaskProposalContentReason[];

/** Il primo problema del contenuto nell'ordine fisso, o null. */
export function firstContentReason(reasons: readonly TaskProposalContentReason[]): TaskProposalContentReason | null {
  return TASK_PROPOSAL_CONTENT_REASONS.find((reason) => reasons.includes(reason)) ?? null;
}

/**
 * Esito di ogni proposta, puro: con un errore grave nessun compito nasce (la proposta col riferimento sconosciuto lo dice,
 * le altre `CHECKS_FAILED`); senza, si scarta un doppione, poi una proposta con un problema del contenuto (`contentIssues`:
 * `OWNER_ONLY_ACTION`, `REDACTED_TEXT`, `SIMILAR_TASK`, in quest'ordine), poi un agente non attivo; le altre passano
 * nell'ordine finché il tetto lo permette (`remainingToday`), poi `CAP_REACHED`. Una proposta scartata non consuma il tetto.
 */
export function planTaskProposals(input: {
  proposals: readonly TaskPlanningProposal[];
  checks: TaskPlanningChecks;
  activeAgents: ReadonlySet<string>;
  remainingToday: number;
  contentIssues?: TaskProposalContentCheck;
}): ({ outcome: 'created' } | { outcome: 'discarded'; reason: TaskProposalDiscardReason })[] {
  let remaining = Math.max(0, input.remainingToday);
  const created: TaskPlanningProposal[] = [];
  return input.proposals.map((proposal, index) => {
    const position = index + 1;
    if (input.checks.unknownRefProposals.includes(position)) return { outcome: 'discarded', reason: 'UNKNOWN_REF' };
    if (!input.checks.passed) return { outcome: 'discarded', reason: 'CHECKS_FAILED' };
    if (input.checks.duplicateProposals.includes(position)) return { outcome: 'discarded', reason: 'DUPLICATE' };
    const content = input.contentIssues
      ? firstContentReason(input.contentIssues(proposal, created.filter((earlier) => earlier.agentKey === proposal.agentKey)))
      : null;
    if (content !== null) return { outcome: 'discarded', reason: content };
    if (!input.activeAgents.has(proposal.agentKey)) return { outcome: 'discarded', reason: 'AGENT_INACTIVE' };
    if (remaining <= 0) return { outcome: 'discarded', reason: 'CAP_REACHED' };
    remaining -= 1;
    created.push(proposal);
    return { outcome: 'created' };
  });
}
