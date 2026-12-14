import {
  AGENT_REPORT_TASKS,
  type AgentReportOutput,
  type AgentReportTaskKey,
  type BriefingFacts,
  type CfoCommentaryFacts,
  type CfoCommentaryOutput,
  checkCfoCommentary,
  checkEveningReport,
  type EveningReportFacts,
  type EveningReportOutput,
  checkLeadQualification,
  checkMailTriage,
  checkOfferDraft,
  checkOfferEstimate,
  checkOfferAssessment,
  checkOfferReview,
  type LeadQualificationFacts,
  type LeadQualificationReportOutput,
  type MailTriageFacts,
  type MailTriageReportOutput,
  type OfferDraftFacts,
  type OfferDraftReportOutput,
  type OfferEstimateFacts,
  type OfferEstimateReportOutput,
  type OfferAssessmentFacts,
  type OfferAssessmentReportOutput,
  type OfferReviewFacts,
  type OfferReviewReportOutput,
  type SystemReportFacts,
  checkWeeklyReview,
  checkInitiativeDossier,
  checkInitiativeReview,
  type InitiativeOpinionFacts,
  type InitiativeOpinionOutput,
  type InitiativeOpinionTaskKey,
  type InitiativeDossierFacts,
  type InitiativeDossierOutput,
  type WeeklyReviewFacts,
  type WeeklyReviewOutput,
  type AgentTaskUpdateFacts,
  type AgentTaskUpdateOutput,
  type AgentTaskUpdateTaskKey,
  checkAgentTaskUpdate,
  parseAgentTaskUpdateChecks,
  checkTaskPlanning,
  parseTaskPlanningChecks,
  type TaskPlanningFacts,
  type TaskPlanningOutput,
} from '@iconweave/contracts';
import {
  type Database,
  readBriefingFacts,
  readCfoCommentaryFacts,
  readEveningReportFacts,
  readLeadQualificationFacts,
  readMailTriageFacts,
  readOfferDraftFacts,
  readOfferEstimateFacts,
  readOfferAssessmentFacts,
  readOfferReviewFacts,
  readSystemReportFacts,
  readWeeklyReviewFacts,
  readInitiativeDossierFacts,
  readInitiativeReviewFacts,
  readAgentTaskUpdateFacts,
  readTaskPlanningFacts,
  applyTaskProposals,
  applySubtaskProposals,
  recordAgentTaskNoteAnswersSafely,
  safeErrorLabel,
  type AgentReportRow,
  type AgentReportTransaction,
} from '@iconweave/database';
import { type ModelRequest, proposeAgentTaskEmailSafely, useTaskDelegation } from '@iconweave/integrations';
import { buildBriefingRequest } from './briefing.js';
import { buildCfoCommentaryRequest } from './cfo-commentary.js';
import { buildEveningReportRequest } from './evening-report.js';
import { buildLeadQualificationRequest } from './lead-qualification.js';
import { buildMailTriageRequest } from './mail-triage.js';
import { buildOfferDraftRequest } from './offer-draft.js';
import { buildOfferEstimateRequest } from './offer-estimate.js';
import { buildOfferAssessmentRequest } from './offer-assessment.js';
import { buildOfferReviewRequest } from './offer-review.js';
import { buildSystemReportRequest } from './system-report.js';
import { buildWeeklyReviewRequest } from './weekly-review.js';
import { buildInitiativeDossierRequest } from './initiative-dossier.js';
import { buildInitiativeReviewRequest } from './initiative-review.js';
import { buildTaskUpdateRequest } from './task-update.js';
import { buildTaskPlanningRequest } from './task-planning.js';

// Registro dei compiti di rapporto nel worker: per ogni compito la lettura dei dati (una transazione di sola lettura
// del database), lo schema chiuso che li ricontrolla, e la richiesta al modello (istruzioni fisse, dati, schema della
// risposta). Il runner sceglie da qui, senza condizioni sparse sul compito.

