import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import {
  type DelegationsResponse,
  type DelegationUseListQuery,
  delegationUseListQuerySchema,
  type DelegationUseListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { DelegationsService } from './delegations.service.js';

@Controller('delegations')
@UseGuards(OwnerSessionGuard)
export class DelegationsController {
  constructor(@Inject(DelegationsService) private readonly delegations: DelegationsService) {}

  @Get()
  overview(@CurrentOwner() owner: OwnerContext): Promise<DelegationsResponse> {
    return this.delegations.overview(owner);
  }

  @Get('uses')
  uses(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: delegationUseListQuerySchema }) query: DelegationUseListQuery,
  ): Promise<DelegationUseListResponse> {
    return this.delegations.uses(owner, query);
  }
}
