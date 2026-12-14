import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import type { AgentOverviewResponse } from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { AgentOverviewService } from './agent-overview.service.js';

/** `GET /agents/overview`: la squadra in una pagina, in sola lettura (puntata 89). Nessun parametro nell'indirizzo. */
@Controller('agents')
@UseGuards(OwnerSessionGuard)
export class AgentOverviewController {
  constructor(@Inject(AgentOverviewService) private readonly service: AgentOverviewService) {}

  @Get('overview')
  overview(@CurrentOwner() owner: OwnerContext): Promise<AgentOverviewResponse> {
    return this.service.overview(owner);
  }
}
