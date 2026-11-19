import { Module } from '@nestjs/common';
import { FinanceController } from './finance.controller.js';
import { FinanceService } from './finance.service.js';
import { InternalCostService } from './internal-cost.service.js';

@Module({
  controllers: [FinanceController],
  providers: [FinanceService, InternalCostService],
  exports: [InternalCostService],
})
export class FinanceModule {}
