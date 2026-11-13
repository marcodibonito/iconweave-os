import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import {
  type ListResponse,
  type TaxPaymentCreate,
  taxPaymentCreateSchema,
  type TaxPaymentDetailResponse,
  type TaxPaymentListQuery,
  taxPaymentListQuerySchema,
  type TaxPaymentPay,
  taxPaymentPaySchema,
  type TaxPaymentResponse,
  type TaxPaymentUpdate,
  taxPaymentUpdateSchema,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { TaxPaymentsService } from './tax-payments.service.js';

/** F24, riservati al proprietario. Il sistema non paga e non calcola: registra. Nessuna cancellazione. */
@Controller('tax-payments')
@UseGuards(OwnerSessionGuard)
export class TaxPaymentsController {
  constructor(@Inject(TaxPaymentsService) private readonly taxPayments: TaxPaymentsService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: taxPaymentListQuerySchema }) query: TaxPaymentListQuery,
  ): Promise<ListResponse<TaxPaymentResponse>> {
    return this.taxPayments.list(owner, query);
  }

  @Post()
  create(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: taxPaymentCreateSchema }) body: TaxPaymentCreate,
  ): Promise<TaxPaymentResponse> {
    return this.taxPayments.create(owner, body);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<TaxPaymentDetailResponse> {
    return this.taxPayments.get(owner, id);
  }

  @Patch(':id')
  update(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: taxPaymentUpdateSchema }) body: TaxPaymentUpdate,
  ): Promise<TaxPaymentResponse> {
    return this.taxPayments.update(owner, id, body);
  }

  @Post(':id/pay')
  @HttpCode(200)
  pay(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: taxPaymentPaySchema }) body: TaxPaymentPay,
  ): Promise<TaxPaymentResponse> {
    return this.taxPayments.pay(owner, id, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<TaxPaymentResponse> {
    return this.taxPayments.cancel(owner, id);
  }

  @Post(':id/confirm')
  @HttpCode(200)
  confirm(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<TaxPaymentResponse> {
    return this.taxPayments.confirm(owner, id);
  }
}
