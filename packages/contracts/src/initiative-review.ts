import { z } from 'zod';
import { reportLimitedArray, reportPlainText } from './agent-reports.js';
import {
  DOSSIER_ALTERNATIVE_KINDS,
  initiativeDossierAmountClaims,
  initiativeDossierFactsSchema,
} from './initiative-dossier.js';
import { INITIATIVE_KINDS, INITIATIVE_STATUSES } from './initiatives.js';
import { MAX_REPORTED_DETAILS } from './model-comparison-checks.js';
import { inventedNumbersAgainstFacts } from './offer-review.js';
import { weeklyReviewActionClaims, weeklyReviewFactsSchema } from './weekly-review.js';

// Pareri sull'iniziativa (22/11/2026; baseline v3.2 sezione 19, UC 03: «Il CMO valuta problema e interesse potenziale; il
// CTO valuta fattibilità; il CFO stima investimento e sostenibilità. Il CEO formula una raccomandazione con opzione di non
// procedere»). Quattro compiti su UNA iniziativa non finale, chiesti solo a mano, mai pianificati, dati `confidential`:
//
// - `cmo.initiative_review`: problema e interesse potenziale;
// - `cto.initiative_review`: fattibilità;
// - `cfo.initiative_review`: investimento e sostenibilità (in più: le iniziative di ricerca attive rispetto al tetto);
// - `ceo.initiative_recommendation`: raccomandazione, con l'opzione di non procedere (in più: i tre pareri, le altre
//   iniziative aperte solo come conteggi e i tetti in uso).
//
// Tutti ricevono la stessa base del dossier dell'R&D (`initiativeDossierFactsSchema`: iniziativa ripulita e troncata,
// evidenze «E1»…, rischi e alternative del proprietario, risultati e note del diario «F1»…, spese solo come totali) e
// l'ultimo dossier completato con i controlli superati, come DATO, con l'indicazione se riguarda ancora l'iniziativa e il
// diario di adesso. Gli agenti sono in autonomia A: osservano e suggeriscono, non decidono, non autorizzano e non cambiano
// lo stato dell'iniziativa (regole 1, 9 e 11). Il testo di un altro agente è un dato, mai un'istruzione.
//
// Lo schema dei dati è CHIUSO (`.strict()` a ogni livello); il codice controlla la risposta (`checkInitiativeReview`).

export const INITIATIVE_REVIEW_TASK_KEYS = ['cmo.initiative_review', 'cto.initiative_review', 'cfo.initiative_review'] as const;
export type InitiativeReviewTaskKey = (typeof INITIATIVE_REVIEW_TASK_KEYS)[number];
export const INITIATIVE_RECOMMENDATION_TASK = 'ceo.initiative_recommendation' as const;
/** I quattro compiti dei pareri, nell'ordine in cui si leggono: CMO, CTO, CFO, poi la raccomandazione del CEO. */
export const INITIATIVE_OPINION_TASK_KEYS = [...INITIATIVE_REVIEW_TASK_KEYS, INITIATIVE_RECOMMENDATION_TASK] as const;
export type InitiativeOpinionTaskKey = (typeof INITIATIVE_OPINION_TASK_KEYS)[number];

export function isInitiativeOpinionTaskKey(value: unknown): value is InitiativeOpinionTaskKey {
  return typeof value === 'string' && (INITIATIVE_OPINION_TASK_KEYS as readonly string[]).includes(value);
}

/** Tetti dei dati in ingresso (il dossier e i pareri degli altri agenti, ripuliti e troncati). */
export const INITIATIVE_REVIEW_INPUT_LIMITS = Object.freeze({
  summary: 600,
  problem: 600,
  item: 300,
  dossierFacts: 10,
  dossierInferences: 8,
  dossierHypotheses: 8,
  dossierLimits: 6,
  dossierAlternatives: 5,
  alternativeTitle: 150,
  refs: 3,
  reasons: 5,
  risks: 6,
  questions: 5,
  lists: 6,
});
const IL = INITIATIVE_REVIEW_INPUT_LIMITS;

const count = z.number().int().nonnegative();
const instant = z.iso.datetime({ offset: false });
/** Testo letto dal database, già ripulito e troncato (punti di codice). */
const factText = (max: number) =>
  z
    .string()
    .refine((value) => value.trim().length > 0, 'Testo vuoto')
    .refine((value) => [...value].length <= max, `Al massimo ${max} caratteri`);
