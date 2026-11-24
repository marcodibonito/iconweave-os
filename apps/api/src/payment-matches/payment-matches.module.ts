import { Module } from '@nestjs/common';
import { PaymentMatchesController } from './payment-matches.controller.js';
import { PaymentMatchesService } from './payment-matches.service.js';

/** Riconciliazione delle rate delle fatture con i movimenti di banca e PayPal (puntata 57). */
@Module({
  controllers: [PaymentMatchesController],
  providers: [PaymentMatchesService],
})
export class PaymentMatchesModule {}
