import { Module } from '@nestjs/common';
import { ImportsModule } from '../imports/imports.module.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';

/** Notifiche Telegram al proprietario: l'API mostra e accoda la prova, il worker invia tramite il Tool Gateway. */
@Module({
  imports: [ImportsModule],
  controllers: [NotificationsController],
  providers: [NotificationsService],
})
export class NotificationsModule {}
