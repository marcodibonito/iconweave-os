import { type DynamicModule, Module } from '@nestjs/common';
import { AUTH_CONFIG, type AuthConfigInput, parseAuthConfig } from './auth/auth.config.js';
import { AuthService } from './auth/auth.service.js';
import { CLOCK, type Clock, systemClock } from './auth/clock.js';
import { OwnerSessionGuard } from './auth/owner-session.guard.js';
import { DATABASE_URL, DatabaseService } from './database/database.service.js';

export interface CoreOptions {
  databaseUrl: string;
  /** Variabili d'ambiente dell'accesso (in produzione `process.env`). */
  env: AuthConfigInput;
  /** Orologio: nelle prove si sostituisce solo questo. */
  clock?: Clock;
}

/**
 * Servizi condivisi da tutti i moduli: database, orologio, accesso del proprietario e guardia.
 * Globale, così ogni modulo d'area protegge i propri indirizzi con `OwnerSessionGuard` senza importarlo.
 */
@Module({})
export class CoreModule {
  static register(options: CoreOptions): DynamicModule {
    return {
      module: CoreModule,
      global: true,
      providers: [
        { provide: DATABASE_URL, useValue: options.databaseUrl },
        DatabaseService,
        { provide: AUTH_CONFIG, useValue: parseAuthConfig(options.env) },
        { provide: CLOCK, useValue: options.clock ?? systemClock },
        AuthService,
        OwnerSessionGuard,
      ],
      exports: [DATABASE_URL, DatabaseService, CLOCK, AuthService, OwnerSessionGuard],
    };
  }
}
