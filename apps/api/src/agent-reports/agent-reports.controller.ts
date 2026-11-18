import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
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
  type ListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { AgentReportsService } from './agent-reports.service.js';

/**
 * Rapporti degli agenti (briefing del mattino del CEO e rapporto tecnico del CTO), riservati al proprietario; l'azienda viene dalla sessione.
 * La richiesta accoda soltanto: il modello lo chiama il worker. Nessun `DELETE`: un rapporto non si cancella.
 */
@Controller('agent-reports')
@UseGuards(OwnerSessionGuard)
export class AgentReportsController {
  constructor(@Inject(AgentReportsService) private readonly reports: AgentReportsService) {}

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
    return this.reports.preflight(owner, query.taskKey);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<AgentReportResponse> {
    return this.reports.get(owner, id);
  }
}
