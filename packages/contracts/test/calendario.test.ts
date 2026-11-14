import { describe, expect, it } from 'vitest';
import {
  CALENDAR_OPERATIONS,
  CALENDAR_RESOURCE,
  calendarDeadlineListQuerySchema,
  calendarSyncEnqueueSchema,
  calendarSyncJobSchema,
  calendarSyncListQuerySchema,
} from '../src/index.js';

// Contratti del calendario delle scadenze: richieste e lavoro in coda.

describe('calendario delle scadenze', () => {
  it('risorsa come alias, mai un indirizzo; operazioni: due letture e tre scritture', () => {
    expect(CALENDAR_RESOURCE).toBe('calendar:scadenze');
    expect(CALENDAR_OPERATIONS).toEqual([
      'calendar.events.list',
      'calendar.event.get',
      'calendar.event.create',
      'calendar.event.update',
      'calendar.event.cancel',
    ]);
  });

  it('la richiesta di sincronizzazione non ha parametri', () => {
    expect(calendarSyncEnqueueSchema.parse(undefined)).toEqual({});
    expect(calendarSyncEnqueueSchema.parse({})).toEqual({});
    expect(calendarSyncEnqueueSchema.safeParse({ calendarId: 'personale' }).success).toBe(false);
  });

  it('elenchi con pagine e filtri ammessi', () => {
    expect(calendarSyncListQuerySchema.parse({ status: 'failed' })).toMatchObject({ status: 'failed', limit: 50, offset: 0 });
    expect(calendarSyncListQuerySchema.safeParse({ status: 'boh' }).success).toBe(false);
    expect(calendarDeadlineListQuerySchema.parse({ state: 'uncertain', limit: '5' })).toMatchObject({ state: 'uncertain', limit: 5 });
    expect(calendarDeadlineListQuerySchema.safeParse({ state: 'cancellata' }).success).toBe(false);
    expect(calendarDeadlineListQuerySchema.safeParse({ altro: '1' }).success).toBe(false);
  });

  it('il lavoro in coda porta solo identificativi', () => {
    const job = { organizationId: '0f8e2b1c-3d4a-4b5c-8d9e-0a1b2c3d4e5f', runId: '11111111-2222-4333-8444-555555555555' };
    expect(calendarSyncJobSchema.parse(job)).toEqual(job);
    expect(calendarSyncJobSchema.safeParse({ ...job, token: 'x' }).success).toBe(false);
    expect(calendarSyncJobSchema.safeParse({ ...job, runId: 'x' }).success).toBe(false);
  });
});
