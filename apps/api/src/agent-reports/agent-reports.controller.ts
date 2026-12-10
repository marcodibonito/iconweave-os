import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  type AgentCostQuery,
  agentCostQuerySchema,
  type AgentCostResponse,
  type AgentReportCreateRequest,
  agentReportCreateSchema,
  type AgentReportListItem,
  type AgentReportListQuery,
  agentReportListQuerySchema,
  type AgentReportPreflightQuery,
  agentReportPreflightQuerySchema,
  type AgentReportPreflightResponse,
  type AgentReportResponse,
  type AgentReportResumeRequest,
  agentReportResumeSchema,
  type AgentReportResumeResponse,
  type AgentReportSchedulePreviewQuery,
  agentReportSchedulePreviewQuerySchema,
  type AgentReportSchedulePreviewResponse,
  type AgentReportScheduleResponse,
  type AgentReportSchedulesResponse,
  type AgentReportScheduleUpdate,
  agentReportScheduleUpdateSchema,
  agentReportVerdictUpdateSchema,
  type CeoClaimReviewListQuery,
  ceoClaimReviewListQuerySchema,
  type CeoClaimReviewListResponse,
  type CeoClaimReviewResponse,
  type ListResponse,
  type MailTriageBatchPreflightResponse,
  type MailTriageBatchRequest,
  type MailTriageBatchResponse,
  mailTriageBatchSchema,
  type ManualBaselinesResponse,
  type ManualBaselineState,
  manualBaselineUpdateSchema,
  type ManualBaselineVersionResponse,
  type ManualBaselineVersionsQuery,
  manualBaselineVersionsQuerySchema,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { parseBody } from '../models/model-view.js';
import { AgentCostService } from './agent-cost.service.js';
import { AgentReportSchedulesService } from './agent-report-schedules.service.js';
import { AgentReportsService } from './agent-reports.service.js';
import { ClaimReviewsService } from './claim-reviews.service.js';

/**
 * Rapporti degli agenti (briefing del mattino del CEO, rapporto tecnico del CTO, qualificazione di un lead e smistamento
 * della posta del CMO), riservati
 * al proprietario; l'azienda viene dalla sessione.
 * La richiesta accoda soltanto: il modello lo chiama il worker. Nessun `DELETE`: un rapporto non si cancella.
 */
@Controller('agent-reports')
@UseGuards(OwnerSessionGuard)
export class AgentReportsController {
  constructor(
    @Inject(AgentReportsService) private readonly reports: AgentReportsService,
    @Inject(AgentReportSchedulesService) private readonly schedules: AgentReportSchedulesService,
    @Inject(AgentCostService) private readonly costs: AgentCostService,
    @Inject(ClaimReviewsService) private readonly claimReviews: ClaimReviewsService,
  ) {}