/** Lettura dei dati: l'azienda, l'istante e il soggetto del rapporto (lead, candidato della posta, trattativa o iniziativa, se c'è). */
export interface WorkerReportFactsInput {
  organizationId: string;
  now: Date;
  leadId: string | null;
  mailCandidateId: string | null;
  opportunityId: string | null;
  /** Iniziativa soggetto del dossier dell'R&D. */
  initiativeId: string | null;
  /** Anno del rapporto (solo il commento del CFO ai numeri del cruscotto). */
  periodYear: number | null;
  /** Compito soggetto dell'aggiornamento dell'agente (migrazione 0060). */
  agentTaskId: string | null;
  /**
   * Richiesta del rapporto: l'aggiornamento su un compito legge solo i messaggi del proprietario scritti prima (puntata
   * 87). Null se non nota (allora vale `now`).
   */
  requestedAt?: Date | null;
}

/** Il rapporto chiede un soggetto che non ha (riga incoerente): nulla parte verso il modello. */
export class ReportSubjectMissing extends Error {
  constructor() {
    super('Soggetto del rapporto assente');
    this.name = 'ReportSubjectMissing';
  }
}

export interface WorkerReportTask {
  /** Legge i dati dell'azienda (forma chiusa). */
  readFacts(db: Database, input: WorkerReportFactsInput): Promise<Record<string, unknown>>;
  /** Ricontrolla i dati con lo schema chiuso del compito: fuori forma ⇒ eccezione (`ZodError`). */
  checkFacts(facts: unknown): Record<string, unknown>;
  /** Richiesta al modello: istruzioni fisse, i dati, lo schema della risposta e i tetti. */
  buildRequest(facts: Record<string, unknown>): ModelRequest<AgentReportOutput>;
  /**
   * Controlli deterministici sulla risposta già validata (facoltativi): l'esito si salva con il rapporto completato
   * (`output_checks`) e si mostra; non cambia l'esito del rapporto.
   */
  checkOutput?(output: AgentReportOutput, facts: Record<string, unknown>): Record<string, unknown>;
  /**
   * Scritture nella stessa transazione che completa il rapporto (facoltative): le proposte di compito del CEO. Un errore
   * annulla anche la chiusura del rapporto.
   */
  onCompleted?(tx: AgentReportTransaction, context: WorkerReportCompletion): Promise<void>;
}

/** Il rapporto appena completato, con i dati inviati, la risposta e i controlli. */
export interface WorkerReportCompletion {
  organizationId: string;
  reportId: string;
  now: Date;
  facts: Record<string, unknown>;
  output: AgentReportOutput;
  outputChecks: Record<string, unknown> | null;
  /** La riga del rapporto appena completato (nella stessa transazione). */
  report: AgentReportRow;
  /** Avviso nel log, senza dati. */
  warn(message: string): void;
}

