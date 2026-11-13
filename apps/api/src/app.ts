import { BadRequestException, type INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { z } from 'zod';
import { AppModule, type AppOptions } from './app.module.js';
import { AuthErrorFilter } from './auth/auth-error.filter.js';
import { ApiErrorFilter } from './common/api-error.filter.js';
import { GovernanceErrorFilter } from './governance/governance-error.filter.js';

// Messaggi di validazione di Zod in italiano.
z.config(z.locales.it());

export interface CreateAppOptions extends AppOptions {
  logger?: false;
}

/** Costruisce l'API (senza metterla in ascolto). La usano `main.ts` e le prove. */
export async function createApp(options: CreateAppOptions): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.register(options), options.logger === false ? { logger: false } : {});
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      exceptionFactory: (issues) =>
        new BadRequestException({
          statusCode: 400,
          code: 'REQUEST_INVALID',
          message: 'Richiesta non valida.',
          issues: issues.map((issue) => issue.message),
        }),
    }),
  );
  // L'ultimo filtro registrato è consultato per primo: gli errori di accesso, quelli del governo delle azioni,
  // poi quelli di dominio e del database.
  app.useGlobalFilters(
    new ApiErrorFilter(app.get(HttpAdapterHost).httpAdapter),
    new GovernanceErrorFilter(),
    new AuthErrorFilter(),
  );
  return app;
}
