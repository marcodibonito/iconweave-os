import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  type ApprovalDecisionRequest,
  approvalDecisionSchema,
  type ApprovalDetailResponse,
  type ApprovalListQuery,
  approvalListQuerySchema,
  type ApprovalPresentRequest,
  approvalPresentSchema,
  type ApprovalRequeueRequest,
  approvalRequeueSchema,
  type ApprovalResponse,
  type ApprovalRevokeRequest,
  approvalRevokeSchema,
  type ApprovalSummaryResponse,
  type ListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { ApprovalsService } from './approvals.service.js';

/**
 * Consensi sulle azioni L2: solo il proprietario con la sessione della dashboard (secondo fattore superato all'accesso).
 * Nessun agente, payload o input esterno arriva qui; la decisione è sul payload esatto (impronta) e sulla versione letti.
 */
@Controller('approvals')
@UseGuards(OwnerSessionGuard)
export class ApprovalsController {
  constructor(@Inject(ApprovalsService) private readonly approvals: ApprovalsService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: approvalListQuerySchema }) query: ApprovalListQuery,
  ): Promise<ListResponse<ApprovalResponse>> {
    return this.approvals.list(owner, query);
  }

  @Get('summary')
  summary(@CurrentOwner() owner: OwnerContext): Promise<ApprovalSummaryResponse> {
    return this.approvals.summary(owner);
  }

  @Get(':id')
  detail(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<ApprovalDetailResponse> {
    return this.approvals.detail(owner, id);
  }

  /** Approva o rifiuta. Approvare non esegue: accoda il lavoro e il Governor rivaluta l'azione al momento. */
  @Post(':id/decision')
  @HttpCode(200)
  decide(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: approvalDecisionSchema }) body: ApprovalDecisionRequest,
  ): Promise<ApprovalDetailResponse> {
    return this.approvals.decide(owner, id, body);
  }

  /** Revoca un consenso dato e non ancora usato, con motivo. */
  @Post(':id/revoke')
  @HttpCode(200)
  revoke(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: approvalRevokeSchema }) body: ApprovalRevokeRequest,
  ): Promise<ApprovalDetailResponse> {
    return this.approvals.revoke(owner, id, body);
  }

  /**
   * «Guarda adesso»: presenta subito una richiesta in coda per il tetto giornaliero, sulla versione letta. Non decide.
   */
  @Post(':id/present')
  @HttpCode(200)
  present(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: approvalPresentSchema }) body: ApprovalPresentRequest,
  ): Promise<ApprovalDetailResponse> {
    return this.approvals.present(owner, id, body);
  }

  /**
   * Rilancia l'esecuzione di un consenso dato, non scaduto e non usato, sulla versione letta. Non approva di nuovo e
   * non cambia il consenso: riaccoda il lavoro e il Governor rivaluta l'azione come sempre.
   */
  @Post(':id/requeue')
  @HttpCode(200)
  requeue(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: approvalRequeueSchema }) body: ApprovalRequeueRequest,
  ): Promise<ApprovalDetailResponse> {
    return this.approvals.requeue(owner, id, body);
  }
}
