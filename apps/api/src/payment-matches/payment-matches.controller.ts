import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  type ListResponse,
  type PaymentMatchBatch,
  type PaymentMatchBatchResponse,
  paymentMatchBatchSchema,
  type PaymentMatchDiscardBatch,
  paymentMatchDiscardBatchSchema,
  type PaymentMatchCancel,
  paymentMatchCancelSchema,
  type PaymentMatchCreate,
  paymentMatchCreateSchema,
  type PaymentMatchDiscard,
  type PaymentMatchDiscardResponse,
  paymentMatchDiscardSchema,
  type PaymentMatchInstallmentQuery,
  paymentMatchInstallmentQuerySchema,
  type PaymentMatchInstallmentListResponse,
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
  ): Promise<PaymentMatchInstallmentListResponse> {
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

  /** Conferma in blocco (al più 50 proposte): esito per proposta, 200 anche se qualcuna non riesce. */
  @Post('batch')
  @HttpCode(200)
  confirmBatch(@CurrentOwner() owner: OwnerContext, @Body() body: unknown): Promise<PaymentMatchBatchResponse> {
    return this.matches.confirmBatch(owner, parseBatch<PaymentMatchBatch>(paymentMatchBatchSchema, body));
  }

  /** Scarto in blocco (al più 50 proposte) con un solo motivo: esito per proposta. */
  @Post('discard/batch')
  @HttpCode(200)
  discardBatch(@CurrentOwner() owner: OwnerContext, @Body() body: unknown): Promise<PaymentMatchBatchResponse> {
    return this.matches.discardBatch(owner, parseBatch<PaymentMatchDiscardBatch>(paymentMatchDiscardBatchSchema, body));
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

/**
 * Corpo di un'operazione in blocco: come gli altri corpi un 400 `REQUEST_INVALID` con i problemi, in più `field` con il
 * percorso del primo (per esempio `proposals` se sono zero o più di 50, `proposals.3.allocations.0.amount`).
 */
function parseBatch<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false; error: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }> } } }, body: unknown): T {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const first = result.error.issues[0];
  const field = first ? first.path.map(String).join('.') : '';
  throw new BadRequestException({
    statusCode: 400,
    code: 'REQUEST_INVALID',
    message: first?.message ?? 'Richiesta non valida.',
    ...(field ? { field } : {}),
    issues: result.error.issues.map((issue) => issue.message),
  });
}
