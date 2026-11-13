import { Module } from '@nestjs/common';
import { DeadlinesModule } from '../deadlines/deadlines.module.js';
import { TaxPaymentsController } from './tax-payments.controller.js';
import { TaxPaymentsService } from './tax-payments.service.js';

@Module({
  imports: [DeadlinesModule],
  controllers: [TaxPaymentsController],
  providers: [TaxPaymentsService],
})
export class TaxPaymentsModule {}
