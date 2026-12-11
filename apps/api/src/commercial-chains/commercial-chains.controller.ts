import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  type CommercialChainCancelRequest,
  commercialChainCancelSchema,
  type CommercialChainListItem,
  type CommercialChainListQuery,
  commercialChainListQuerySchema,
  type CommercialChainPreviewQuery,
  commercialChainPreviewQuerySchema,
  type CommercialChainPreviewResponse,
  type CommercialChainResponse,
  type CommercialChainStartRequest,
  commercialChainStartSchema,
  type ListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { CommercialChainsService } from './commercial-chains.service.js';

/**
 * Catena commerciale (puntata 82), riservata al proprietario; l'azienda viene dalla sessione, una catena o una trattativa
 * di un'altra azienda risponde 404. L'avvio accoda soltanto il primo passo; la catena non invia nulla. Nessun `DELETE`.
 */
@Controller('commercial-chains')
@UseGuards(OwnerSessionGuard)
export class CommercialChainsController {
  constructor(@Inject(CommercialChainsService) private readonly chains: CommercialChainsService) {}

  /** Passi, costo massimo per passo e in tutto, ostacoli e avvisi: nessuna scrittura. */
  @Get('preview')
  preview(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: commercialChainPreviewQuerySchema }) query: CommercialChainPreviewQuery,
  ): Promise<CommercialChainPreviewResponse> {
    return this.chains.preview(owner, query.opportunityId);
  }

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: commercialChainListQuerySchema }) query: CommercialChainListQuery,
  ): Promise<ListResponse<CommercialChainListItem>> {
    return this.chains.list(owner, query);
  }

  /** Avvia la catena con il tetto e il costo confermato; il primo passo si accoda nella stessa transazione. */
  @Post()
  @HttpCode(202)
  start(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: commercialChainStartSchema }) body: CommercialChainStartRequest,
  ): Promise<CommercialChainResponse> {
    return this.chains.start(owner, body);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<CommercialChainResponse> {
    return this.chains.get(owner, id);
  }

  /** Annulla con il motivo: il passo partito finisce, il successivo non parte; quello in coda si chiude negato. */
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: commercialChainCancelSchema }) body: CommercialChainCancelRequest,
  ): Promise<CommercialChainResponse> {
    return this.chains.cancel(owner, id, body);
  }
}
