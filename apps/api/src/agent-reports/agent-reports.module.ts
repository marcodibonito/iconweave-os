import { Module } from '@nestjs/common';
import { ImportsModule } from '../imports/imports.module.js';
import { AgentReportsController } from './agent-reports.controller.js';
import { AgentReportsService } from './agent-reports.service.js';

/** Rapporti degli agenti (`/agent-reports`): l'API accoda e mostra, il worker chiama il modello. */
@Module({
  imports: [ImportsModule],
  controllers: [AgentReportsController],
  providers: [AgentReportsService],
})
export class AgentReportsModule {}
