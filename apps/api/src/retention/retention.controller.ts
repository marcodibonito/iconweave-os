import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  type RetentionPreviewQuery,
  retentionPreviewQuerySchema,
  type RetentionPreviewResponse,
  retentionRunCreateSchema,
  type RetentionRunListResponse,
  type RetentionRunResponse,
  type RetentionRunsQuery,
  retentionRunsQuerySchema,
  type RetentionSettingsResponse,
  retentionSettingsUpdateSchema,
  type RetentionSettingsVersionListResponse,
  type RetentionSettingsVersionsQuery,
  retentionSettingsVersionsQuerySchema,
  type RetentionSummaryResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { parseBody } from '../models/model-view.js';
import { RetentionService } from './retention.service.js';

/**
 * Conservazione dei dati (`/retention`), riservata al proprietario. Le rotte fisse stanno prima di `runs/:id`. Una
 * pulizia di un'altra azienda, del sistema o un identificativo non valido ⇒ 404.
 */
@Controller('retention')
@UseGuards(OwnerSessionGuard)
export class RetentionController {
  constructor(@Inject(RetentionService) private readonly retention: RetentionService) {}

  @Get()
  summary(@CurrentOwner() owner: OwnerContext): Promise<RetentionSummaryResponse> {
    return this.retention.summary(owner);
  }

  @Get('settings')
  settings(@CurrentOwner() owner: OwnerContext): Promise<RetentionSettingsResponse> {
    return this.retention.settings(owner);
  }

  /** Nuova versione (`expectedVersion`): forma 400 col campo, coerenza 422 col campo, versione 409. */
  @Put('settings')
  updateSettings(@CurrentOwner() owner: OwnerContext, @Body() body: unknown): Promise<RetentionSettingsResponse> {
    return this.retention.updateSettings(owner, parseBody(retentionSettingsUpdateSchema, body));
  }

  @Get('settings/versions')
  settingsVersions(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: retentionSettingsVersionsQuerySchema }) query: RetentionSettingsVersionsQuery,
  ): Promise<RetentionSettingsVersionListResponse> {
    return this.retention.settingsVersions(owner, query);
  }

  /** Quanti eventi toglierebbe oggi una scelta di giorni: non salva nulla. */
  @Get('preview')
  preview(@CurrentOwner() owner: OwnerContext, @Query({ schema: retentionPreviewQuerySchema }) query: RetentionPreviewQuery): Promise<RetentionPreviewResponse> {
    return this.retention.preview(owner, query);
  }

  @Get('runs')
  runs(@CurrentOwner() owner: OwnerContext, @Query({ schema: retentionRunsQuerySchema }) query: RetentionRunsQuery): Promise<RetentionRunListResponse> {
    return this.retention.runs(owner, query);
  }

  /** «Pulisci adesso»: 202, il worker la esegue. */
  @Post('runs')
  @HttpCode(202)
  create(@CurrentOwner() owner: OwnerContext, @Body() body: unknown): Promise<RetentionRunResponse> {
    parseBody(retentionRunCreateSchema, body ?? {});
    return this.retention.create(owner);
  }

  @Get('runs/:id')
  run(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<RetentionRunResponse> {
    return this.retention.run(owner, id);
  }
}
