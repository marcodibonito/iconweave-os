import type { z } from 'zod';
import {
  type AgentReportChecks,
  type AgentReportOutput,
  type AgentReportTaskKey,
  isAgentReportTaskKey,
  SYSTEM_REPORT_DATA_GROUPS,
  systemReportFactsSchema,
  systemReportOutputSchema,
  type SystemReportOutput,
  type SystemReportSeverity,
} from './agent-reports.js';
import { BRIEFING_DATA_GROUPS, briefingFactsSchema, briefingReportSchema, type BriefingReportOutput } from './briefing-report.js';
import {
  isLeadQualificationOutput,
  LEAD_QUALIFICATION_DATA_GROUPS,
  leadQualificationFactsSchema,
  leadQualificationOutputSchema,
  type LeadQualificationReportOutput,
  parseLeadQualificationChecks,
} from './lead-qualification.js';
import {
  isMailTriageOutput,
  MAIL_TRIAGE_DATA_GROUPS,
  mailTriageFactsSchema,
  mailTriageOutputSchema,
  type MailTriageReportOutput,
  parseMailTriageChecks,
} from './mail-triage.js';
import {
  isOfferDraftOutput,
  OFFER_DRAFT_DATA_GROUPS,
  offerDraftFactsSchema,
  offerDraftOutputSchema,
  type OfferDraftReportOutput,
  parseOfferDraftChecks,
} from './offer-draft.js';
import {
  isOfferEstimateOutput,
  OFFER_ESTIMATE_DATA_GROUPS,
  offerEstimateFactsSchema,
  offerEstimateOutputSchema,
  type OfferEstimateReportOutput,
  parseOfferEstimateChecks,
} from './offer-estimate.js';
import {
  isOfferReviewOutput,
  OFFER_REVIEW_DATA_GROUPS,
  offerReviewFactsSchema,
  offerReviewOutputSchema,
  type OfferReviewReportOutput,
  parseOfferReviewChecks,
} from './offer-review.js';
import {
  isOfferAssessmentOutput,
  OFFER_ASSESSMENT_DATA_GROUPS,
  offerAssessmentFactsSchema,
  offerAssessmentOutputSchema,
  type OfferAssessmentReportOutput,
  parseOfferAssessmentChecks,
} from './offer-assessment.js';
import {
  EVENING_REPORT_DATA_GROUPS,
  eveningReportFactsSchema,
  eveningReportOutputSchema,
  type EveningReportOutput,
  isEveningReportOutput,
  parseEveningReportChecks,
} from './evening-report.js';
import {
  CFO_COMMENTARY_DATA_GROUPS,
  cfoCommentaryFactsSchema,
  cfoCommentaryOutputSchema,
  type CfoCommentaryOutput,
  isCfoCommentaryOutput,
  parseCfoCommentaryChecks,
} from './cfo-commentary.js';
import {
  isWeeklyReviewOutput,
  parseWeeklyReviewChecks,
  WEEKLY_REVIEW_DATA_GROUPS,
  weeklyReviewFactsSchema,
  weeklyReviewOutputSchema,
  type WeeklyReviewOutput,
} from './weekly-review.js';
import {
  TASK_PLANNING_DATA_GROUPS,
  isTaskPlanningOutput,
  parseTaskPlanningChecks,
  taskPlanningFactsSchema,
  taskPlanningOutputSchema,
  type TaskPlanningOutput,
} from './task-planning.js';
import {
  INITIATIVE_DOSSIER_DATA_GROUPS,
  initiativeDossierFactsSchema,
  initiativeDossierOutputSchema,
  isInitiativeDossierOutput,
  parseInitiativeDossierChecks,
  type InitiativeDossierOutput,
} from './initiative-dossier.js';
import {
  CEO_INITIATIVE_RECOMMENDATION_DATA_GROUPS,
  CFO_INITIATIVE_REVIEW_DATA_GROUPS,
  ceoInitiativeRecommendationFactsSchema,
  ceoInitiativeRecommendationOutputSchema,
  type CeoInitiativeRecommendationOutput,
  cfoInitiativeReviewFactsSchema,
  cfoInitiativeReviewOutputSchema,
  type CfoInitiativeReviewOutput,
  cmoInitiativeReviewOutputSchema,
  type CmoInitiativeReviewOutput,
  ctoInitiativeReviewOutputSchema,
  type CtoInitiativeReviewOutput,
  INITIATIVE_REVIEW_DATA_GROUPS,
  initiativeReviewFactsSchema,
  isInitiativeOpinionOutput,
  isInitiativeOpinionTaskKey,
  type InitiativeOpinionOutput,
  parseInitiativeReviewChecks,
} from './initiative-review.js';
import {
  AGENT_TASK_UPDATE_DATA_GROUPS,
  agentTaskUpdateFactsSchema,
  agentTaskUpdateOutputSchema,
  type AgentTaskUpdateOutput,
  agentTaskUpdateStoredOutputSchema,
  isAgentTaskUpdateOutput,
  isAgentTaskUpdateTaskKey,
  parseAgentTaskUpdateChecks,
} from './agent-tasks.js';

