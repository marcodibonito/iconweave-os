import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import { SuppliersModule } from '../suppliers/suppliers.module.js';
import { OpportunitiesController } from './opportunities.controller.js';
import { OpportunitiesService } from './opportunities.service.js';

@Module({
  imports: [ClientsModule, SuppliersModule],
  controllers: [OpportunitiesController],
  providers: [OpportunitiesService],
  exports: [OpportunitiesService],
})
export class OpportunitiesModule {}
