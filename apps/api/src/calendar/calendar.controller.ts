import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  type CalendarConnectionResponse,
  type CalendarDeadlineListQuery,
  calendarDeadlineListQuerySchema,
  type CalendarDeadlineStatusResponse,
  type CalendarSyncEnqueue,
  type CalendarSyncEnqueueResponse,
  calendarSyncEnqueueSchema,
  type CalendarSyncListQuery,
  calendarSyncListQuerySchema,
  type CalendarSyncRunResponse,
  type ListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { CalendarService } from './calendar.service.js';

/**
 * Calendario delle scadenze, riservato al proprietario; l'azienda viene dalla sessione. La richiesta accoda soltanto:
 * scrive il worker, tramite il Tool Gateway e con le capability concesse dal proprietario. Nessun `DELETE`, nessuna
 * credenziale, nessun identificativo vero del calendario nelle risposte.
 */
@Controller('calendar')
@UseGuards(OwnerSessionGuard)
export class CalendarController {
  constructor(@Inject(CalendarService) private readonly calendar: CalendarService) {}

  /** Accoda una sincronizzazione, o restituisce quella già attiva. */
  @Post('sync')
  @HttpCode(202)
  enqueue(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: calendarSyncEnqueueSchema }) _body: CalendarSyncEnqueue,
  ): Promise<CalendarSyncEnqueueResponse> {
    return this.calendar.enqueue(owner);
  }

  /** Stato del collegamento: permessi, configurazione, ultime sincronizzazioni, scadenze per stato. */
  @Get('connection')
  connection(@CurrentOwner() owner: OwnerContext): Promise<CalendarConnectionResponse> {
    return this.calendar.connection(owner);
  }

  @Get('sync-runs')
  listRuns(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: calendarSyncListQuerySchema }) query: CalendarSyncListQuery,
  ): Promise<ListResponse<CalendarSyncRunResponse>> {
    return this.calendar.listRuns(owner, query);
  }

  @Get('sync-runs/:id')
  getRun(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<CalendarSyncRunResponse> {
    return this.calendar.getRun(owner, id);
  }

  /** Scadenze rispetto al calendario (aperte, più quelle con un evento), con lo stato di ciascuna. */
  @Get('deadlines')
  listDeadlines(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: calendarDeadlineListQuerySchema }) query: CalendarDeadlineListQuery,
  ): Promise<ListResponse<CalendarDeadlineStatusResponse>> {
    return this.calendar.listDeadlines(owner, query);
  }

  @Get('deadlines/:deadlineId')
  getDeadline(@CurrentOwner() owner: OwnerContext, @Param('deadlineId') deadlineId: string): Promise<CalendarDeadlineStatusResponse> {
    return this.calendar.getDeadline(owner, deadlineId);
  }
}