export const WORKER_REPORT_TASKS: Readonly<Record<AgentReportTaskKey, WorkerReportTask>> = {
  'cto.system_report': {
    readFacts: (db, input) => readSystemReportFacts(db, input),
    checkFacts: (facts) => AGENT_REPORT_TASKS['cto.system_report'].factsSchema.parse(facts),
    buildRequest: (facts) => buildSystemReportRequest(facts as SystemReportFacts),
  },
  'ceo.briefing': {
    readFacts: (db, input) => readBriefingFacts(db, input),
    checkFacts: (facts) => AGENT_REPORT_TASKS['ceo.briefing'].factsSchema.parse(facts),
    buildRequest: (facts) => buildBriefingRequest(facts as BriefingFacts),
  },
  'cmo.lead_qualification': {
    readFacts: async (db, { organizationId, now, leadId }) => {
      if (leadId === null) throw new ReportSubjectMissing();
      return readLeadQualificationFacts(db, { organizationId, now, leadId });
    },
    checkFacts: (facts) => AGENT_REPORT_TASKS['cmo.lead_qualification'].factsSchema.parse(facts),
    buildRequest: (facts) => buildLeadQualificationRequest(facts as LeadQualificationFacts),
    checkOutput: (output, facts) => ({ ...checkLeadQualification(output as LeadQualificationReportOutput, facts) }),
  },
  'cmo.mail_triage': {
    readFacts: async (db, { organizationId, now, mailCandidateId }) => {
      if (mailCandidateId === null) throw new ReportSubjectMissing();
      // Candidato sparito ⇒ `MailTriageSubjectMissing`; non più in attesa ⇒ `MailTriageSubjectNotPending` (il runner nega).
      return readMailTriageFacts(db, { organizationId, now, candidateId: mailCandidateId });
    },
    checkFacts: (facts) => AGENT_REPORT_TASKS['cmo.mail_triage'].factsSchema.parse(facts),
    buildRequest: (facts) => buildMailTriageRequest(facts as MailTriageFacts),
    checkOutput: (output, facts) => ({ ...checkMailTriage(output as MailTriageReportOutput, facts) }),
  },
  'cmo.offer_draft': {
    readFacts: async (db, { organizationId, now, opportunityId }) => {
      if (opportunityId === null) throw new ReportSubjectMissing();
      // Trattativa sparita ⇒ `OfferDraftSubjectMissing`; chiusa ⇒ `OfferDraftSubjectClosed`; listino vuoto o troppo
      // lungo ⇒ `OfferDraftCatalogEmpty`/`OfferDraftCatalogTooLarge` (il runner nega, senza chiamare il modello).
      return readOfferDraftFacts(db, { organizationId, now, opportunityId });
    },
    checkFacts: (facts) => AGENT_REPORT_TASKS['cmo.offer_draft'].factsSchema.parse(facts),
    buildRequest: (facts) => buildOfferDraftRequest(facts as OfferDraftFacts),
    checkOutput: (output, facts) => ({ ...checkOfferDraft(output as OfferDraftReportOutput, facts) }),
  },
  'cto.offer_estimate': {
    readFacts: async (db, { organizationId, now, opportunityId }) => {
      if (opportunityId === null) throw new ReportSubjectMissing();
      // Trattativa sparita ⇒ `OfferEstimateSubjectMissing`; chiusa ⇒ `OfferEstimateSubjectClosed` (il runner nega, senza
      // chiamare il modello).
      return readOfferEstimateFacts(db, { organizationId, now, opportunityId });
    },
    checkFacts: (facts) => AGENT_REPORT_TASKS['cto.offer_estimate'].factsSchema.parse(facts),
    buildRequest: (facts) => buildOfferEstimateRequest(facts as OfferEstimateFacts),
    checkOutput: (output, facts) => ({ ...checkOfferEstimate(output as OfferEstimateReportOutput, facts) }),
  },
  'cfo.offer_review': {
    readFacts: async (db, { organizationId, now, opportunityId }) => {
      if (opportunityId === null) throw new ReportSubjectMissing();
      // Trattativa sparita ⇒ `OfferReviewSubjectMissing`; chiusa ⇒ `OfferReviewSubjectClosed`; senza versioni o con il
      // margine dell'ultima non calcolato ⇒ `OfferReviewMarginNotAvailable` (il runner nega, senza chiamare il modello).
      return readOfferReviewFacts(db, { organizationId, now, opportunityId });
    },
    checkFacts: (facts) => AGENT_REPORT_TASKS['cfo.offer_review'].factsSchema.parse(facts),
    buildRequest: (facts) => buildOfferReviewRequest(facts as OfferReviewFacts),
    checkOutput: (output, facts) => ({ ...checkOfferReview(output as OfferReviewReportOutput, facts) }),
  },
  'ceo.offer_assessment': {
    readFacts: async (db, { organizationId, now, opportunityId }) => {
      if (opportunityId === null) throw new ReportSubjectMissing();
      // Gli stessi errori del parere del CFO (i dati ripartono dai suoi): trattativa sparita ⇒
      // `OfferReviewSubjectMissing`; chiusa ⇒ `OfferReviewSubjectClosed`; senza versioni o con il margine dell'ultima non
      // calcolato ⇒ `OfferReviewMarginNotAvailable` (il runner nega, senza chiamare il modello).
      return readOfferAssessmentFacts(db, { organizationId, now, opportunityId });
    },
    checkFacts: (facts) => AGENT_REPORT_TASKS['ceo.offer_assessment'].factsSchema.parse(facts),
    buildRequest: (facts) => buildOfferAssessmentRequest(facts as OfferAssessmentFacts),
    checkOutput: (output, facts) => ({ ...checkOfferAssessment(output as OfferAssessmentReportOutput, facts) }),
  },
  'ceo.evening_report': {
    readFacts: (db, input) => readEveningReportFacts(db, input),
    checkFacts: (facts) => AGENT_REPORT_TASKS['ceo.evening_report'].factsSchema.parse(facts),
    buildRequest: (facts) => buildEveningReportRequest(facts as EveningReportFacts),
    checkOutput: (output, facts) => ({ ...checkEveningReport(output as EveningReportOutput, facts) }),
  },
  'cfo.commentary': {
    readFacts: async (db, { organizationId, now, periodYear }) => {
      // Senza anno la riga è incoerente (il database lo vieta): nulla parte verso il modello.
      if (periodYear === null) throw new ReportSubjectMissing();
      return readCfoCommentaryFacts(db, { organizationId, now, year: periodYear });
    },
    checkFacts: (facts) => AGENT_REPORT_TASKS['cfo.commentary'].factsSchema.parse(facts),
    buildRequest: (facts) => buildCfoCommentaryRequest(facts as CfoCommentaryFacts),
    checkOutput: (output, facts) => ({ ...checkCfoCommentary(output as CfoCommentaryOutput, facts) }),
  },
  'ceo.task_planning': {
    // Il CODICE crea i compiti proposti, nella transazione che completa il rapporto, sotto il tetto giornaliero; con un
    // errore grave dei controlli nessun compito nasce (tutte le proposte si salvano scartate col motivo).
    readFacts: (db, { organizationId, now }) => readTaskPlanningFacts(db, { organizationId, now }),
    checkFacts: (facts) => AGENT_REPORT_TASKS['ceo.task_planning'].factsSchema.parse(facts),
    buildRequest: (facts) => buildTaskPlanningRequest(facts as TaskPlanningFacts),
    checkOutput: (output, facts) => ({ ...checkTaskPlanning(output as TaskPlanningOutput, facts) }),
    onCompleted: async (tx, context) => {
      const checks = parseTaskPlanningChecks(context.outputChecks);
      if (!checks) throw new Error('Controlli delle proposte non leggibili');
      await applyTaskProposals(
        tx,
        {
          organizationId: context.organizationId,
          reportId: context.reportId,
          now: context.now,
          facts: context.facts,
          output: context.output as TaskPlanningOutput,
          checks,
        },
        // Deleghe a gradi (puntata 80): il modello non sa che esistono; decide il codice, sui soli campi chiusi.
        {
          delegate: useTaskDelegation,
          onDelegationError: (label) =>
            context.warn(`Rapporto ${context.reportId}: deleghe non valutate (${label}), i compiti restano proposti`),
        },
      );
    },
  },
  'rnd.weekly_review': {
    // Senza iniziative della settimana (sparite dopo la richiesta) ⇒ `WeeklyReviewNothingToReview`: il runner nega con
    // `NOTHING_TO_REVIEW`, senza chiamare il modello.
    readFacts: (db, { organizationId, now }) => readWeeklyReviewFacts(db, { organizationId, now }),
    checkFacts: (facts) => AGENT_REPORT_TASKS['rnd.weekly_review'].factsSchema.parse(facts),
    buildRequest: (facts) => buildWeeklyReviewRequest(facts as WeeklyReviewFacts),
    checkOutput: (output, facts) => ({ ...checkWeeklyReview(output as WeeklyReviewOutput, facts) }),
  },
  'rnd.initiative_dossier': {
    // Iniziativa sparita ⇒ `InitiativeDossierSubjectMissing` (`SUBJECT_MISSING`); arrivata in uno stato finale dopo la
    // richiesta ⇒ `InitiativeDossierSubjectClosed`: il runner nega con `SUBJECT_CLOSED`, senza chiamare il modello.
    readFacts: async (db, { organizationId, now, initiativeId }) => {
      if (initiativeId === null) throw new ReportSubjectMissing();
      return readInitiativeDossierFacts(db, { organizationId, now, initiativeId });
    },
    checkFacts: (facts) => AGENT_REPORT_TASKS['rnd.initiative_dossier'].factsSchema.parse(facts),
    buildRequest: (facts) => buildInitiativeDossierRequest(facts as InitiativeDossierFacts),
    checkOutput: (output, facts) => ({ ...checkInitiativeDossier(output as InitiativeDossierOutput, facts) }),
  },
  'cmo.initiative_review': initiativeReviewTask('cmo.initiative_review'),
  'cto.initiative_review': initiativeReviewTask('cto.initiative_review'),
  'cfo.initiative_review': initiativeReviewTask('cfo.initiative_review'),
  'ceo.initiative_recommendation': initiativeReviewTask('ceo.initiative_recommendation'),
  'ceo.task_update': taskUpdateTask('ceo.task_update'),
  'cfo.task_update': taskUpdateTask('cfo.task_update'),
  'cmo.task_update': taskUpdateTask('cmo.task_update'),
  'cto.task_update': taskUpdateTask('cto.task_update'),
  'rnd.task_update': taskUpdateTask('rnd.task_update'),
};

