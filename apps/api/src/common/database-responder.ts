import { type ArgumentsHost, Logger } from '@nestjs/common';
import { DATABASE_UNAVAILABLE_API_MESSAGE, DATABASE_UNAVAILABLE_CODE } from '@iconweave/contracts';
import type { DatabaseAvailability } from './database-availability.js';
import {
  applicationStack,
  databaseUnavailableCode,
  describeDatabaseFailure,
  requestLabel,
  summarizeDatabaseFailure,
} from './database-failure.js';

interface JsonResponse {
  headersSent?: boolean;
  status(code: number): { json(body: unknown): unknown };
}

interface RequestLike {
  method?: unknown;
  originalUrl?: unknown;
  url?: unknown;
}

export const DATABASE_UNAVAILABLE_BODY = {
  statusCode: 503,
  code: DATABASE_UNAVAILABLE_CODE,
  message: DATABASE_UNAVAILABLE_API_MESSAGE,
} as const;

/** Corpo del 500 generico, uguale a quello predefinito di NestJS. */
const INTERNAL_ERROR_BODY = { statusCode: 500, message: 'Internal server error' } as const;

/**
 * Risposte e righe del registro per gli errori del database, condivise dai filtri:
 * - database non raggiungibile ⇒ 503 `DATABASE_UNAVAILABLE`, registro con il conto (`DatabaseAvailability`);
 * - altro errore inatteso del database ⇒ 500 generico, registro con SQLSTATE, vincolo, tabella, colonna, query con i
 *   segnaposto e numero dei parametri, mai i valori né l'oggetto d'errore.
 * `true` se l'errore è stato gestito.
 */
export class DatabaseResponder {
  private readonly logger = new Logger('Database');

  constructor(private readonly availability: DatabaseAvailability) {}

  /** Solo il database non raggiungibile (per i filtri che hanno già una risposta per gli altri errori). */
  handleUnavailable(exception: unknown, host: ArgumentsHost): boolean {
    const code = databaseUnavailableCode(exception);
    if (code === null) return false;
    const http = host.switchToHttp();
    this.availability.rejected(code, requestLabel(http.getRequest<RequestLike>()));
    this.reply(http.getResponse<JsonResponse>(), 503, DATABASE_UNAVAILABLE_BODY);
    return true;
  }

  /** Errore inatteso del database (non tradotto in errore di dominio). */
  handleUnexpected(exception: unknown, host: ArgumentsHost): boolean {
    const summary = summarizeDatabaseFailure(exception);
    if (summary === null) return false;
    const http = host.switchToHttp();
    const frames = applicationStack(exception);
    const line = describeDatabaseFailure(summary, requestLabel(http.getRequest<RequestLike>()));
    this.logger.error(frames.length > 0 ? `${line}\nTraccia dell'applicazione:\n${frames.map((frame) => `    ${frame}`).join('\n')}` : line);
    this.reply(http.getResponse<JsonResponse>(), 500, INTERNAL_ERROR_BODY);
    return true;
  }

  private reply(response: JsonResponse, status: number, body: unknown): void {
    if (response.headersSent) return;
    response.status(status).json(body);
  }
}