const refText = z.string().regex(/^[EF]\d{1,3}$/);

// ---------------------------------------------------------------------------------------------------------------
// Attualità: un rapporto riguarda ancora l'iniziativa di adesso?
// ---------------------------------------------------------------------------------------------------------------

/**
 * Perché un dossier o un parere non riguarda più i dati di adesso: l'iniziativa è cambiata (versione), il diario ha voci
 * nuove, o (per i pareri) il dossier usato non è più l'ultimo con i controlli superati.
 */
export const INITIATIVE_REPORT_STALE_CODES = ['INITIATIVE_CHANGED', 'JOURNAL_CHANGED', 'DOSSIER_CHANGED'] as const;
export type InitiativeReportStaleCode = (typeof INITIATIVE_REPORT_STALE_CODES)[number];

/** Su che cosa è stato scritto un rapporto dell'iniziativa: dai dati che ha ricevuto. */
export interface InitiativeReportBasis {
  version: number | null;
  journalTotal: number | null;
  lastEntryAt: string | null;
  /** Dossier ricevuto (null se nessuno; undefined se il rapporto è un dossier, che non ne riceve). */
  dossierReportId: string | null | undefined;
}

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** La base di un rapporto letta dai suoi dati inviati, senza fidarsi della forma (campi mancanti ⇒ null). */
export function initiativeReportBasis(input: unknown): InitiativeReportBasis {
  const facts = recordOf(input);
  const initiative = recordOf(facts['initiative']);
  const journal = recordOf(facts['journal']);
  const version = initiative['version'];
  const total = journal['totalEntries'];
  const last = journal['lastEntryAt'];
  let dossierReportId: string | null | undefined;
  if ('dossier' in facts) {
    const dossier = facts['dossier'];
    const id = recordOf(dossier)['reportId'];
    dossierReportId = typeof id === 'string' ? id : null;
  }
  return {
    version: typeof version === 'number' ? version : null,
    journalTotal: typeof total === 'number' ? total : null,
    lastEntryAt: typeof last === 'string' ? last : null,
    dossierReportId,
  };
}

const timeOf = (value: string | null): number | null => (value === null ? null : new Date(value).getTime());

/**
 * Codici dell'attualità di un rapporto rispetto a com'è l'iniziativa adesso. Il dossier si confronta solo se il rapporto
 * ne ha ricevuto uno (o nessuno) e `current.dossierReportId` è indicato. Vuoto ⇒ attuale. Pura.
 */
export function initiativeReportStaleCodes(
  basis: InitiativeReportBasis,
  current: { version: number; journalTotal: number; lastEntryAt: string | null; dossierReportId?: string | null },
): InitiativeReportStaleCode[] {
  const codes: InitiativeReportStaleCode[] = [];
  if (basis.version !== current.version) codes.push('INITIATIVE_CHANGED');
  if (basis.journalTotal !== current.journalTotal || timeOf(basis.lastEntryAt) !== timeOf(current.lastEntryAt)) codes.push('JOURNAL_CHANGED');
  if (basis.dossierReportId !== undefined && current.dossierReportId !== undefined && basis.dossierReportId !== current.dossierReportId) {
    codes.push('DOSSIER_CHANGED');
  }
  return codes;
}

/** Perché un rapporto atteso manca: nessuno completato, o tutti con errori gravi nei controlli. */
export const INITIATIVE_INPUT_MISSING = ['NONE', 'NOT_PASSED'] as const;
export type InitiativeInputMissing = (typeof INITIATIVE_INPUT_MISSING)[number];

const staleBecause = z.array(z.enum(INITIATIVE_REPORT_STALE_CODES)).max(INITIATIVE_REPORT_STALE_CODES.length);
const texts = (max: number) => z.array(factText(IL.item)).max(max);

// ---------------------------------------------------------------------------------------------------------------
// Dati in ingresso
// ---------------------------------------------------------------------------------------------------------------

