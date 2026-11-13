import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import { ContractsModule } from '../contracts/contracts.module.js';
import { DeadlinesModule } from '../deadlines/deadlines.module.js';
import { SuppliersModule } from '../suppliers/suppliers.module.js';
import { SubscriptionsController } from './subscriptions.controller.js';
import { SubscriptionsService } from './subscriptions.service.js';

@Module({
  imports: [ClientsModule, SuppliersModule, ContractsModule, DeadlinesModule],
  controllers: [SubscriptionsController],
  providers: [SubscriptionsService],
})
export class SubscriptionsModule {}
