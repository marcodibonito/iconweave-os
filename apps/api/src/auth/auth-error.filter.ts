import { type ArgumentsHost, Catch, type ExceptionFilter } from '@nestjs/common';
import { AuthError } from './auth.errors.js';

interface JsonResponse {
  status(code: number): { json(body: unknown): unknown };
}

/** Traduce gli errori di accesso in risposte HTTP con codice e messaggio in italiano. */
@Catch(AuthError)
export class AuthErrorFilter implements ExceptionFilter {
  catch(error: AuthError, host: ArgumentsHost): void {
    host
      .switchToHttp()
      .getResponse<JsonResponse>()
      .status(error.status)
      .json({ statusCode: error.status, code: error.code, message: error.message });
  }
}
