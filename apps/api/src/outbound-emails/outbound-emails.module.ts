import { Module } from '@nestjs/common';
import { MailSendController, OutboundEmailsController, PaymentRemindersController } from './outbound-emails.controller.js';
import { OutboundEmailsService } from './outbound-emails.service.js';

/** Email in uscita con il consenso del proprietario: l'API prepara email e consenso, il worker invia. */
@Module({
  controllers: [OutboundEmailsController, PaymentRemindersController, MailSendController],
  providers: [OutboundEmailsService],
})
export class OutboundEmailsModule {}
