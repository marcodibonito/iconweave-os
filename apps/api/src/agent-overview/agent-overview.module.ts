import { Module } from '@nestjs/common';
import { AgentOverviewController } from './agent-overview.controller.js';
import { AgentOverviewService } from './agent-overview.service.js';

/** Organigramma degli agenti (puntata 89): sola lettura. */
@Module({ controllers: [AgentOverviewController], providers: [AgentOverviewService] })
export class AgentOverviewModule {}
