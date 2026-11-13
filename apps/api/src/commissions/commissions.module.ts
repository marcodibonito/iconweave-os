import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import { SuppliersModule } from '../suppliers/suppliers.module.js';
import { CommissionAgreementsService } from './commission-agreements.service.js';
import { CommissionPaymentsService } from './commission-payments.service.js';
import { CommissionReviewsService } from './commission-reviews.service.js';
import {
  CommissionAgreementsController,
  CommissionPaymentsController,
  CommissionReviewsController,
  CommissionsController,
} from './commissions.controller.js';
import { CommissionsService } from './commissions.service.js';

/** Provvigioni. `CommissionsService` si esporta: contratti e fatture ricalcolano dopo i loro cambi. */
@Module({
  imports: [ClientsModule, SuppliersModule],
  controllers: [CommissionAgreementsController, CommissionsController, CommissionReviewsController, CommissionPaymentsController],
  providers: [CommissionsService, CommissionAgreementsService, CommissionReviewsService, CommissionPaymentsService],
  exports: [CommissionsService],
})
export class CommissionsModule {}
