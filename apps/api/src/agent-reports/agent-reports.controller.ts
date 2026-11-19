import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  type AgentReportCreateRequest,
  agentReportCreateSchema,
  type AgentReportListItem,
  type AgentReportListQuery,
  agentReportListQuerySchema,
  type AgentReportPreflightQuery,
  agentReportPreflightQuerySchema,
  type AgentReportPreflightResponse,
  type AgentReportResponse,
  type AgentReportSchedulePreviewQuery,
  agentReportSchedulePreviewQuerySchema,
  type AgentReportSchedulePreviewResponse,
  type AgentReportScheduleResponse,
  type AgentReportSchedulesResponse,
  type AgentReportScheduleUpdate,
  agentReportScheduleUpdateSchema,
  type ListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { AgentReportSchedulesService } from './agent-report-schedules.service.js';
import { AgentReportsService } from './agent-reports.service.js';

/**
 * Rapporti degli agenti (briefing del mattino del CEO, rapporto tecnico del CTO, qualificazione di un lead del CMO), riservati
 * al proprietario; l'azienda viene dalla sessione.
 * La richiesta accoda soltanto: il modello lo chiama il worker. Nessun `DELETE`: un rapporto non si cancella.
 */
@Controller('agent-reports')
@UseGuards(OwnerSessionGuard)
export class AgentReportsController {
  constructor(
    @Inject(AgentReportsService) private readonly reports: AgentReportsService,
    @Inject(AgentReportSchedulesService) private readonly schedules: AgentReportSchedulesService,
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
    return this.reports.preflight(owner, query.taskKey, query.leadId);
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

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<AgentReportResponse> {
    return this.reports.get(owner, id);
  }
}
