import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { type Observable, tap } from 'rxjs';
import type { DatabaseService } from '../database/database.service.js';
import type { DatabaseAvailability } from './database-availability.js';

/**
 * Mentre il database risulta non raggiungibile, dopo ogni richiesta riuscita una lettura leggera conferma il ritorno e
 * fa scrivere la riga di ripresa. Con il database raggiungibile non fa nulla.
 */
export class DatabaseRecoveryInterceptor implements NestInterceptor {
  constructor(
    private readonly availability: DatabaseAvailability,
    private readonly database: DatabaseService,
  ) {}

  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      tap(() => {
        if (this.availability.unavailable) void this.availability.confirm(() => this.database.ping());
      }),
    );
  }
}
