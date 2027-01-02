import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import type { WorkerStatusResponse } from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { WorkerStatusService } from './worker-status.service.js';

/** `GET /worker/status`: il worker è in funzione? E quanti lavori lo aspettano (puntata 113). Nessun parametro. */
@Controller('worker')
@UseGuards(OwnerSessionGuard)
export class WorkerStatusController {
  constructor(@Inject(WorkerStatusService) private readonly service: WorkerStatusService) {}

  @Get('status')
  status(@CurrentOwner() owner: OwnerContext): Promise<WorkerStatusResponse> {
    return this.service.read(owner);
  }
}
