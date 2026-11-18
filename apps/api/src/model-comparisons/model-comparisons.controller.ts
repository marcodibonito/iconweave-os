import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  type ListResponse,
  type ModelComparisonCasesResponse,
  modelComparisonCancelSchema,
  type ModelComparisonCreateRequest,
  modelComparisonCreateSchema,
  type ModelComparisonListItem,
  type ModelComparisonListQuery,
  modelComparisonListQuerySchema,
  type ModelComparisonPreviewRequest,
  type ModelComparisonPreviewResponse,
  modelComparisonPreviewSchema,
  type ModelComparisonResponse,
  type ModelComparisonRevealRequest,
  modelComparisonRevealSchema,
  type ModelComparisonVoteRequest,
  modelComparisonVoteSchema,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { ModelComparisonsService } from './model-comparisons.service.js';

/**
 * Confronto tra modelli (D03), riservato al proprietario; l'azienda viene dalla sessione, un confronto di un'altra
 * azienda risponde 404. La creazione accoda soltanto: i modelli li chiama il worker. Nessun `DELETE`.
 */
@Controller('models/comparisons')
@UseGuards(OwnerSessionGuard)
export class ModelComparisonsController {
  constructor(@Inject(ModelComparisonsService) private readonly comparisons: ModelComparisonsService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: modelComparisonListQuerySchema }) query: ModelComparisonListQuery,
  ): Promise<ListResponse<ModelComparisonListItem>> {
    return this.comparisons.list(owner, query);
  }

  /** Casi, istruzioni e dati esatti, controlli e griglie di voto; il sesto caso detto non disponibile. */
  @Get('cases')
  cases(): ModelComparisonCasesResponse {
    return this.comparisons.cases();
  }

  /** Costo massimo per voce e in tutto, blocchi e avvisi: nessuna scrittura. */
  @Post('preview')
  @HttpCode(200)
  preview(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: modelComparisonPreviewSchema }) body: ModelComparisonPreviewRequest,
  ): Promise<ModelComparisonPreviewResponse> {
    return this.comparisons.preview(owner, body);
  }

  /** Crea il confronto e accoda il lavoro nella stessa transazione. */
  @Post()
  @HttpCode(202)
  create(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: modelComparisonCreateSchema }) body: ModelComparisonCreateRequest,
  ): Promise<ModelComparisonResponse> {
    return this.comparisons.create(owner, body);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<ModelComparisonResponse> {
    return this.comparisons.get(owner, id);
  }

  /** Voto di una risposta (tutti i criteri del caso, `expectedVersion`). */
  @Put(':id/items/:itemId/vote')
  vote(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body({ schema: modelComparisonVoteSchema }) body: ModelComparisonVoteRequest,
  ): Promise<ModelComparisonResponse> {
    return this.comparisons.vote(owner, id, itemId, body);
  }

  /** Scopre i nomi: prima della fine dei voti serve `confirmEarly`, e resta scritto. */
  @Post(':id/reveal')
  @HttpCode(200)
  reveal(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: modelComparisonRevealSchema }) body: ModelComparisonRevealRequest,
  ): Promise<ModelComparisonResponse> {
    return this.comparisons.reveal(owner, id, body.confirmEarly);
  }

  /** Annulla le righe non ancora partite; quella in corso finisce da sola. */
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: modelComparisonCancelSchema }) _body: Record<string, never>,
  ): Promise<ModelComparisonResponse> {
    return this.comparisons.cancel(owner, id);
  }
}
