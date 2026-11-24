import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  type ListResponse,
  type PaymentMatchCancel,
  paymentMatchCancelSchema,
  type PaymentMatchCreate,
  paymentMatchCreateSchema,
  type PaymentMatchDiscard,
  type PaymentMatchDiscardResponse,
  paymentMatchDiscardSchema,
  type PaymentMatchInstallmentQuery,
  paymentMatchInstallmentQuerySchema,
  type PaymentMatchInstallmentView,
  type PaymentMatchListQuery,
  paymentMatchListQuerySchema,
  type PaymentMatchProposalListResponse,
  type PaymentMatchProposalQuery,
  paymentMatchProposalQuerySchema,
  type PaymentMatchResponse,
  type PaymentMatchSummaryResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { PaymentMatchesService } from './payment-matches.service.js';

/**
 * Riconciliazione delle rate delle fatture con i movimenti di banca e PayPal (puntata 57): proposte calcolate dal
 * codice, conferma, scarto e annullamento solo del proprietario. Nessuna conferma automatica, nessuna scrittura su
 * Fatture in Cloud.
 */
@Controller('payment-matches')
@UseGuards(OwnerSessionGuard)
export class PaymentMatchesController {
  constructor(@Inject(PaymentMatchesService) private readonly matches: PaymentMatchesService) {}

  @Get('proposals')
  proposals(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: paymentMatchProposalQuerySchema }) query: PaymentMatchProposalQuery,
  ): Promise<PaymentMatchProposalListResponse> {
    return this.matches.proposals(owner, query);
  }

  @Get('summary')
  summary(@CurrentOwner() owner: OwnerContext): Promise<PaymentMatchSummaryResponse> {
    return this.matches.summary(owner);
  }

  @Get('installments')
  installments(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: paymentMatchInstallmentQuerySchema }) query: PaymentMatchInstallmentQuery,
  ): Promise<ListResponse<PaymentMatchInstallmentView>> {
    return this.matches.installments(owner, query);
  }

  @Get()
  list(@CurrentOwner() owner: OwnerContext, @Query({ schema: paymentMatchListQuerySchema }) query: PaymentMatchListQuery): Promise<ListResponse<PaymentMatchResponse>> {
    return this.matches.list(owner, query);
  }

  @Post()
  create(@CurrentOwner() owner: OwnerContext, @Body({ schema: paymentMatchCreateSchema }) body: PaymentMatchCreate): Promise<PaymentMatchResponse> {
    return this.matches.create(owner, body);
  }

  @Post('discard')
  discard(@CurrentOwner() owner: OwnerContext, @Body({ schema: paymentMatchDiscardSchema }) body: PaymentMatchDiscard): Promise<PaymentMatchDiscardResponse> {
    return this.matches.discard(owner, body);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<PaymentMatchResponse> {
    return this.matches.get(owner, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentOwner() owner: OwnerContext, @Param('id') id: string, @Body({ schema: paymentMatchCancelSchema }) body: PaymentMatchCancel): Promise<PaymentMatchResponse> {
    return this.matches.cancel(owner, id, body);
  }
}