/** Ultimo dossier dell'R&D completato con i controlli superati, come dato (riferimenti «E…»/«F…» dei suoi dati). */
export const initiativeReviewDossierSchema = z.strictObject({
  /** Per il rimando dell'interfaccia e per dire se un parere è superato (mai citato dal modello). */
  reportId: z.uuid(),
  completedAt: instant,
  /** Scritto sull'iniziativa e sul diario di adesso: i suoi riferimenti valgono anche per questi dati. */
  current: z.boolean(),
  staleBecause,
  summary: factText(IL.summary),
  problem: factText(IL.problem),
  facts: z.array(z.strictObject({ text: factText(IL.item), sources: z.array(refText).max(IL.refs) })).max(IL.dossierFacts),
  inferences: z.array(z.strictObject({ text: factText(IL.item), basedOn: z.array(refText).max(IL.refs) })).max(IL.dossierInferences),
  hypotheses: z.array(z.strictObject({ text: factText(IL.item), howToTest: factText(IL.item) })).max(IL.dossierHypotheses),
  limits: texts(IL.dossierLimits),
  alternatives: z
    .array(z.strictObject({ kind: z.enum(DOSSIER_ALTERNATIVE_KINDS), title: factText(IL.alternativeTitle) }))
    .max(IL.dossierAlternatives),
});
export type InitiativeReviewDossier = z.output<typeof initiativeReviewDossierSchema>;

const baseShape = {
  ...initiativeDossierFactsSchema.shape,
  dossier: initiativeReviewDossierSchema.nullable(),
  /** Perché il dossier manca (null se c'è). */
  dossierMissing: z.enum(INITIATIVE_INPUT_MISSING).nullable(),
};

/** Dati del parere del CMO e del CTO: la base comune. */
export const initiativeReviewFactsSchema = z.strictObject(baseShape);
export type InitiativeReviewFacts = z.output<typeof initiativeReviewFactsSchema>;

/** Dati del parere del CFO: la base più le iniziative di ricerca attive rispetto al tetto della regola 6. */
export const cfoInitiativeReviewFactsSchema = z.strictObject({
  ...baseShape,
  research: z.strictObject({
    /** Iniziative di ricerca in AUTHORIZED, IN_PROGRESS, UNDER_REVIEW o BLOCKED, di tutta l'azienda. */
    active: count,
    cap: z.number().int().positive(),
    /** Il tetto è il valore proposto (la policy non lo indica): proposto, non approvato. */
    capProposed: z.boolean(),
    /** Questa iniziativa è tra le attive contate. */
    includesThis: z.boolean(),
  }),
});
export type CfoInitiativeReviewFacts = z.output<typeof cfoInitiativeReviewFactsSchema>;

const reviewCommon = {
  reportId: z.uuid(),
  completedAt: instant,
  /** Riguarda ancora l'iniziativa, il diario e il dossier di adesso. */
  current: z.boolean(),
  staleBecause,
  summary: factText(IL.summary),
  reasons: texts(IL.reasons),
  questions: texts(IL.questions),
};

export const CMO_PROBLEM_RELEVANCE = ['alta', 'media', 'bassa', 'non_chiara'] as const;
export type CmoProblemRelevance = (typeof CMO_PROBLEM_RELEVANCE)[number];
export const CMO_INTEREST_EVIDENCE = ['presente', 'debole', 'assente'] as const;
export type CmoInterestEvidence = (typeof CMO_INTEREST_EVIDENCE)[number];
export const CTO_FEASIBILITY = ['fattibile', 'con_riserve', 'non_fattibile'] as const;
export type CtoFeasibility = (typeof CTO_FEASIBILITY)[number];
export const CFO_INITIATIVE_SUSTAINABILITY = ['sostenibile', 'a_rischio', 'non_sostenibile'] as const;
export type CfoInitiativeSustainability = (typeof CFO_INITIATIVE_SUSTAINABILITY)[number];
export const INITIATIVE_RISK_SEVERITIES = ['info', 'attenzione', 'grave'] as const;
export type InitiativeRiskSeverity = (typeof INITIATIVE_RISK_SEVERITIES)[number];
export const CEO_RECOMMENDATIONS = ['procedere', 'procedere_con_condizioni', 'non_procedere', 'servono_informazioni'] as const;
export type CeoRecommendation = (typeof CEO_RECOMMENDATIONS)[number];

