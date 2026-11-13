import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import { CommissionsModule } from '../commissions/commissions.module.js';
import { DeadlinesModule } from '../deadlines/deadlines.module.js';
import { ContractsController } from './contracts.controller.js';
import { ContractsService } from './contracts.service.js';

@Module({
  imports: [ClientsModule, DeadlinesModule, CommissionsModule],
  controllers: [ContractsController],
  providers: [ContractsService],
  exports: [ContractsService],
})
export class ContractsModule {}
