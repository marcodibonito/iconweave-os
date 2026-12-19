import {
  BACKUP_ATTENTION_VALUES,
  BACKUP_CONFIG_ISSUE_VALUES,
  BACKUP_PROPOSED_SETTINGS_VALUES,
  BACKUP_RESTORE_CHECK_VALUES,
  BACKUP_RPO_HOURS_VALUE,
  BACKUP_RTO_HOURS_VALUE,
  BACKUP_RUN_ERROR_VALUES,
  BACKUP_RUN_KIND_VALUES,
  BACKUP_RUN_ORIGIN_VALUES,
  BACKUP_RUN_STATUS_VALUES,
  BACKUP_SETTINGS_LIMITS,
  BACKUP_TURN_STATE_VALUES,
  BACKUP_UNSCHEDULED_STALE_DAYS_VALUE,
  backupSettingsUpdateSchema,
} from '@iconweave/contracts';
import {
  BACKUP_ATTENTION_CODES,
  BACKUP_CONFIG_ISSUES,
  BACKUP_ERROR_CODES,
  BACKUP_KEEP_COUNT_RANGE,
  BACKUP_PROPOSED_SETTINGS,
  BACKUP_RESTORE_CHECK_CODES,
  BACKUP_RESTORE_EVERY_RANGE,
  BACKUP_RPO_HOURS,
  BACKUP_RTO_HOURS,
  BACKUP_RUN_KINDS,
  BACKUP_RUN_ORIGINS,
  BACKUP_RUN_STATUSES,
  BACKUP_TURN_STATES,
  BACKUP_UNSCHEDULED_STALE_DAYS,
} from '@iconweave/core';
import { describe, expect, it } from 'vitest';

// T12 · Le copie dei contratti (che non dipendono da core) restano uguali alle regole pure di core.
describe('T12 · backup: copie dei contratti', () => {
  it('insiemi chiusi uguali a core', () => {
    expect([...BACKUP_RUN_KIND_VALUES]).toEqual([...BACKUP_RUN_KINDS]);
    expect([...BACKUP_RUN_ORIGIN_VALUES]).toEqual([...BACKUP_RUN_ORIGINS]);
    expect([...BACKUP_RUN_STATUS_VALUES]).toEqual([...BACKUP_RUN_STATUSES]);
    expect([...BACKUP_RUN_ERROR_VALUES]).toEqual([...BACKUP_ERROR_CODES]);
    expect([...BACKUP_RESTORE_CHECK_VALUES]).toEqual([...BACKUP_RESTORE_CHECK_CODES]);
    expect([...BACKUP_CONFIG_ISSUE_VALUES]).toEqual([...BACKUP_CONFIG_ISSUES]);
    expect([...BACKUP_ATTENTION_VALUES]).toEqual([...BACKUP_ATTENTION_CODES]);
    expect([...BACKUP_TURN_STATE_VALUES]).toEqual([...BACKUP_TURN_STATES]);
  });

  it('valori proposti, obiettivi e limiti uguali a core', () => {
    expect(BACKUP_PROPOSED_SETTINGS_VALUES).toEqual(BACKUP_PROPOSED_SETTINGS);
    expect(BACKUP_RPO_HOURS_VALUE).toBe(BACKUP_RPO_HOURS);
    expect(BACKUP_RTO_HOURS_VALUE).toBe(BACKUP_RTO_HOURS);
    expect(BACKUP_UNSCHEDULED_STALE_DAYS_VALUE).toBe(BACKUP_UNSCHEDULED_STALE_DAYS);
    expect([BACKUP_SETTINGS_LIMITS.keepMin, BACKUP_SETTINGS_LIMITS.keepMax]).toEqual([BACKUP_KEEP_COUNT_RANGE.min, BACKUP_KEEP_COUNT_RANGE.max]);
    expect([BACKUP_SETTINGS_LIMITS.everyMin, BACKUP_SETTINGS_LIMITS.everyMax]).toEqual([BACKUP_RESTORE_EVERY_RANGE.min, BACKUP_RESTORE_EVERY_RANGE.max]);
  });

  it('lo schema delle impostazioni rifiuta campi in più e ore malformate', () => {
    const base = { expectedVersion: 0, enabled: true, dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7 };
    expect(backupSettingsUpdateSchema.safeParse(base).success).toBe(true);
    expect(backupSettingsUpdateSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
    expect(backupSettingsUpdateSchema.safeParse({ ...base, dailyTime: '3:00' }).success).toBe(false);
    expect(backupSettingsUpdateSchema.safeParse({ ...base, keepCount: 91 }).success).toBe(false);
  });
});