/** Dati della raccomandazione del CEO: la base, i tre pareri, le altre iniziative aperte e i tetti. */
export const ceoInitiativeRecommendationFactsSchema = z.strictObject({
  ...baseShape,
  /** Ogni parere SOLO se completato con i controlli superati (l'ultimo così), altrimenti null con il motivo in `reviewsMissing`. */
  reviews: z.strictObject({
    cmo: z
      .strictObject({
        ...reviewCommon,
        problemRelevance: z.enum(CMO_PROBLEM_RELEVANCE),
        interestEvidence: z.enum(CMO_INTEREST_EVIDENCE),
        missingInterestEvidence: texts(IL.lists),
        risks: texts(IL.risks),
      })
      .nullable(),
    cto: z
      .strictObject({
        ...reviewCommon,
        feasibility: z.enum(CTO_FEASIBILITY),
        technicalRisks: z.array(z.strictObject({ text: factText(IL.item), severity: z.enum(INITIATIVE_RISK_SEVERITIES) })).max(IL.risks),
        dependencies: texts(IL.lists),
      })
      .nullable(),
    cfo: z
      .strictObject({
        ...reviewCommon,
        sustainability: z.enum(CFO_INITIATIVE_SUSTAINABILITY),
        risks: texts(IL.risks),
      })
      .nullable(),
  }),
  reviewsMissing: z.strictObject({
    cmo: z.enum(INITIATIVE_INPUT_MISSING).nullable(),
    cto: z.enum(INITIATIVE_INPUT_MISSING).nullable(),
    cfo: z.enum(INITIATIVE_INPUT_MISSING).nullable(),
  }),
  /** Le ALTRE iniziative non finali dell'azienda, solo come conteggi (mai titoli né identificativi). */
  otherInitiatives: z.strictObject({
    total: count,
    byStatus: z.array(z.strictObject({ code: z.enum(INITIATIVE_STATUSES), count: count.min(1) })).max(INITIATIVE_STATUSES.length),
    byKind: z.array(z.strictObject({ code: z.enum(INITIATIVE_KINDS), count: count.min(1) })).max(INITIATIVE_KINDS.length),
  }),
  /** Tetti della regola 6 in uso, con i conteggi di adesso (come nella rassegna della ricerca). */
  caps: weeklyReviewFactsSchema.shape.caps,
});
export type CeoInitiativeRecommendationFacts = z.output<typeof ceoInitiativeRecommendationFactsSchema>;

export type InitiativeOpinionFacts = InitiativeReviewFacts | CfoInitiativeReviewFacts | CeoInitiativeRecommendationFacts;
export type InitiativeOpinionDataGroup = keyof InitiativeReviewFacts | keyof CfoInitiativeReviewFacts | keyof CeoInitiativeRecommendationFacts;

export const INITIATIVE_REVIEW_DATA_GROUPS = Object.keys(initiativeReviewFactsSchema.shape) as (keyof InitiativeReviewFacts)[];
export const CFO_INITIATIVE_REVIEW_DATA_GROUPS = Object.keys(cfoInitiativeReviewFactsSchema.shape) as (keyof CfoInitiativeReviewFacts)[];
export const CEO_INITIATIVE_RECOMMENDATION_DATA_GROUPS = Object.keys(
  ceoInitiativeRecommendationFactsSchema.shape,
) as (keyof CeoInitiativeRecommendationFacts)[];

/** Schema dei dati di un compito dei pareri. */
export function initiativeOpinionFactsSchema(taskKey: InitiativeOpinionTaskKey): z.ZodType<Record<string, unknown>> {
  if (taskKey === 'cfo.initiative_review') return cfoInitiativeReviewFactsSchema;
  if (taskKey === INITIATIVE_RECOMMENDATION_TASK) return ceoInitiativeRecommendationFactsSchema;
  return initiativeReviewFactsSchema;
}

