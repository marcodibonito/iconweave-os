import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module.js';
import { OpportunitiesModule } from '../opportunities/opportunities.module.js';
import { LeadsController } from './leads.controller.js';
import { LeadsService } from './leads.service.js';

@Module({
  imports: [ClientsModule, OpportunitiesModule],
  controllers: [LeadsController],
  providers: [LeadsService],
  exports: [LeadsService],
})
export class LeadsModule {}
