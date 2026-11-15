import { type ArgumentsHost, Catch } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { translateDatabaseError } from './database-errors.js';
import { DomainError } from './domain-error.js';

interface JsonResponse {
  status(code: number): { json(body: unknown): unknown };
}

/**
 * Errori di dominio ed errori previsti dei vincoli del database ⇒ risposta con codice e messaggio in italiano.
 * Tutto il resto (eccezioni HTTP di NestJS, errori imprevisti) passa al filtro predefinito.
 * Gli errori di accesso li gestisce `AuthErrorFilter`, registrato dopo e quindi consultato prima.
 */
@Catch()
export class ApiErrorFilter extends BaseExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost): void {
    const error = exception instanceof DomainError ? exception : translateDatabaseError(exception);
    if (!error) {
      super.catch(exception, host);
      return;
    }
    host
      .switchToHttp()
      .getResponse<JsonResponse>()
      .status(error.status)
      .json({
        statusCode: error.status,
        code: error.code,
        message: error.message,
        ...(error.field ? { field: error.field } : {}),
        ...(error.counts ? { counts: error.counts } : {}),
      });
  }
}