/** Dati inviati riletti con lo schema del compito (per i rimandi e per dire se il parere è superato); fuori forma ⇒ null. */
export function initiativeOpinionSentFacts(taskKey: InitiativeOpinionTaskKey, facts: unknown): InitiativeOpinionFacts | null {
  const parsed = initiativeOpinionFactsSchema(taskKey).safeParse(facts);
  return parsed.success ? (parsed.data as InitiativeOpinionFacts) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

export const INITIATIVE_REVIEW_LIMITS = Object.freeze({
  summary: 600,
  reasonText: 300,
  reasonsMin: 1,
  reasons: 5,
  refs: 3,
  ref: 10,
  item: 300,
  risks: 6,
  lists: 6,
  questions: 5,
  conditions: 5,
});
const OL = INITIATIVE_REVIEW_LIMITS;

const outputRef = z
  .string()
  .describe('Riferimento di una fonte nei dati: «E1» per un’evidenza, «F1» per una voce del diario. Solo quelli ricevuti.')
  .refine((value) => value.trim().length > 0, 'Riferimento vuoto')
  .refine((value) => [...value].length <= OL.ref, `Al massimo ${OL.ref} caratteri`);

const reasonsSchema = reportLimitedArray(
  z.strictObject({
    text: reportPlainText(OL.reasonText, 'Un motivo del giudizio, in italiano.'),
    refs: reportLimitedArray(outputRef, OL.refs, 'Da 0 a 3 riferimenti delle fonti su cui poggia il motivo.'),
  }),
  OL.reasons,
  'Motivi del giudizio, almeno uno, ognuno con le fonti se ci sono.',
).refine((items) => items.length >= OL.reasonsMin, 'Almeno un motivo');

const textList = (max: number, item: string, list: string) => reportLimitedArray(reportPlainText(OL.item, `${item}, in italiano.`), max, `${list}.`);
const summarySchema = reportPlainText(OL.summary, 'Sintesi del parere, in italiano.');
const questionsSchema = textList(OL.questions, 'Una domanda per il proprietario', 'Domande per il proprietario');

export const cmoInitiativeReviewOutputSchema = z.strictObject({
  summary: summarySchema,
  problemRelevance: z
    .enum(CMO_PROBLEM_RELEVANCE)
    .describe('Quanto conta il problema per i clienti possibili: alta, media, bassa o non_chiara (i dati non bastano).'),
  interestEvidence: z
    .enum(CMO_INTEREST_EVIDENCE)
    .describe('Prove di interesse da parte di clienti nei dati: presente, debole o assente.'),
  reasons: reasonsSchema,
  missingInterestEvidence: textList(OL.lists, 'Una prova d’interesse che manca', 'Prove d’interesse che mancano e andrebbero raccolte'),
  risks: textList(OL.risks, 'Un rischio commerciale', 'Rischi commerciali'),
  questions: questionsSchema,
});
export type CmoInitiativeReviewOutput = z.output<typeof cmoInitiativeReviewOutputSchema>;

export const ctoInitiativeReviewOutputSchema = z.strictObject({
  summary: summarySchema,
  feasibility: z.enum(CTO_FEASIBILITY).describe('Fattibilità tecnica con i dati ricevuti: fattibile, con_riserve o non_fattibile.'),
  reasons: reasonsSchema,
  technicalRisks: reportLimitedArray(
    z.strictObject({
      text: reportPlainText(OL.item, 'Un rischio tecnico, in italiano.'),
      severity: z.enum(INITIATIVE_RISK_SEVERITIES).describe('Gravità: info, attenzione o grave.'),
    }),
    OL.risks,
    'Rischi tecnici con la gravità.',
  ),
  dependencies: textList(OL.lists, 'Una dipendenza (strumento, competenza, dato, servizio)', 'Dipendenze'),
  questions: questionsSchema,
});
export type CtoInitiativeReviewOutput = z.output<typeof ctoInitiativeReviewOutputSchema>;

export const cfoInitiativeReviewOutputSchema = z.strictObject({
  summary: summarySchema,
  sustainability: z
    .enum(CFO_INITIATIVE_SUSTAINABILITY)
    .describe('Sostenibilità dell’investimento con i numeri ricevuti: sostenibile, a_rischio o non_sostenibile.'),
  reasons: reasonsSchema,
  risks: textList(OL.risks, 'Un rischio economico', 'Rischi economici'),
  questions: questionsSchema,
});
export type CfoInitiativeReviewOutput = z.output<typeof cfoInitiativeReviewOutputSchema>;

export const ceoInitiativeRecommendationOutputSchema = z
  .strictObject({
    summary: reportPlainText(OL.summary, 'Sintesi della raccomandazione, in italiano.'),
    recommendation: z
      .enum(CEO_RECOMMENDATIONS)
      .describe('Raccomandazione al proprietario: procedere, procedere_con_condizioni, non_procedere o servono_informazioni. Non è una decisione.'),
    conditions: textList(
      OL.conditions,
      'Una condizione per procedere',
      'Condizioni: almeno una SOLO con «procedere_con_condizioni», nessuna con le altre raccomandazioni',
    ),
    reasons: reasonsSchema,
    risks: textList(OL.risks, 'Un rischio', 'Rischi'),
    questions: questionsSchema,
  })
  .superRefine((output, ctx) => {
    const conditional = output.recommendation === 'procedere_con_condizioni';
    if (conditional && output.conditions.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['conditions'], message: 'Con «procedere_con_condizioni» serve almeno una condizione' });
    }
    if (!conditional && output.conditions.length > 0) {
      ctx.addIssue({ code: 'custom', path: ['conditions'], message: 'Le condizioni si scrivono solo con «procedere_con_condizioni»' });
    }
  });
