import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import {
  type ListResponse,
  type OpportunityClose,
  opportunityCloseSchema,
  type OpportunityCreate,
  opportunityCreateSchema,
  type OpportunityDetailResponse,
  type OpportunityListQuery,
  type OpportunityMarginResponse,
  type OpportunityOutcomeResponse,
  type OpportunityOutcomeSummaryResponse,
  opportunityListQuerySchema,
  type OpportunityResponse,
  type OpportunityUpdate,
  opportunityUpdateSchema,
  type ProposalCreate,
  proposalCreateSchema,
  type ProposalResponse,
  type ProposalStatusChange,
  proposalStatusChangeSchema,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { OpportunitiesService } from './opportunities.service.js';
import { OpportunityMarginService } from './opportunity-margin.service.js';
import { OpportunityOutcomeService, parseOutcomeSummaryQuery } from './opportunity-outcome.service.js';

/** Trattative e offerte, riservate al proprietario. Nessuna cancellazione: si chiudono come vinte o perse. */
@Controller('opportunities')
@UseGuards(OwnerSessionGuard)
export class OpportunitiesController {
  constructor(
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(OpportunityMarginService) private readonly margins: OpportunityMarginService,
    @Inject(OpportunityOutcomeService) private readonly outcomes: OpportunityOutcomeService,
  ) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: opportunityListQuerySchema }) query: OpportunityListQuery,
  ): Promise<ListResponse<OpportunityResponse>> {
    return this.opportunities.list(owner, query);
  }

  @Post()
  create(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: opportunityCreateSchema }) body: OpportunityCreate,
  ): Promise<OpportunityResponse> {
    return this.opportunities.create(owner, body);
  }

  /**
   * Indicatori dell'anno (UC 01) sulle trattative chiuse nell'anno per data di chiusura a Roma; prima di `:id`.
   * Anno fuori da 2000–2099 o pagine non valide ⇒ 400 con `field`.
   */
  @Get('outcomes/summary')
  outcomeSummary(@CurrentOwner() owner: OwnerContext, @Query() query: unknown): Promise<OpportunityOutcomeSummaryResponse> {
    return this.outcomes.summary(owner, parseOutcomeSummaryQuery(query));
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<OpportunityDetailResponse> {
    return this.opportunities.get(owner, id);
  }

  /** Margine per versione dell'offerta, calcolato alla lettura dalla stima del CTO e dal costo interno (mai salvato). */
  @Get(':id/margin')
  margin(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<OpportunityMarginResponse> {
    return this.margins.margin(owner, id);
  }

  /** Consuntivo della trattativa: percorso, tempi, costi degli agenti, interventi, margine previsto (mai salvato). */
  @Get(':id/outcome')
  outcome(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<OpportunityOutcomeResponse> {
    return this.outcomes.outcome(owner, id);
  }

  @Patch(':id')
  update(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: opportunityUpdateSchema }) body: OpportunityUpdate,
  ): Promise<OpportunityResponse> {
    return this.opportunities.update(owner, id, body);
  }

  @Post(':id/close')
  @HttpCode(200)
  close(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: opportunityCloseSchema }) body: OpportunityClose,
  ): Promise<OpportunityResponse> {
    return this.opportunities.close(owner, id, body);
  }

  @Post(':id/proposals')
  addProposal(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: proposalCreateSchema }) body: ProposalCreate,
  ): Promise<ProposalResponse> {
    return this.opportunities.addProposal(owner, id, body);
  }

  @Patch(':id/proposals/:proposalId/status')
  setProposalStatus(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Param('proposalId') proposalId: string,
    @Body({ schema: proposalStatusChangeSchema }) body: ProposalStatusChange,
  ): Promise<ProposalResponse> {
    return this.opportunities.setProposalStatus(owner, id, proposalId, body);
  }
}
