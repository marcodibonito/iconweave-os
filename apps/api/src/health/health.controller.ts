import { Controller, Get, Inject } from '@nestjs/common';
import { HealthService, type HealthStatus } from './health.service.js';

@Controller('health')
export class HealthController {
  constructor(@Inject(HealthService) private readonly health: HealthService) {}

  @Get()
  get(): Promise<HealthStatus> {
    return this.health.check();
  }
}
