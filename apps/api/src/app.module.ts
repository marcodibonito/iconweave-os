import { type DynamicModule, Module } from '@nestjs/common';
import { AuthController } from './auth/auth.controller.js';
import { AUTH_CONFIG, type AuthConfigInput, parseAuthConfig } from './auth/auth.config.js';
import { AuthService } from './auth/auth.service.js';
import { CLOCK, type Clock, systemClock } from './auth/clock.js';
import { OwnerSessionGuard } from './auth/owner-session.guard.js';
import { DATABASE_URL, DatabaseService } from './database/database.service.js';
import { HealthController } from './health/health.controller.js';
import { HealthService } from './health/health.service.js';
import { MeController } from './me/me.controller.js';

export interface AppOptions {
  databaseUrl: string;
  /** Variabili d'ambiente dell'accesso (in produzione `process.env`). */
  env: AuthConfigInput;
  /** Orologio: nelle prove si sostituisce solo questo. */
  clock?: Clock;
}

@Module({})
export class AppModule {
  static register(options: AppOptions): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, AuthController, MeController],
      providers: [
        HealthService,
        { provide: DATABASE_URL, useValue: options.databaseUrl },
        DatabaseService,
        { provide: AUTH_CONFIG, useValue: parseAuthConfig(options.env) },
        { provide: CLOCK, useValue: options.clock ?? systemClock },
        AuthService,
        OwnerSessionGuard,
      ],
    };
  }
}
