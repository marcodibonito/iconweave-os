import { Controller, Get, HttpCode, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  type FicConnectionResponse,
  type ImportEnqueueResponse,
  type ImportListQuery,
  importListQuerySchema,
  type ImportRunResponse,
  type ListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { ImportsService } from './imports.service.js';

/**
 * Importazioni, riservate al proprietario; l'azienda viene dalla sessione. La richiesta accoda soltanto: legge il
 * worker, tramite il Tool Gateway e con la capability concessa dal proprietario.
 */
@Controller('imports')
@UseGuards(OwnerSessionGuard)
export class ImportsController {
  constructor(@Inject(ImportsService) private readonly imports: ImportsService) {}

  /** Accoda un'importazione da Fatture in Cloud (o restituisce quella già attiva). */
  @Post('fatture-in-cloud')
  @HttpCode(202)
  enqueue(@CurrentOwner() owner: OwnerContext): Promise<ImportEnqueueResponse> {
    return this.imports.enqueueFattureInCloud(owner);
  }

  /** Stato del collegamento: permesso, configurazione, ultima importazione. Mai le credenziali. */
  @Get('fatture-in-cloud/connection')
  connection(@CurrentOwner() owner: OwnerContext): Promise<FicConnectionResponse> {
    return this.imports.fattureInCloudConnection(owner);
  }

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: importListQuerySchema }) query: ImportListQuery,
  ): Promise<ListResponse<ImportRunResponse>> {
    return this.imports.list(owner, query);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<ImportRunResponse> {
    return this.imports.get(owner, id);
  }
}