/**
 * Aggiornamento dell'agente su un compito: stessa forma per i cinque agenti. Compito sparito ⇒ `AgentTaskSubjectMissing`
 * (`SUBJECT_MISSING`); concluso dopo la richiesta ⇒ `AgentTaskSubjectClosed` (`SUBJECT_CLOSED`); affidato nel frattempo a
 * un altro agente ⇒ `AgentTaskSubjectAgentMismatch` (`SUBJECT_AGENT_MISMATCH`): il runner nega senza chiamare il modello.
 */
function taskUpdateTask(taskKey: AgentTaskUpdateTaskKey): WorkerReportTask {
  const agentKey = taskKey.split('.')[0] as AgentTaskUpdateFacts['agentKey'];
  return {
    readFacts: async (db, { organizationId, now, agentTaskId, requestedAt }) => {
      if (agentTaskId === null) throw new ReportSubjectMissing();
      return readAgentTaskUpdateFacts(db, { organizationId, now, agentTaskId, agentKey, requestedAt: requestedAt ?? null }) as unknown as Promise<
        Record<string, unknown>
      >;
    },
    checkFacts: (facts) => AGENT_REPORT_TASKS[taskKey].factsSchema.parse(facts),
    buildRequest: (facts) => buildTaskUpdateRequest(taskKey, facts as AgentTaskUpdateFacts),
    checkOutput: (output, facts) => ({ ...checkAgentTaskUpdate(output as AgentTaskUpdateOutput, facts) }),
    // Email proposta dall'agente (puntata 85): richiesta di consenso o scarto col motivo, in un savepoint della transazione
    // che completa l'aggiornamento; un errore non annulla il completamento. Vale per gli aggiornamenti chiesti a mano e dal
    // battito. Nel log solo l'esito e il codice, mai il testo.
    onCompleted: async (tx, context) => {
      const { report } = context;
      if (report.agentTaskId === null) return;
      // Sotto-compiti proposti dal CEO (puntata 88), PRIMA dell'email: l'ordine dei lock della 0068 vuole il tetto delle
      // proposte prima del governo, che l'email prende. In un savepoint: un errore annulla solo questo passo (il rapporto
      // si completa, nessun figlio nasce). Il codice crea le proposte o le scarta col motivo; nessuno stato cambia; poi le
      // deleghe `task.open` di sempre. Nel log solo i conteggi, mai il testo.
      const proposedSubtasks = (context.output as AgentTaskUpdateOutput).proposedSubtasks ?? [];
      if (agentKey === 'ceo' && proposedSubtasks.length > 0) {
        const agentTaskId = report.agentTaskId;
        try {
          const saved = await tx.transaction((savepoint) =>
            applySubtaskProposals(
              savepoint,
              {
                organizationId: context.organizationId,
                reportId: report.id,
                now: context.now,
                parentTaskId: agentTaskId,
                proposals: proposedSubtasks,
                checksPassed: parseAgentTaskUpdateChecks(context.outputChecks)?.passed === true,
              },
              {
                delegate: useTaskDelegation,
                onDelegationError: (label) => context.warn(`Rapporto ${report.id}: deleghe non valutate (${label}), i sotto-compiti restano proposti`),
              },
            ),
          );
          const created = saved.filter((row) => row.outcome === 'created').length;
          context.warn(`Rapporto ${report.id}: sotto-compiti proposti ${created}, scartati ${saved.length - created}`);
        } catch (error) {
          context.warn(`Rapporto ${report.id}: sotto-compiti non scritti (${safeErrorLabel(error)})`);
        }
      }
      const result = await proposeAgentTaskEmailSafely(
        tx,
        {
          organizationId: context.organizationId,
          now: context.now,
          report: { id: report.id, agentTaskId: report.agentTaskId, agentKey, requestedBy: report.requestedBy },
          facts: context.facts,
          output: context.output,
          outputChecks: context.outputChecks,
        },
        (error) => context.warn(`Rapporto ${report.id}: email proposta non creata (${error instanceof Error ? error.name : 'errore'})`),
      );
      if (result?.outcome === 'created') {
        context.warn(`Rapporto ${report.id}: email proposta, in attesa del consenso${result.queued ? ' (in coda per il tetto giornaliero)' : ''}`);
      } else if (result) {
        context.warn(`Rapporto ${report.id}: email proposta scartata (${result.reasonCode})`);
      }
      // Risposte ai messaggi del proprietario (puntata 87): registrate in sola aggiunta, solo con i controlli superati e
      // solo per i messaggi inviati e ancora senza risposta, in un savepoint (un errore non annulla il completamento). Il
      // testo resta nel rapporto; nessuno stato del compito cambia, nessuna azione, nessuna notifica.
      const answers = await recordAgentTaskNoteAnswersSafely(
        tx,
        {
          organizationId: context.organizationId,
          now: context.now,
          report: { id: report.id, agentTaskId: report.agentTaskId },
          facts: context.facts,
          output: context.output,
          outputChecks: context.outputChecks,
        },
        (error) => context.warn(`Rapporto ${report.id}: risposte ai messaggi non registrate (${error instanceof Error ? error.name : 'errore'})`),
      );
      if (answers?.status === 'recorded' && answers.noteIds.length > 0) {
        context.warn(`Rapporto ${report.id}: risposte registrate su ${answers.noteIds.length} messaggi`);
      } else if (answers?.status === 'checks_failed') {
        context.warn(`Rapporto ${report.id}: risposte ai messaggi non registrate (controlli con errori gravi)`);
      }
    },
  };
}

/**
 * Pareri sull'iniziativa (CMO, CTO, CFO) e raccomandazione del CEO: stessa base del dossier e stessi errori (iniziativa
 * sparita ⇒ `InitiativeDossierSubjectMissing`, `SUBJECT_MISSING`; in uno stato finale dopo la richiesta ⇒
 * `InitiativeDossierSubjectClosed`: il runner nega con `SUBJECT_CLOSED`, senza chiamare il modello).
 */
function initiativeReviewTask(taskKey: InitiativeOpinionTaskKey): WorkerReportTask {
  return {
    readFacts: async (db, { organizationId, now, initiativeId }) => {
      if (initiativeId === null) throw new ReportSubjectMissing();
      return readInitiativeReviewFacts(db, { organizationId, now, initiativeId, taskKey });
    },
    checkFacts: (facts) => AGENT_REPORT_TASKS[taskKey].factsSchema.parse(facts),
    buildRequest: (facts) => buildInitiativeReviewRequest(taskKey, facts as InitiativeOpinionFacts),
    checkOutput: (output, facts) => ({ ...checkInitiativeReview(output as InitiativeOpinionOutput, facts) }),
  };
}