// Registro dei compiti di rapporto: per ognuno lo schema chiuso dei dati inviati, lo schema della risposta e i gruppi
// di dati. Database, worker, API e interfaccia scelgono da qui invece di condizioni sparse sul compito. Le istruzioni
// fisse e la lettura dei dati stanno nel worker e nel database, registrate per lo stesso compito.

export interface AgentReportTaskSpec<Output extends AgentReportOutput = AgentReportOutput> {
  factsSchema: z.ZodType<Record<string, unknown>>;
  outputSchema: z.ZodType<Output>;
  /** Schema per rileggere le risposte salvate, se diverso (risposte scritte prima di un campo nuovo). */
  storedOutputSchema?: z.ZodType<Output>;
  dataGroups: readonly string[];
  /**
   * Byte UTF-8 massimi della richiesta (istruzioni, dati e schema della risposta): il worker non manda richieste più
   * grandi (`INPUT_TOO_LARGE`), così la stima massima del costo nella verifica preliminare vale davvero.
   */
  maxInputBytes: number;
  /** Token d'uscita massimi chiesti al modello (`maxTokens`). */
  maxOutputTokens: number;
}

/** Dimensione massima della richiesta di un rapporto: 64 KiB, molto sopra i dati di oggi (soli numeri e codici). */
export const AGENT_REPORT_MAX_INPUT_BYTES = 65_536;
/** Messaggi di una richiesta di rapporto: uno, con i dati (base della stima massima dei token d'ingresso). */
export const AGENT_REPORT_MESSAGE_COUNT = 1;
/** Token d'uscita di un rapporto. */
export const AGENT_REPORT_MAX_OUTPUT_TOKENS = 4096;
/**
 * Token d'uscita dello smistamento di un candidato: la risposta è breve (etichetta, sicurezza, motivo di 500 caratteri,
 * motivo di scarto di 300), quindi un tetto più basso, che abbassa il costo massimo prenotato per candidato (un lotto ne
 * prenota fino a venti); resta un margine per il ragionamento dei modelli che lo contano nell'uscita.
 */
export const MAIL_TRIAGE_MAX_OUTPUT_TOKENS = 2048;

/** Aggiornamento su un compito: stessa forma per i cinque agenti (migrazione 0060). */
const TASK_UPDATE_SPEC: AgentReportTaskSpec<AgentTaskUpdateOutput> = {
  factsSchema: agentTaskUpdateFactsSchema,
  outputSchema: agentTaskUpdateOutputSchema,
  storedOutputSchema: agentTaskUpdateStoredOutputSchema,
  dataGroups: AGENT_TASK_UPDATE_DATA_GROUPS,
  maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
  maxOutputTokens: AGENT_REPORT_MAX_OUTPUT_TOKENS,
};

