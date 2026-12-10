import { Module } from '@nestjs/common';
import { ImportsModule } from '../imports/imports.module.js';
import { AgentCostService } from './agent-cost.service.js';
import { AgentReportsController } from './agent-reports.controller.js';
import { AgentReportSchedulesService } from './agent-report-schedules.service.js';
import { AgentReportsService } from './agent-reports.service.js';
import { ClaimReviewsService } from './claim-reviews.service.js';

/** Rapporti degli agenti (`/agent-reports`): l'API accoda e mostra, il worker chiama il modello. */
@Module({
  imports: [ImportsModule],
  controllers: [AgentReportsController],
  providers: [AgentReportsService, AgentReportSchedulesService, AgentCostService, ClaimReviewsService],
})
export class AgentReportsModule {}
