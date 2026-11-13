import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import {
  type CommissionAgreementCreate,
  commissionAgreementCreateSchema,
  type CommissionAgreementDetailResponse,
  type CommissionAgreementEnd,
  commissionAgreementEndSchema,
  type CommissionAgreementListQuery,
  commissionAgreementListQuerySchema,
  type CommissionAgreementResponse,
  type CommissionAgreementUpdate,
  commissionAgreementUpdateSchema,
  type CommissionDetailResponse,
  type CommissionListQuery,
  commissionListQuerySchema,
  type CommissionPaymentCreate,
  commissionPaymentCreateSchema,
  type CommissionPaymentListQuery,
  commissionPaymentListQuerySchema,
  type CommissionPaymentResponse,
  type CommissionRecalcResponse,
  type CommissionResponse,
  type CommissionReviewClose,
  commissionReviewCloseSchema,
  type CommissionReviewDetailResponse,
  type CommissionReviewListQuery,
  commissionReviewListQuerySchema,
  type CommissionReviewResponse,
  type CommissionSummaryQuery,
  commissionSummaryQuerySchema,
  type CommissionSummaryResponse,
  type ListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { CommissionAgreementsService } from './commission-agreements.service.js';
import { CommissionPaymentsService } from './commission-payments.service.js';
import { CommissionReviewsService } from './commission-reviews.service.js';
import { CommissionsService } from './commissions.service.js';

// Provvigioni degli agenti umani di vendita, riservate al proprietario. L'azienda viene sempre dalla sessione;
// nessuna cancellazione: un accordo si chiude, un'eccedenza si storna, un pagamento registrato resta.

/** Accordi provvigionali: senza accordo non matura nulla. */
@Controller('commission-agreements')
@UseGuards(OwnerSessionGuard)
export class CommissionAgreementsController {
  constructor(@Inject(CommissionAgreementsService) private readonly agreements: CommissionAgreementsService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: commissionAgreementListQuerySchema }) query: CommissionAgreementListQuery,
  ): Promise<ListResponse<CommissionAgreementResponse>> {
    return this.agreements.list(owner, query);
  }

  @Post()
  create(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: commissionAgreementCreateSchema }) body: CommissionAgreementCreate,
  ): Promise<CommissionAgreementDetailResponse> {
    return this.agreements.create(owner, body);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<CommissionAgreementDetailResponse> {
    return this.agreements.get(owner, id);
  }

  @Patch(':id')
  update(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: commissionAgreementUpdateSchema }) body: CommissionAgreementUpdate,
  ): Promise<CommissionAgreementDetailResponse> {
    return this.agreements.update(owner, id, body);
  }

  @Post(':id/end')
  @HttpCode(200)
  end(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: commissionAgreementEndSchema }) body: CommissionAgreementEnd,
  ): Promise<CommissionAgreementDetailResponse> {
    return this.agreements.end(owner, id, body);
  }
}

/** Maturato e storni: elenco, riepilogo, anomalie, ricalcolo, dettaglio, liquidabilità dichiarata. */
@Controller('commissions')
@UseGuards(OwnerSessionGuard)
export class CommissionsController {
  constructor(@Inject(CommissionsService) private readonly commissions: CommissionsService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: commissionListQuerySchema }) query: CommissionListQuery,
  ): Promise<ListResponse<CommissionResponse>> {
    return this.commissions.list(owner, query);
  }

  @Get('summary')
  summary(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: commissionSummaryQuerySchema }) query: CommissionSummaryQuery,
  ): Promise<CommissionSummaryResponse> {
    return this.commissions.summary(owner, query);
  }

  @Get('anomalies')
  anomalies(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: commissionListQuerySchema }) query: CommissionListQuery,
  ): Promise<ListResponse<CommissionResponse>> {
    return this.commissions.anomalies(owner, query);
  }

  @Post('recalculate')
  @HttpCode(200)
  recalculate(@CurrentOwner() owner: OwnerContext): Promise<CommissionRecalcResponse> {
    return this.commissions.recalculate(owner);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<CommissionDetailResponse> {
    return this.commissions.get(owner, id);
  }

  @Post(':id/payable')
  @HttpCode(200)
  declarePayable(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<CommissionDetailResponse> {
    return this.commissions.declarePayable(owner, id);
  }
}

/** Esami delle note di credito: aperti dal ricalcolo, chiusi dal proprietario. */
@Controller('commission-reviews')
@UseGuards(OwnerSessionGuard)
export class CommissionReviewsController {
  constructor(@Inject(CommissionReviewsService) private readonly reviews: CommissionReviewsService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: commissionReviewListQuerySchema }) query: CommissionReviewListQuery,
  ): Promise<ListResponse<CommissionReviewResponse>> {
    return this.reviews.list(owner, query);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<CommissionReviewDetailResponse> {
    return this.reviews.get(owner, id);
  }

  @Post(':id/close')
  @HttpCode(200)
  close(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: commissionReviewCloseSchema }) body: CommissionReviewClose,
  ): Promise<CommissionReviewDetailResponse> {
    return this.reviews.close(owner, id, body);
  }
}

/** Pagamenti registrati dopo che il proprietario li ha eseguiti (L3, fuori dal sistema). */
@Controller('commission-payments')
@UseGuards(OwnerSessionGuard)
export class CommissionPaymentsController {
  constructor(@Inject(CommissionPaymentsService) private readonly payments: CommissionPaymentsService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: commissionPaymentListQuerySchema }) query: CommissionPaymentListQuery,
  ): Promise<ListResponse<CommissionPaymentResponse>> {
    return this.payments.list(owner, query);
  }

  @Post()
  create(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: commissionPaymentCreateSchema }) body: CommissionPaymentCreate,
  ): Promise<CommissionPaymentResponse> {
    return this.payments.create(owner, body);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<CommissionPaymentResponse> {
    return this.payments.get(owner, id);
  }
}