export const AGENT_REPORT_TASKS: {
  readonly 'cto.system_report': AgentReportTaskSpec<SystemReportOutput>;
  readonly 'ceo.briefing': AgentReportTaskSpec<BriefingReportOutput>;
  readonly 'cmo.lead_qualification': AgentReportTaskSpec<LeadQualificationReportOutput>;
  readonly 'cmo.mail_triage': AgentReportTaskSpec<MailTriageReportOutput>;
  readonly 'cmo.offer_draft': AgentReportTaskSpec<OfferDraftReportOutput>;
  readonly 'cto.offer_estimate': AgentReportTaskSpec<OfferEstimateReportOutput>;
  readonly 'cfo.offer_review': AgentReportTaskSpec<OfferReviewReportOutput>;
  readonly 'ceo.offer_assessment': AgentReportTaskSpec<OfferAssessmentReportOutput>;
  readonly 'ceo.evening_report': AgentReportTaskSpec<EveningReportOutput>;
  readonly 'cfo.commentary': AgentReportTaskSpec<CfoCommentaryOutput>;
  readonly 'rnd.weekly_review': AgentReportTaskSpec<WeeklyReviewOutput>;
  readonly 'rnd.initiative_dossier': AgentReportTaskSpec<InitiativeDossierOutput>;
  readonly 'cmo.initiative_review': AgentReportTaskSpec<CmoInitiativeReviewOutput>;
  readonly 'cto.initiative_review': AgentReportTaskSpec<CtoInitiativeReviewOutput>;
  readonly 'cfo.initiative_review': AgentReportTaskSpec<CfoInitiativeReviewOutput>;
  readonly 'ceo.initiative_recommendation': AgentReportTaskSpec<CeoInitiativeRecommendationOutput>;
  readonly 'ceo.task_update': AgentReportTaskSpec<AgentTaskUpdateOutput>;
  readonly 'cfo.task_update': AgentReportTaskSpec<AgentTaskUpdateOutput>;
  readonly 'cmo.task_update': AgentReportTaskSpec<AgentTaskUpdateOutput>;
  readonly 'cto.task_update': AgentReportTaskSpec<AgentTaskUpdateOutput>;
  readonly 'rnd.task_update': AgentReportTaskSpec<AgentTaskUpdateOutput>;
  readonly 'ceo.task_planning': AgentReportTaskSpec<TaskPlanningOutput>;
} = {
  'cto.system_report': {
    factsSchema: systemReportFactsSchema,
    outputSchema: systemReportOutputSchema,
    dataGroups: SYSTEM_REPORT_DATA_GROUPS,
    maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
    maxOutputTokens: AGENT_REPORT_MAX_OUTPUT_TOKENS,
  },
  'ceo.briefing': {
    factsSchema: briefingFactsSchema,
    outputSchema: briefingReportSchema,
    dataGroups: BRIEFING_DATA_GROUPS,
    maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
    maxOutputTokens: AGENT_REPORT_MAX_OUTPUT_TOKENS,
  },
  'cmo.lead_qualification': {
    factsSchema: leadQualificationFactsSchema,
    outputSchema: leadQualificationOutputSchema,
    dataGroups: LEAD_QUALIFICATION_DATA_GROUPS,
    maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
    maxOutputTokens: AGENT_REPORT_MAX_OUTPUT_TOKENS,
  },
  'cmo.mail_triage': {
    factsSchema: mailTriageFactsSchema,
    outputSchema: mailTriageOutputSchema,
    dataGroups: MAIL_TRIAGE_DATA_GROUPS,
    maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
    maxOutputTokens: MAIL_TRIAGE_MAX_OUTPUT_TOKENS,
  },
  'cmo.offer_draft': {
    factsSchema: offerDraftFactsSchema,
    outputSchema: offerDraftOutputSchema,
    dataGroups: OFFER_DRAFT_DATA_GROUPS,
    maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
    maxOutputTokens: AGENT_REPORT_MAX_OUTPUT_TOKENS,
  },
  'cto.offer_estimate': {
    factsSchema: offerEstimateFactsSchema,
    outputSchema: offerEstimateOutputSchema,
    dataGroups: OFFER_ESTIMATE_DATA_GROUPS,
    maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
    maxOutputTokens: AGENT_REPORT_MAX_OUTPUT_TOKENS,
  },
  'cfo.offer_review': {
    factsSchema: offerReviewFactsSchema,
    outputSchema: offerReviewOutputSchema,
    dataGroups: OFFER_REVIEW_DATA_GROUPS,
    maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
    maxOutputTokens: AGENT_REPORT_MAX_OUTPUT_TOKENS,
  },
  'ceo.offer_assessment': {
    factsSchema: offerAssessmentFactsSchema,
    outputSchema: offerAssessmentOutputSchema,
    dataGroups: OFFER_ASSESSMENT_DATA_GROUPS,
    maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
    maxOutputTokens: AGENT_REPORT_MAX_OUTPUT_TOKENS,
  },
  'ceo.evening_report': {
    factsSchema: eveningReportFactsSchema,
    outputSchema: eveningReportOutputSchema,
    dataGroups: EVENING_REPORT_DATA_GROUPS,
    maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
    maxOutputTokens: AGENT_REPORT_MAX_OUTPUT_TOKENS,
  },
  'cfo.commentary': {
    factsSchema: cfoCommentaryFactsSchema,
    outputSchema: cfoCommentaryOutputSchema,
    dataGroups: CFO_COMMENTARY_DATA_GROUPS,
    maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
    maxOutputTokens: AGENT_REPORT_MAX_OUTPUT_TOKENS,
  },
  'rnd.weekly_review': {
    factsSchema: weeklyReviewFactsSchema,
    outputSchema: weeklyReviewOutputSchema,
    dataGroups: WEEKLY_REVIEW_DATA_GROUPS,
    maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
    maxOutputTokens: AGENT_REPORT_MAX_OUTPUT_TOKENS,
  },
  'rnd.initiative_dossier': {
    factsSchema: initiativeDossierFactsSchema,
    outputSchema: initiativeDossierOutputSchema,
    dataGroups: INITIATIVE_DOSSIER_DATA_GROUPS,
    maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
    maxOutputTokens: AGENT_REPORT_MAX_OUTPUT_TOKENS,
  },
  'cmo.initiative_review': {
    factsSchema: initiativeReviewFactsSchema,
    outputSchema: cmoInitiativeReviewOutputSchema,
    dataGroups: INITIATIVE_REVIEW_DATA_GROUPS,
    maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
    maxOutputTokens: AGENT_REPORT_MAX_OUTPUT_TOKENS,
  },
  'cto.initiative_review': {
    factsSchema: initiativeReviewFactsSchema,
    outputSchema: ctoInitiativeReviewOutputSchema,
    dataGroups: INITIATIVE_REVIEW_DATA_GROUPS,
    maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
    maxOutputTokens: AGENT_REPORT_MAX_OUTPUT_TOKENS,
  },
  'cfo.initiative_review': {
    factsSchema: cfoInitiativeReviewFactsSchema,
    outputSchema: cfoInitiativeReviewOutputSchema,
    dataGroups: CFO_INITIATIVE_REVIEW_DATA_GROUPS,
    maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
    maxOutputTokens: AGENT_REPORT_MAX_OUTPUT_TOKENS,
  },
  'ceo.initiative_recommendation': {
    factsSchema: ceoInitiativeRecommendationFactsSchema,
    outputSchema: ceoInitiativeRecommendationOutputSchema,
    dataGroups: CEO_INITIATIVE_RECOMMENDATION_DATA_GROUPS,
    maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
    maxOutputTokens: AGENT_REPORT_MAX_OUTPUT_TOKENS,
  },
  'ceo.task_update': TASK_UPDATE_SPEC,
  'cfo.task_update': TASK_UPDATE_SPEC,
  'cmo.task_update': TASK_UPDATE_SPEC,
  'cto.task_update': TASK_UPDATE_SPEC,
  'rnd.task_update': TASK_UPDATE_SPEC,
  // Proposte di compito del CEO (puntata 62, Prompt 2): senza soggetto, pianificabile.
  'ceo.task_planning': {
    factsSchema: taskPlanningFactsSchema,
    outputSchema: taskPlanningOutputSchema,
    dataGroups: TASK_PLANNING_DATA_GROUPS,
    maxInputBytes: AGENT_REPORT_MAX_INPUT_BYTES,
    maxOutputTokens: AGENT_REPORT_MAX_OUTPUT_TOKENS,
  },
};

