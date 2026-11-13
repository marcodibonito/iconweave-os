import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import {
  type DeadlineClose,
  deadlineCloseSchema,
  type DeadlineCreate,
  deadlineCreateSchema,
  type DeadlineListQuery,
  deadlineListQuerySchema,
  type DeadlineResponse,
  type DeadlineSummaryQuery,
  deadlineSummaryQuerySchema,
  type DeadlineSummaryResponse,
  type DeadlineUpdate,
  deadlineUpdateSchema,
  type ListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { DeadlinesService } from './deadlines.service.js';

/** Scadenzario, riservato al proprietario. Nessuna cancellazione: una scadenza si chiude o si annulla. */
@Controller('deadlines')
@UseGuards(OwnerSessionGuard)
export class DeadlinesController {
  constructor(@Inject(DeadlinesService) private readonly deadlines: DeadlinesService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: deadlineListQuerySchema }) query: DeadlineListQuery,
  ): Promise<ListResponse<DeadlineResponse>> {
    return this.deadlines.list(owner, query);
  }

  // Prima di `:id`, altrimenti `summary` sarebbe letto come identificativo.
  @Get('summary')
  summary(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: deadlineSummaryQuerySchema }) query: DeadlineSummaryQuery,
  ): Promise<DeadlineSummaryResponse> {
    return this.deadlines.summary(owner, query);
  }

  @Post()
  create(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: deadlineCreateSchema }) body: DeadlineCreate,
  ): Promise<DeadlineResponse> {
    return this.deadlines.create(owner, body);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<DeadlineResponse> {
    return this.deadlines.get(owner, id);
  }

  @Patch(':id')
  update(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: deadlineUpdateSchema }) body: DeadlineUpdate,
  ): Promise<DeadlineResponse> {
    return this.deadlines.update(owner, id, body);
  }

  @Post(':id/close')
  @HttpCode(200)
  close(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: deadlineCloseSchema }) body: DeadlineClose,
  ): Promise<DeadlineResponse> {
    return this.deadlines.close(owner, id, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<DeadlineResponse> {
    return this.deadlines.cancel(owner, id);
  }
}