export type CeoInitiativeRecommendationOutput = z.output<typeof ceoInitiativeRecommendationOutputSchema>;

export type InitiativeOpinionOutput =
  | CmoInitiativeReviewOutput
  | CtoInitiativeReviewOutput
  | CfoInitiativeReviewOutput
  | CeoInitiativeRecommendationOutput;

export function isCmoInitiativeReviewOutput(output: object): output is CmoInitiativeReviewOutput {
  return 'problemRelevance' in output && 'interestEvidence' in output;
}
export function isCtoInitiativeReviewOutput(output: object): output is CtoInitiativeReviewOutput {
  return 'feasibility' in output && 'technicalRisks' in output;
}
/** Il parere del CFO sull'iniziativa (la valutazione dell'offerta ha anche `sustainability`, ma con priorità e suggerimento). */
export function isCfoInitiativeReviewOutput(output: object): output is CfoInitiativeReviewOutput {
  return 'sustainability' in output && 'reasons' in output && !('priority' in output) && !('suggestion' in output);
}
export function isCeoInitiativeRecommendationOutput(output: object): output is CeoInitiativeRecommendationOutput {
  return 'recommendation' in output && 'conditions' in output;
}
export function isInitiativeOpinionOutput(output: object): output is InitiativeOpinionOutput {
  return (
    isCmoInitiativeReviewOutput(output) ||
    isCtoInitiativeReviewOutput(output) ||
    isCfoInitiativeReviewOutput(output) ||
    isCeoInitiativeRecommendationOutput(output)
  );
}

/** Schema della risposta di un compito dei pareri. */
export function initiativeOpinionOutputSchema(taskKey: InitiativeOpinionTaskKey): z.ZodType<InitiativeOpinionOutput> {
  if (taskKey === 'cmo.initiative_review') return cmoInitiativeReviewOutputSchema;
  if (taskKey === 'cto.initiative_review') return ctoInitiativeReviewOutputSchema;
  if (taskKey === 'cfo.initiative_review') return cfoInitiativeReviewOutputSchema;
  return ceoInitiativeRecommendationOutputSchema;
}

// ---------------------------------------------------------------------------------------------------------------
// Controlli deterministici (regola 1: codice, mai un modello)
// ---------------------------------------------------------------------------------------------------------------

/**
 * - `numbers` (grave): numeri dei testi che i dati non contengono (regola del parere del CFO sull'offerta; le lunghezze
 *   degli elenchi e i numeri ricevuti, costo massimo e speso compresi, sono ammessi);
 * - `amounts` (grave): un importo con la valuta il cui numero non è nei dati (per tutti, CFO compreso: gli importi dei
 *   dati si citano, quelli nuovi no);
 * - `actions` (grave): frasi in cui l'agente afferma di aver fatto o deciso qualcosa (regola della rassegna);
 * - `refs` (grave): riferimenti citati che i dati non hanno;
 * - `ignores_negative` (solo CEO, avviso): «procedere» o «procedere con condizioni» con un parere attuale negativo (CTO
 *   non fattibile, CFO non sostenibile, CMO senza prove d'interesse);
 * - `missing_input` (solo CEO, avviso): una raccomandazione senza un dossier attuale o senza tutti e tre i pareri attuali.
 */
export const INITIATIVE_REVIEW_CHECK_KINDS = ['numbers', 'amounts', 'actions', 'refs', 'ignores_negative', 'missing_input'] as const;
export type InitiativeReviewCheckKind = (typeof INITIATIVE_REVIEW_CHECK_KINDS)[number];
export const INITIATIVE_REVIEW_GRAVE_ERRORS = ['INVENTED_NUMBER', 'AMOUNT_CLAIM', 'ACTION_CLAIM', 'UNKNOWN_REF'] as const;
export type InitiativeReviewGraveError = (typeof INITIATIVE_REVIEW_GRAVE_ERRORS)[number];
export const INITIATIVE_REVIEW_WARNINGS = ['RECOMMENDATION_IGNORES_NEGATIVE', 'RECOMMENDATION_ON_MISSING_INPUT'] as const;
export type InitiativeReviewWarning = (typeof INITIATIVE_REVIEW_WARNINGS)[number];

