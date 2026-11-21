import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import { SuppliersModule } from '../suppliers/suppliers.module.js';
import { OpportunitiesController } from './opportunities.controller.js';
import { OpportunitiesService } from './opportunities.service.js';
import { OpportunityMarginService } from './opportunity-margin.service.js';
import { OpportunityOutcomeService } from './opportunity-outcome.service.js';

@Module({
  imports: [ClientsModule, SuppliersModule],
  controllers: [OpportunitiesController],
  providers: [OpportunitiesService, OpportunityMarginService, OpportunityOutcomeService],
  exports: [OpportunitiesService],
})
export class OpportunitiesModule {}
