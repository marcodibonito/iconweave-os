import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import {
  type InitiativeCreateRequest,
  initiativeJournalCreateSchema,
  type InitiativeJournalCreateRequest,
  type InitiativeJournalListQuery,
  initiativeJournalListQuerySchema,
  type InitiativeJournalListResponse,
  type InitiativeJournalReversalRequest,
  initiativeJournalReversalSchema,
  type InitiativeJournalWriteResponse,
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
import { InitiativeJournalService } from './initiative-journal.service.js';
import { InitiativesService } from './initiatives.service.js';

/** Registro delle iniziative, riservato al proprietario. Nessuna cancellazione: si annulla con un motivo. */
@Controller('initiatives')
@UseGuards(OwnerSessionGuard)
export class InitiativesController {
  constructor(
    @Inject(InitiativesService) private readonly initiatives: InitiativesService,
    @Inject(InitiativeJournalService) private readonly journal: InitiativeJournalService,
  ) {}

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

  /** Diario: dalla voce più recente, con il totale speso e il residuo. */
  @Get(':id/journal')
  journalList(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Query({ schema: initiativeJournalListQuerySchema }) query: InitiativeJournalListQuery,
  ): Promise<InitiativeJournalListResponse> {
    return this.journal.list(owner, id, query);
  }

  /** Nota, risultato o spesa già sostenuta (sola aggiunta). */
  @Post(':id/journal')
  journalCreate(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: initiativeJournalCreateSchema }) body: InitiativeJournalCreateRequest,
  ): Promise<InitiativeJournalWriteResponse> {
    return this.journal.create(owner, id, body);
  }

  /** Storno di una spesa, con il motivo: una volta sola, con lo stesso importo. */
  @Post(':id/journal/:entryId/reversal')
  journalReverse(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Param('entryId') entryId: string,
    @Body({ schema: initiativeJournalReversalSchema }) body: InitiativeJournalReversalRequest,
  ): Promise<InitiativeJournalWriteResponse> {
    return this.journal.reverse(owner, id, entryId, body);
  }
}
