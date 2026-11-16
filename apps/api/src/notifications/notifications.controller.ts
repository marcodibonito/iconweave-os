import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  type ListResponse,
  type NotificationConnectionResponse,
  type NotificationListQuery,
  notificationListQuerySchema,
  type NotificationResponse,
  type NotificationSettingsResponse,
  type NotificationSettingsUpdate,
  notificationSettingsUpdateSchema,
  type NotificationSummaryResponse,
  type NotificationTestRequest,
  notificationTestSchema,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { NotificationsService } from './notifications.service.js';

/**
 * Notifiche Telegram al proprietario, riservate a lui; l'azienda viene dalla sessione. Nessun indirizzo approva o esegue
 * qualcosa da Telegram: qui si leggono stato e avvisi, si cambiano le preferenze e si chiede una prova (che invia il
 * worker, tramite il Tool Gateway). Nessun `DELETE`, nessun token né conversazione nelle risposte.
 */
@Controller('notifications')
@UseGuards(OwnerSessionGuard)
export class NotificationsController {
  constructor(@Inject(NotificationsService) private readonly service: NotificationsService) {}

  @Get('connection')
  connection(@CurrentOwner() owner: OwnerContext): Promise<NotificationConnectionResponse> {
    return this.service.connection(owner);
  }

  @Get('settings')
  settings(@CurrentOwner() owner: OwnerContext): Promise<NotificationSettingsResponse> {
    return this.service.settings(owner);
  }

  @Put('settings')
  updateSettings(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: notificationSettingsUpdateSchema }) body: NotificationSettingsUpdate,
  ): Promise<NotificationSettingsResponse> {
    return this.service.updateSettings(owner, body);
  }

  @Get('summary')
  summary(@CurrentOwner() owner: OwnerContext): Promise<NotificationSummaryResponse> {
    return this.service.summary(owner);
  }

  @Post('test')
  @HttpCode(202)
  test(@CurrentOwner() owner: OwnerContext, @Body({ schema: notificationTestSchema }) _body: NotificationTestRequest): Promise<NotificationResponse> {
    return this.service.test(owner);
  }

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: notificationListQuerySchema }) query: NotificationListQuery,
  ): Promise<ListResponse<NotificationResponse>> {
    return this.service.list(owner, query);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<NotificationResponse> {
    return this.service.get(owner, id);
  }
}
