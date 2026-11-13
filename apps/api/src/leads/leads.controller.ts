import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import {
  type LeadConvert,
  type LeadConvertResponse,
  leadConvertSchema,
  type LeadCreate,
  leadCreateSchema,
  type LeadDiscard,
  leadDiscardSchema,
  type LeadListQuery,
  leadListQuerySchema,
  type LeadResponse,
  type LeadUpdate,
  leadUpdateSchema,
  type ListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { LeadsService } from './leads.service.js';

/** Lead, riservati al proprietario. Nessuna cancellazione: un lead si scarta con il motivo o si converte. */
@Controller('leads')
@UseGuards(OwnerSessionGuard)
export class LeadsController {
  constructor(@Inject(LeadsService) private readonly leads: LeadsService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: leadListQuerySchema }) query: LeadListQuery,
  ): Promise<ListResponse<LeadResponse>> {
    return this.leads.list(owner, query);
  }

  @Post()
  create(@CurrentOwner() owner: OwnerContext, @Body({ schema: leadCreateSchema }) body: LeadCreate): Promise<LeadResponse> {
    return this.leads.create(owner, body);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<LeadResponse> {
    return this.leads.get(owner, id);
  }

  @Patch(':id')
  update(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: leadUpdateSchema }) body: LeadUpdate,
  ): Promise<LeadResponse> {
    return this.leads.update(owner, id, body);
  }

  @Post(':id/discard')
  @HttpCode(200)
  discard(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: leadDiscardSchema }) body: LeadDiscard,
  ): Promise<LeadResponse> {
    return this.leads.discard(owner, id, body);
  }

  @Post(':id/convert')
  @HttpCode(200)
  convert(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: leadConvertSchema }) body: LeadConvert,
  ): Promise<LeadConvertResponse> {
    return this.leads.convert(owner, id, body);
  }
}
