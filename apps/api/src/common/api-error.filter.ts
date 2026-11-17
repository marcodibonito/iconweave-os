import { type ArgumentsHost, Catch, type HttpServer } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { translateDatabaseError } from './database-errors.js';
import type { DatabaseResponder } from './database-responder.js';
import { DomainError } from './domain-error.js';

interface JsonResponse {
  status(code: number): { json(body: unknown): unknown };
}

/**
 * Database non raggiungibile ⇒ 503 `DATABASE_UNAVAILABLE`. Errori di dominio ed errori previsti dei vincoli del
 * database ⇒ risposta con codice e messaggio in italiano. Altri errori del database ⇒ 500 generico, registrati senza
 * i valori dei parametri. Tutto il resto (eccezioni HTTP di NestJS, errori imprevisti) passa al filtro predefinito.
 * Gli errori di accesso li gestisce `AuthErrorFilter`, registrato dopo e quindi consultato prima.
 */
@Catch()
export class ApiErrorFilter extends BaseExceptionFilter {
  constructor(
    applicationRef: HttpServer,
    private readonly database: DatabaseResponder,
  ) {
    super(applicationRef);
  }

  override catch(exception: unknown, host: ArgumentsHost): void {
    if (this.database.handleUnavailable(exception, host)) return;
    const error = exception instanceof DomainError ? exception : translateDatabaseError(exception);
    if (!error) {
      if (this.database.handleUnexpected(exception, host)) return;
      super.catch(exception, host);
      return;
    }
    host
      .switchToHttp()
      .getResponse<JsonResponse>()
      .status(error.status)
      .json({
        ...(error instanceof DomainError && error.extra ? error.extra : {}),
        statusCode: error.status,
        code: error.code,
        message: error.message,
        ...(error.field ? { field: error.field } : {}),
        ...(error.counts ? { counts: error.counts } : {}),
        ...(error.ruleCode ? { ruleCode: error.ruleCode } : {}),
      });
  }
}
