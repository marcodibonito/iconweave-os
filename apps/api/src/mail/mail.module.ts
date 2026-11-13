import { Module } from '@nestjs/common';
import { ImportsModule } from '../imports/imports.module.js';
import { MailController } from './mail.controller.js';
import { MailService } from './mail.service.js';

/** Posta in sola lettura (Gmail): l'API accoda e mostra, il worker legge. */
@Module({
  imports: [ImportsModule],
  controllers: [MailController],
  providers: [MailService],
})
export class MailModule {}
