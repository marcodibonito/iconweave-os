import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import {
  type InitiativeCreateRequest,
  initiativeCreateSchema,
  type InitiativeDetailResponse,
  type InitiativeListQuery,
  initiativeListQuerySchema,
  type InitiativeListResponse,
  type InitiativeSummaryResponse,
  type InitiativeTransitionRequest,
  initiativeTransitionSchema,
  type InitiativeUpdateRequest,
  initiativeUpdateSchema,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { InitiativesService } from './initiatives.service.js';

/** Registro delle iniziative, riservato al proprietario. Nessuna cancellazione: si annulla con un motivo. */
@Controller('initiatives')
@UseGuards(OwnerSessionGuard)
export class InitiativesController {
  constructor(@Inject(InitiativesService) private readonly initiatives: InitiativesService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: initiativeListQuerySchema }) query: InitiativeListQuery,
  ): Promise<InitiativeListResponse> {
    return this.initiatives.list(owner, query);
  }

  @Get('summary')
  summary(@CurrentOwner() owner: OwnerContext): Promise<InitiativeSummaryResponse> {
    return this.initiatives.summary(owner);
  }

  @Post()
  create(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: initiativeCreateSchema }) body: InitiativeCreateRequest,
  ): Promise<InitiativeDetailResponse> {
    return this.initiatives.create(owner, body);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<InitiativeDetailResponse> {
    return this.initiatives.get(owner, id);
  }

  @Patch(':id')
  update(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: initiativeUpdateSchema }) body: InitiativeUpdateRequest,
  ): Promise<InitiativeDetailResponse> {
    return this.initiatives.update(owner, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  transition(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: initiativeTransitionSchema }) body: InitiativeTransitionRequest,
  ): Promise<InitiativeDetailResponse> {
    return this.initiatives.transition(owner, id, body);
  }
}
