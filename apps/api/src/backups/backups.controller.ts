import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  backupCreateSchema,
  type BackupListQuery,
  backupListQuerySchema,
  backupRestoreTestSchema,
  type BackupRunDetailResponse,
  type BackupRunListResponse,
  type BackupRunResponse,
  type BackupSettingsResponse,
  backupSettingsUpdateSchema,
  type BackupSettingsVersionListResponse,
  type BackupSettingsVersionsQuery,
  backupSettingsVersionsQuerySchema,
  type BackupSummaryResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { parseBody } from '../models/model-view.js';
import { BackupsService } from './backups.service.js';

/**
 * Backup cifrati e prova di ripristino (`/backups`), riservati al proprietario. Le rotte fisse stanno prima di `:id`.
 * Un'altra azienda o un identificativo non valido ⇒ 404.
 */
@Controller('backups')
@UseGuards(OwnerSessionGuard)
export class BackupsController {
  constructor(@Inject(BackupsService) private readonly backups: BackupsService) {}

  @Get()
  list(@CurrentOwner() owner: OwnerContext, @Query({ schema: backupListQuerySchema }) query: BackupListQuery): Promise<BackupRunListResponse> {
    return this.backups.list(owner, query);
  }

  @Get('summary')
  summary(@CurrentOwner() owner: OwnerContext): Promise<BackupSummaryResponse> {
    return this.backups.summary(owner);
  }

  @Get('settings')
  settings(@CurrentOwner() owner: OwnerContext): Promise<BackupSettingsResponse> {
    return this.backups.settings(owner);
  }

  /** Nuova versione (sostituzione completa, `expectedVersion`): forma 400 col campo, coerenza 422 col campo. */
  @Put('settings')
  updateSettings(@CurrentOwner() owner: OwnerContext, @Body() body: unknown): Promise<BackupSettingsResponse> {
    return this.backups.updateSettings(owner, parseBody(backupSettingsUpdateSchema, body));
  }

  @Get('settings/versions')
  settingsVersions(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: backupSettingsVersionsQuerySchema }) query: BackupSettingsVersionsQuery,
  ): Promise<BackupSettingsVersionListResponse> {
    return this.backups.settingsVersions(owner, query);
  }

  /** «Copia adesso»: 202, il worker la esegue. */
  @Post()
  @HttpCode(202)
  create(@CurrentOwner() owner: OwnerContext, @Body() body: unknown): Promise<BackupRunResponse> {
    parseBody(backupCreateSchema, body ?? {});
    return this.backups.create(owner);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<BackupRunDetailResponse> {
    return this.backups.get(owner, id);
  }

  /** «Prova il ripristino» di questa copia: 202, il worker la esegue su un database usa e getta. */
  @Post(':id/restore-test')
  @HttpCode(202)
  restoreTest(@CurrentOwner() owner: OwnerContext, @Param('id') id: string, @Body() body: unknown): Promise<BackupRunResponse> {
    parseBody(backupRestoreTestSchema, body ?? {});
    return this.backups.restoreTest(owner, id);
  }
}
