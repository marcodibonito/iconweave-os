import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import {
  type ListResponse,
  type SubscriptionCancel,
  subscriptionCancelSchema,
  type SubscriptionCreate,
  subscriptionCreateSchema,
  type SubscriptionDetailResponse,
  type SubscriptionListQuery,
  subscriptionListQuerySchema,
  type SubscriptionRenew,
  subscriptionRenewSchema,
  type SubscriptionResponse,
  type SubscriptionUpdate,
  subscriptionUpdateSchema,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { SubscriptionsService } from './subscriptions.service.js';

/** Abbonamenti venduti e acquistati, riservati al proprietario. Nessuna cancellazione: si disdicono. */
@Controller('subscriptions')
@UseGuards(OwnerSessionGuard)
export class SubscriptionsController {
  constructor(@Inject(SubscriptionsService) private readonly subscriptions: SubscriptionsService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: subscriptionListQuerySchema }) query: SubscriptionListQuery,
  ): Promise<ListResponse<SubscriptionResponse>> {
    return this.subscriptions.list(owner, query);
  }

  @Post()
  create(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: subscriptionCreateSchema }) body: SubscriptionCreate,
  ): Promise<SubscriptionResponse> {
    return this.subscriptions.create(owner, body);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<SubscriptionDetailResponse> {
    return this.subscriptions.get(owner, id);
  }

  @Patch(':id')
  update(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: subscriptionUpdateSchema }) body: SubscriptionUpdate,
  ): Promise<SubscriptionResponse> {
    return this.subscriptions.update(owner, id, body);
  }

  @Post(':id/renew')
  @HttpCode(200)
  renew(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: subscriptionRenewSchema }) body: SubscriptionRenew,
  ): Promise<SubscriptionResponse> {
    return this.subscriptions.renew(owner, id, body);
  }

  @Post(':id/suspend')
  @HttpCode(200)
  suspend(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<SubscriptionResponse> {
    return this.subscriptions.suspend(owner, id);
  }

  @Post(':id/resume')
  @HttpCode(200)
  resume(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<SubscriptionResponse> {
    return this.subscriptions.resume(owner, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: subscriptionCancelSchema }) body: SubscriptionCancel,
  ): Promise<SubscriptionResponse> {
    return this.subscriptions.cancel(owner, id, body);
  }
}
