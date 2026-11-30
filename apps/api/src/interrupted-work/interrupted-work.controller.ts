import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import {
  type InterruptedWorkListQuery,
  interruptedWorkListQuerySchema,
  type InterruptedWorkListResponse,
  type InterruptedWorkSummaryResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { InterruptedWorkService } from './interrupted-work.service.js';

/**
 * Lavoro interrotto (`/interrupted-work`, puntata 65), riservato al proprietario: che cosa si è fermato, chi lo
 * riprende, quale effetto può essere già avvenuto. «Chiedi di nuovo» un rapporto sta in `POST /agent-reports/{id}/resume`.
 */
@Controller('interrupted-work')
@UseGuards(OwnerSessionGuard)
export class InterruptedWorkController {
  constructor(@Inject(InterruptedWorkService) private readonly work: InterruptedWorkService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: interruptedWorkListQuerySchema }) query: InterruptedWorkListQuery,
  ): Promise<InterruptedWorkListResponse> {
    return this.work.list(owner, query);
  }

  @Get('summary')
  summary(@CurrentOwner() owner: OwnerContext): Promise<InterruptedWorkSummaryResponse> {
    return this.work.summary(owner);
  }
}