  /** Chiede un rapporto: riga `queued` e lavoro accodato nella stessa transazione. */
  @Post()
  @HttpCode(202)
  request(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: agentReportCreateSchema }) body: AgentReportCreateRequest,
  ): Promise<AgentReportResponse> {
    return this.reports.request(owner, body);
  }

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: agentReportListQuerySchema }) query: AgentReportListQuery,
  ): Promise<ListResponse<AgentReportListItem>> {
    return this.reports.list(owner, query);
  }

  /** Prima di chiederlo: voce, regione, ammissione, strada, arresto, rapporto in corso, gruppi di dati. */
  @Get('preflight')
  preflight(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: agentReportPreflightQuerySchema }) query: AgentReportPreflightQuery,
  ): Promise<AgentReportPreflightResponse> {
    return this.reports.preflight(owner, query.taskKey, {
      leadId: query.leadId,
      mailCandidateId: query.mailCandidateId,
      opportunityId: query.opportunityId,
      initiativeId: query.initiativeId,
      agentTaskId: query.agentTaskId,
      year: query.year,
    });
  }

  /**
   * Lotto dello smistamento della posta: un rapporto per ogni candidato in attesa senza smistamento completato né in
   * corso, dal più recente, al più `MAIL_TRIAGE_BATCH_MAX`, nella stessa transazione con i lavori. Accoda soltanto.
   */
  @Post('mail-triage/batch')
  @HttpCode(202)
  requestMailTriageBatch(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: mailTriageBatchSchema }) _body: MailTriageBatchRequest,
  ): Promise<MailTriageBatchResponse> {
    return this.reports.requestMailTriageBatch(owner);
  }

  /** Prima del lotto: modello, regione, quanti partirebbero e quanti no, costo massimo per candidato e in tutto, ostacoli. */
  @Get('mail-triage/batch/preflight')
  mailTriageBatchPreflight(@CurrentOwner() owner: OwnerContext): Promise<MailTriageBatchPreflightResponse> {
    return this.reports.mailTriageBatchPreflight(owner);
  }

  /** Pianificazione per compito: stato, ora, giorni, prossima esecuzione, stima del mese, ultimo turno. */
  @Get('schedules')
  listSchedules(@CurrentOwner() owner: OwnerContext): Promise<AgentReportSchedulesResponse> {
    return this.schedules.list(owner);
  }

  /** Anteprima di ora e giorni non ancora salvati (per la conferma del modulo): nessuna scrittura. */
  @Get('schedules/:taskKey/preview')
  previewSchedule(
    @CurrentOwner() owner: OwnerContext,
    @Param('taskKey') taskKey: string,
    @Query({ schema: agentReportSchedulePreviewQuerySchema }) query: AgentReportSchedulePreviewQuery,
  ): Promise<AgentReportSchedulePreviewResponse> {
    return this.schedules.preview(owner, taskKey, query);
  }

  /** Versione nuova della pianificazione (sostituzione completa, `expectedVersion`), audit nella stessa transazione. */
  @Put('schedules/:taskKey')
  updateSchedule(
    @CurrentOwner() owner: OwnerContext,
    @Param('taskKey') taskKey: string,
    @Body({ schema: agentReportScheduleUpdateSchema }) body: AgentReportScheduleUpdate,
  ): Promise<AgentReportScheduleResponse> {
    return this.schedules.update(owner, taskKey, body);
  }

  /** Indicatori di costo e di esito per compito e in tutto, del mese o dell'anno (fuso Europe/Rome): calcolati, mai salvati. */
  @Get('costs')
  agentCosts(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: agentCostQuerySchema }) query: AgentCostQuery,
  ): Promise<AgentCostResponse> {
    return this.costs.costs(owner, query);
  }

  /**
   * Riscontro dell'audit sui rapporti del CEO completati negli ultimi 30 giorni (puntata 79): discordanze aperte in cima,
   * filtro per esito, conteggi di tutta la finestra. Calcolato, mai salvato.
   */
  @Get('claim-reviews')
  listClaimReviews(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: ceoClaimReviewListQuerySchema }) query: CeoClaimReviewListQuery,
  ): Promise<CeoClaimReviewListResponse> {
    return this.claimReviews.list(owner, query);
  }

  /** Riferimento manuale in vigore per ogni compito (`current: null`, `version: 0` se non dichiarato). */
  @Get('manual-baselines')
  manualBaselines(@CurrentOwner() owner: OwnerContext): Promise<ManualBaselinesResponse> {
    return this.costs.baselines(owner);
  }

  /** Versione nuova del riferimento di un compito (`expectedVersion`), audit con il motivo nella stessa transazione. */
  @Put('manual-baselines/:taskKey')
  updateManualBaseline(
    @CurrentOwner() owner: OwnerContext,
    @Param('taskKey') taskKey: string,
    @Body() body: unknown,
  ): Promise<ManualBaselineState> {
    return this.costs.updateBaseline(owner, taskKey, parseBody(manualBaselineUpdateSchema, body));
  }

  @Get('manual-baselines/:taskKey/versions')
  manualBaselineVersions(
    @CurrentOwner() owner: OwnerContext,
    @Param('taskKey') taskKey: string,
    @Query({ schema: manualBaselineVersionsQuerySchema }) query: ManualBaselineVersionsQuery,
  ): Promise<ListResponse<ManualBaselineVersionResponse>> {
    return this.costs.baselineVersions(owner, taskKey, query);
  }

  /** Giudizio del proprietario su un rapporto completato (`expectedVersion`), audit nella stessa transazione; forma 400 col campo. */
  @Put(':id/verdict')
  verdict(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AgentReportResponse> {
    return this.costs.verdict(owner, id, parseBody(agentReportVerdictUpdateSchema, body));
  }

  /**
   * «Chiedi di nuovo» un rapporto interrotto (puntata 65): accoda un rapporto nuovo collegato a quello interrotto.
   * Non interrotto ⇒ 409 `AGENT_REPORT_NOT_INTERRUPTED`; già ripreso ⇒ 409 `AGENT_REPORT_ALREADY_RESUMED` con
   * `reportId`; uno dello stesso compito in corso ⇒ 409 `AGENT_REPORT_PENDING` con `reportId`; altra azienda ⇒ 404.
   */
  @Post(':id/resume')
  @HttpCode(202)
  resume(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: agentReportResumeSchema }) _body: AgentReportResumeRequest,
  ): Promise<AgentReportResumeResponse> {
    return this.reports.resume(owner, id);
  }

  /** Riscontro di un rapporto del CEO completato; altro agente ⇒ 422, non completato ⇒ 409, altra azienda ⇒ 404. */
  @Get(':id/claim-review')
  claimReview(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<CeoClaimReviewResponse> {
    return this.claimReviews.get(owner, id);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<AgentReportResponse> {
    return this.reports.get(owner, id);
  }
}