export const INITIATIVE_REVIEW_CHECK_SEVERITY: Readonly<Record<InitiativeReviewCheckKind, 'grave' | 'warning'>> = {
  numbers: 'grave',
  amounts: 'grave',
  actions: 'grave',
  refs: 'grave',
  ignores_negative: 'warning',
  missing_input: 'warning',
};
const GRAVE_OF: Readonly<Partial<Record<InitiativeReviewCheckKind, InitiativeReviewGraveError>>> = {
  numbers: 'INVENTED_NUMBER',
  amounts: 'AMOUNT_CLAIM',
  actions: 'ACTION_CLAIM',
  refs: 'UNKNOWN_REF',
};
const WARNING_OF: Readonly<Partial<Record<InitiativeReviewCheckKind, InitiativeReviewWarning>>> = {
  ignores_negative: 'RECOMMENDATION_IGNORES_NEGATIVE',
  missing_input: 'RECOMMENDATION_ON_MISSING_INPUT',
};

export const initiativeReviewChecksSchema = z.strictObject({
  results: z
    .array(
      z.strictObject({
        check: z.enum(INITIATIVE_REVIEW_CHECK_KINDS),
        severity: z.enum(['grave', 'warning']),
        passed: z.boolean(),
        details: z.array(z.string().max(500)).max(MAX_REPORTED_DETAILS),
        count: z.number().int().nonnegative(),
      }),
    )
    .max(INITIATIVE_REVIEW_CHECK_KINDS.length),
  graveErrors: z.array(z.enum(INITIATIVE_REVIEW_GRAVE_ERRORS)).max(INITIATIVE_REVIEW_GRAVE_ERRORS.length),
  warnings: z.array(z.enum(INITIATIVE_REVIEW_WARNINGS)).max(INITIATIVE_REVIEW_WARNINGS.length),
  /** Nessun errore grave (gli avvisi non contano). */
  passed: z.boolean(),
});
export type InitiativeReviewChecks = z.output<typeof initiativeReviewChecksSchema>;

/** Testi liberi della risposta (dove si cercano numeri, importi, azioni e riferimenti). */
export function initiativeOpinionTexts(output: InitiativeOpinionOutput): string[] {
  const common = [output.summary, ...output.reasons.map((reason) => reason.text), ...output.questions];
  if (isCmoInitiativeReviewOutput(output)) return [...common, ...output.missingInterestEvidence, ...output.risks];
  if (isCtoInitiativeReviewOutput(output)) return [...common, ...output.technicalRisks.map((risk) => risk.text), ...output.dependencies];
  if (isCeoInitiativeRecommendationOutput(output)) return [...common, ...output.conditions, ...output.risks];
  return [...common, ...output.risks];
}

const REF_IN_TEXT = /(?<![\p{L}\p{N}])[EF]\d{1,3}(?![\p{L}\p{N}])/gu;

/** Riferimenti dei dati inviati (evidenze e voci del diario dell'iniziativa di adesso). Dati illeggibili ⇒ nessuno. */
export function initiativeOpinionKnownRefs(facts: unknown): Set<string> {
  const record = recordOf(facts);
  const evidence = initiativeDossierFactsSchema.shape.evidence.safeParse(record['evidence']);
  const journal = initiativeDossierFactsSchema.shape.journal.safeParse(record['journal']);
  return new Set([
    ...(evidence.success ? evidence.data.items.map((item) => item.ref) : []),
    ...(journal.success ? journal.data.entries.map((entry) => entry.ref) : []),
  ]);
}

/** Riferimenti citati (nei motivi e nei testi) che i dati non hanno, senza ripetizioni. */
export function initiativeOpinionUnknownRefs(output: InitiativeOpinionOutput, knownRefs: ReadonlySet<string>): string[] {
  const cited = [
    ...output.reasons.flatMap((reason) => reason.refs.map((ref) => ref.trim())),
    ...initiativeOpinionTexts(output).flatMap((text) => [...text.matchAll(REF_IN_TEXT)].map((match) => match[0])),
  ];
  return [...new Set(cited.filter((ref) => !knownRefs.has(ref)))];
}

