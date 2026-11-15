import type { INestApplication, LoggerService } from '@nestjs/common';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { z } from 'zod';
import { AppModule, type AppOptions } from './app.module.js';
import { AuthErrorFilter } from './auth/auth-error.filter.js';
import { ApiErrorFilter } from './common/api-error.filter.js';
import { DatabaseAvailability } from './common/database-availability.js';
import { DatabaseRecoveryInterceptor } from './common/database-recovery.interceptor.js';
import { DatabaseResponder } from './common/database-responder.js';
import { RequestValidationPipe } from './common/request-validation.pipe.js';
import { DatabaseService } from './database/database.service.js';
import { GovernanceErrorFilter } from './governance/governance-error.filter.js';

// Messaggi di validazione di Zod in italiano.
z.config(z.locales.it());

export interface CreateAppOptions extends AppOptions {
  /** `false` spegne il registro; un `LoggerService` lo cattura (nelle prove). */
  logger?: false | LoggerService;
}

/** Costruisce l'API (senza metterla in ascolto). La usano `main.ts` e le prove. */
export async function createApp(options: CreateAppOptions): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.register(options), options.logger === undefined ? {} : { logger: options.logger });
  app.setGlobalPrefix('api/v1');
  // Corpo e parametri dell'indirizzo validati con gli schemi dei contratti; i parametri sbagliati indicano il campo.
  app.useGlobalPipes(new RequestValidationPipe());
  // L'ultimo filtro registrato è consultato per primo: gli errori di accesso, quelli del governo delle azioni,
  // poi quelli di dominio e del database. Il database non raggiungibile (503) lo riconoscono gli ultimi due.
  const availability = app.get(DatabaseAvailability);
  const database = new DatabaseResponder(availability);
  app.useGlobalFilters(
    new ApiErrorFilter(app.get(HttpAdapterHost).httpAdapter, database),
    new GovernanceErrorFilter(database),
    new AuthErrorFilter(),
  );
  app.useGlobalInterceptors(new DatabaseRecoveryInterceptor(availability, app.get(DatabaseService)));
  return app;
}
