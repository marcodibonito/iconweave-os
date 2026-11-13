import { type DynamicModule, Module } from '@nestjs/common';
import { AuthController } from './auth/auth.controller.js';
import { ClientsModule } from './clients/clients.module.js';
import { CoreModule, type CoreOptions } from './core.module.js';
import { HealthController } from './health/health.controller.js';
import { HealthService } from './health/health.service.js';
import { LeadsModule } from './leads/leads.module.js';
import { MeController } from './me/me.controller.js';
import { OpportunitiesModule } from './opportunities/opportunities.module.js';
import { SuppliersModule } from './suppliers/suppliers.module.js';

export type AppOptions = CoreOptions;

@Module({})
export class AppModule {
  static register(options: AppOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [CoreModule.register(options), ClientsModule, SuppliersModule, OpportunitiesModule, LeadsModule],
      controllers: [HealthController, AuthController, MeController],
      providers: [HealthService],
    };
  }
}