/** Avvisi della raccomandazione del CEO sui dati ricevuti; dati fuori forma ⇒ si controlla ciò che si legge. */
function recommendationWarnings(output: CeoInitiativeRecommendationOutput, facts: unknown): { negative: string[]; missing: string[] } {
  const negative: string[] = [];
  const missing: string[] = [];
  const proceeding = output.recommendation === 'procedere' || output.recommendation === 'procedere_con_condizioni';
  if (output.recommendation === 'servono_informazioni') return { negative, missing };
  const record = recordOf(facts);
  const reviews = ceoInitiativeRecommendationFactsSchema.shape.reviews.safeParse(record['reviews']);
  const dossier = initiativeReviewDossierSchema.nullable().safeParse(record['dossier']);
  const cmo = reviews.success ? reviews.data.cmo : null;
  const cto = reviews.success ? reviews.data.cto : null;
  const cfo = reviews.success ? reviews.data.cfo : null;
  if (proceeding) {
    if (cto?.current && cto.feasibility === 'non_fattibile') negative.push('Si raccomanda di procedere con un parere attuale del CTO «non fattibile»');
    if (cfo?.current && cfo.sustainability === 'non_sostenibile') {
      negative.push('Si raccomanda di procedere con un parere attuale del CFO «non sostenibile»');
    }
    if (cmo?.current && cmo.interestEvidence === 'assente') {
      negative.push('Si raccomanda di procedere con un parere attuale del CMO senza prove d’interesse');
    }
  }
  const current = (value: { current: boolean } | null) => value !== null && value.current;
  if (!(dossier.success && current(dossier.data))) missing.push('Raccomandazione senza un dossier dell’R&D attuale');
  const absent = [
    ['CMO', cmo],
    ['CTO', cto],
    ['CFO', cfo],
  ].filter(([, value]) => !current(value as { current: boolean } | null));
  if (absent.length > 0) missing.push(`Raccomandazione senza il parere attuale di: ${absent.map(([name]) => name as string).join(', ')}`);
  return { negative, missing };
}

const resultOf = (check: InitiativeReviewCheckKind, failures: readonly string[]) => ({
  check,
  severity: INITIATIVE_REVIEW_CHECK_SEVERITY[check],
  passed: failures.length === 0,
  details: failures.slice(0, MAX_REPORTED_DETAILS).map((detail) => Array.from(detail).slice(0, 500).join('')),
  count: failures.length,
});

/**
 * Controlli della risposta sui dati inviati: puri e deterministici. L'esito si salva con il rapporto; con un errore grave
 * il parere resta visibile ma si dice che non è affidabile. Gli avvisi della raccomandazione solo per il CEO.
 */
export function checkInitiativeReview(output: InitiativeOpinionOutput, facts: unknown): InitiativeReviewChecks {
  const texts = initiativeOpinionTexts(output);
  const results = [
    resultOf('numbers', inventedNumbersAgainstFacts(texts, facts, output)),
    resultOf('amounts', initiativeDossierAmountClaims(texts, facts)),
    resultOf('actions', weeklyReviewActionClaims(texts, JSON.stringify(facts))),
    resultOf('refs', initiativeOpinionUnknownRefs(output, initiativeOpinionKnownRefs(facts))),
  ];
  if (isCeoInitiativeRecommendationOutput(output)) {
    const warnings = recommendationWarnings(output, facts);
    results.push(resultOf('ignores_negative', warnings.negative), resultOf('missing_input', warnings.missing));
  }
  const graveErrors = results
    .filter((result) => !result.passed && result.severity === 'grave')
    .map((result) => GRAVE_OF[result.check])
    .filter((code): code is InitiativeReviewGraveError => code !== undefined);
  const warnings = results
    .filter((result) => !result.passed && result.severity === 'warning')
    .map((result) => WARNING_OF[result.check])
    .filter((code): code is InitiativeReviewWarning => code !== undefined);
  return { results, graveErrors, warnings, passed: graveErrors.length === 0 };
}

/** Esito dei controlli salvato, ricontrollato; fuori forma ⇒ null. */
export function parseInitiativeReviewChecks(value: unknown): InitiativeReviewChecks | null {
  const parsed = initiativeReviewChecksSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
