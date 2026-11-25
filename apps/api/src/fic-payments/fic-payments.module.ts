import { Module } from '@nestjs/common';
import { FicPaymentsController } from './fic-payments.controller.js';
import { FicPaymentsService } from './fic-payments.service.js';

/** Incassi, pagamenti e storni delle rate su Fatture in Cloud con il consenso (puntata 58). */
@Module({
  controllers: [FicPaymentsController],
  providers: [FicPaymentsService],
})
export class FicPaymentsModule {}
