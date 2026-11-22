import { Module } from '@nestjs/common';
import { InitiativesController } from './initiatives.controller.js';
import { InitiativeJournalService } from './initiative-journal.service.js';
import { InitiativesService } from './initiatives.service.js';

@Module({
  controllers: [InitiativesController],
  providers: [InitiativesService, InitiativeJournalService],
})
export class InitiativesModule {}
