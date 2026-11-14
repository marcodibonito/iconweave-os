import { Module } from '@nestjs/common';
import { ImportsModule } from '../imports/imports.module.js';
import { EmergencyStopController, GovernanceReadController, PolicyController } from './governance.controller.js';
import { GovernanceService } from './governance.service.js';

/** Governo delle azioni: arresto di emergenza, policy, agenti, audit e ledger (indirizzi del proprietario). */
@Module({
  imports: [ImportsModule],
  controllers: [EmergencyStopController, PolicyController, GovernanceReadController],
  providers: [GovernanceService],
})
export class GovernanceModule {}