export function agentReportTask(taskKey: AgentReportTaskKey): AgentReportTaskSpec {
  return AGENT_REPORT_TASKS[taskKey];
}

/** Rapporto salvato, ricontrollato con lo schema del suo compito: compito sconosciuto o fuori forma ⇒ null. */
export function parseAgentReportOutput(taskKey: string, value: unknown): AgentReportOutput | null {
  if (!isAgentReportTaskKey(taskKey)) return null;
  const spec: AgentReportTaskSpec = AGENT_REPORT_TASKS[taskKey];
  const parsed = (spec.storedOutputSchema ?? spec.outputSchema).safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Gravità delle osservazioni del commento del CFO, nelle parole delle osservazioni degli altri rapporti. */
const COMMENTARY_SEVERITY: Readonly<Record<CfoCommentaryOutput['observations'][number]['severity'], SystemReportSeverity>> = {
  info: 'info',
  attenzione: 'warning',
  grave: 'critical',
};

export function isBriefingOutput(output: AgentReportOutput): output is BriefingReportOutput {
  return 'priorities' in output;
}

/**
 * I compiti con un soggetto (qualificazione, smistamento, bozza d'offerta del CMO, stima del CTO, parere del CFO, valutazione del CEO): niente
 * stato né osservazioni contate come quelle del rapporto tecnico (i rilievi del parere hanno gravità proprie).
 */
function isSubjectOutput(
  output: AgentReportOutput,
): output is LeadQualificationReportOutput | MailTriageReportOutput | OfferDraftReportOutput | OfferEstimateReportOutput | OfferReviewReportOutput | OfferAssessmentReportOutput | InitiativeDossierOutput | InitiativeOpinionOutput | AgentTaskUpdateOutput {
  return (
    isAgentTaskUpdateOutput(output) ||
    isInitiativeDossierOutput(output) ||
    isInitiativeOpinionOutput(output) ||
    isLeadQualificationOutput(output) ||
    isMailTriageOutput(output) ||
    isOfferDraftOutput(output) ||
    isOfferEstimateOutput(output) ||
    isOfferReviewOutput(output) ||
    isOfferAssessmentOutput(output)
  );
}

/** Stato scritto nel rapporto (ok, attention, critical); qualificazione, smistamento, bozza d'offerta e stima non ne hanno. */
export function reportLevelOf(output: AgentReportOutput): SystemReportOutput['status'] | null {
  return isSubjectOutput(output) ? null : output.status;
}

/**
 * Esito dei controlli deterministici salvato con il rapporto, ricontrollato con lo schema del suo compito; compito senza
 * controlli, o fuori forma ⇒ null.
 */
export function parseAgentReportChecks(taskKey: string, value: unknown): AgentReportChecks | null {
  if (taskKey === 'cmo.lead_qualification') return parseLeadQualificationChecks(value);
  if (taskKey === 'cmo.mail_triage') return parseMailTriageChecks(value);
  if (taskKey === 'cmo.offer_draft') return parseOfferDraftChecks(value);
  if (taskKey === 'cto.offer_estimate') return parseOfferEstimateChecks(value);
  if (taskKey === 'cfo.offer_review') return parseOfferReviewChecks(value);
  if (taskKey === 'ceo.offer_assessment') return parseOfferAssessmentChecks(value);
  if (taskKey === 'ceo.evening_report') return parseEveningReportChecks(value);
  if (taskKey === 'cfo.commentary') return parseCfoCommentaryChecks(value);
  if (taskKey === 'rnd.weekly_review') return parseWeeklyReviewChecks(value);
  if (taskKey === 'rnd.initiative_dossier') return parseInitiativeDossierChecks(value);
  if (isInitiativeOpinionTaskKey(taskKey)) return parseInitiativeReviewChecks(value);
  if (isAgentTaskUpdateTaskKey(taskKey)) return parseAgentTaskUpdateChecks(value);
  if (taskKey === 'ceo.task_planning') return parseTaskPlanningChecks(value);
  return null;
}

/**
 * Osservazioni di un rapporto (punti da guardare nel briefing, ciò che resta aperto nel rapporto della sera), per gravità; la qualificazione di un lead non ha
 * osservazioni con gravità (ha rischi, che non si contano così).
 */
export function reportObservations(output: AgentReportOutput): ReadonlyArray<{ severity: SystemReportSeverity }> {
  if (isSubjectOutput(output)) return [];
  if (isTaskPlanningOutput(output)) return [];
  if (isEveningReportOutput(output)) return output.stillOpen;
  if (isCfoCommentaryOutput(output)) return output.observations.map((item) => ({ severity: COMMENTARY_SEVERITY[item.severity] }));
  if (isWeeklyReviewOutput(output)) {
    return output.initiatives.flatMap((item) => item.risks.map((risk) => ({ severity: COMMENTARY_SEVERITY[risk.severity] })));
  }
  return isBriefingOutput(output) ? output.watchItems : output.findings;
}
