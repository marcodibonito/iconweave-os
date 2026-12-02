import { describe, expect, it } from 'vitest';
import {
  DOMAIN_EVENT_TOPICS,
  RETENTION_RUN_QUEUE_OPTIONS,
  RETENTION_TICK_CRON,
  RETENTION_TICK_QUEUE_OPTIONS,
  retentionJobSchema,
  retentionPreviewQuerySchema,
  retentionRunCreateSchema,
  retentionRunsQuerySchema,
  retentionSettingsUpdateSchema,
} from '../src/index.js';

describe('conservazione: schemi', () => {
  it('impostazioni: giorni interi da 1 a 365, versione, motivo facoltativo, nient’altro', () => {
    expect(retentionSettingsUpdateSchema.parse({ expectedVersion: 0, domainEventsDays: 30 })).toMatchObject({ domainEventsDays: 30 });
    expect(retentionSettingsUpdateSchema.parse({ expectedVersion: 2, domainEventsDays: 365, reason: 'Motivo' }).reason).toBe('Motivo');
    for (const bad of [0, 366, 1.5, '30']) {
      expect(retentionSettingsUpdateSchema.safeParse({ expectedVersion: 0, domainEventsDays: bad }).success).toBe(false);
    }
    expect(retentionSettingsUpdateSchema.safeParse({ expectedVersion: -1, domainEventsDays: 30 }).success).toBe(false);
    expect(retentionSettingsUpdateSchema.safeParse({ expectedVersion: 0, domainEventsDays: 30, workerInstanceDays: 1 }).success).toBe(false);
    expect(retentionSettingsUpdateSchema.safeParse({ expectedVersion: 0, domainEventsDays: 30, reason: 'x'.repeat(501) }).success).toBe(false);
  });

  it('anteprima, elenco, richiesta e lavoro', () => {
    expect(retentionPreviewQuerySchema.parse({ days: '30' })).toEqual({ days: 30 });
    expect(retentionPreviewQuerySchema.safeParse({ days: '0' }).success).toBe(false);
    expect(retentionPreviewQuerySchema.safeParse({ days: 'abc' }).success).toBe(false);
    expect(retentionRunsQuerySchema.parse({ status: 'failed' })).toMatchObject({ status: 'failed', limit: 50, offset: 0 });
    expect(retentionRunsQuerySchema.safeParse({ status: 'altro' }).success).toBe(false);
    expect(retentionRunCreateSchema.safeParse({ days: 3 }).success).toBe(false);
    expect(retentionJobSchema.safeParse({ runId: '00000000-0000-4000-8000-000000000000' }).success).toBe(true);
    expect(retentionJobSchema.safeParse({ runId: 'x', organizationId: 'y' }).success).toBe(false);
  });

  it('code: nessun nuovo tentativo; giro orario al minuto 30; argomento degli eventi', () => {
    expect(RETENTION_RUN_QUEUE_OPTIONS.retryLimit).toBe(0);
    expect(RETENTION_TICK_QUEUE_OPTIONS).toMatchObject({ policy: 'stately', retryLimit: 0 });
    expect(RETENTION_TICK_CRON).toBe('30 * * * *');
    expect(DOMAIN_EVENT_TOPICS).toContain('retention');
  });
});
