import { describe, expect, it } from 'vitest';
import * as core from '../../core/src/notification-rules.js';
import { OPERATIONS } from '../../core/src/operations.js';
import {
  MAX_LIMIT,
  NOTIFICATION_GROUP_VALUES,
  NOTIFICATION_KIND_VALUES,
  NOTIFICATION_OPERATION,
  notificationListQuerySchema,
  notificationSettingsUpdateSchema,
  notificationTestSchema,
} from '../src/index.js';

const valid = {
  expectedVersion: 0,
  approvalsEnabled: true,
  uncertainEnabled: true,
  failuresEnabled: false,
  digestEnabled: true,
  quietStart: '21:00',
  quietEnd: '07:00',
  digestAt: '07:30',
};

describe('notifiche Telegram: contratti', () => {
  it('le copie dei tipi e dei gruppi coincidono con le regole di packages/core', () => {
    expect(NOTIFICATION_KIND_VALUES).toEqual(core.NOTIFICATION_KINDS);
    expect(NOTIFICATION_GROUP_VALUES).toEqual(core.NOTIFICATION_GROUPS);
    expect(OPERATIONS.find((o) => o.type === NOTIFICATION_OPERATION)).toMatchObject({ baseLevel: 'L0', effect: 'effect' });
  });

  it('preferenze: sostituzione completa con la versione letta, orari HH:MM', () => {
    expect(notificationSettingsUpdateSchema.parse(valid)).toEqual(valid);
    for (const body of [
      { ...valid, quietStart: '24:00' },
      { ...valid, digestAt: '7:30' },
      { ...valid, expectedVersion: -1 },
      { ...valid, expectedVersion: 1.5 },
      { ...valid, organizationId: '00000000-0000-4000-8000-000000000001' },
      { ...valid, version: 3 },
      { ...valid, approvalsEnabled: 'si' },
      (({ digestEnabled: _d, ...rest }) => rest)(valid),
    ]) {
      expect(notificationSettingsUpdateSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  it('elenco: filtri per tipo e stato, tetto comune delle pagine', () => {
    expect(notificationListQuerySchema.parse({ kind: 'digest', status: 'pending' })).toMatchObject({ kind: 'digest', status: 'pending', offset: 0 });
    expect(notificationListQuerySchema.safeParse({ kind: 'altro' }).success).toBe(false);
    expect(notificationListQuerySchema.safeParse({ status: 'SENT' }).success).toBe(false);
    expect(notificationListQuerySchema.safeParse({ limit: String(MAX_LIMIT + 1) }).success).toBe(false);
  });

  it('avviso di prova: nessun testo dal corpo', () => {
    expect(notificationTestSchema.parse(undefined)).toEqual({});
    expect(notificationTestSchema.parse({})).toEqual({});
    expect(notificationTestSchema.safeParse({ text: 'ciao' }).success).toBe(false);
  });
});

describe('avviso della forzatura dei modelli in scadenza', () => {
  it('tipo e gruppo nuovi; preferenza facoltativa: assente ⇒ resta il valore salvato', () => {
    expect(NOTIFICATION_KIND_VALUES).toContain('model_override_expiring');
    expect(NOTIFICATION_GROUP_VALUES).toContain('model_overrides');
    for (const kind of ['task_proposal_pending', 'task_closure_pending', 'task_questions_open', 'task_heartbeat_stopped', 'agent_report_skipped', 'connection_refused', 'connection_restored']) expect(NOTIFICATION_KIND_VALUES).toContain(kind);
    expect(NOTIFICATION_GROUP_VALUES).toContain('agent_tasks');
    const base = {
      expectedVersion: 1,
      approvalsEnabled: true,
      uncertainEnabled: true,
      failuresEnabled: true,
      digestEnabled: true,
      quietStart: '21:00',
      quietEnd: '07:00',
      digestAt: '07:30',
    };
    expect(notificationSettingsUpdateSchema.parse(base)).not.toHaveProperty('modelOverridesEnabled');
    expect(notificationSettingsUpdateSchema.parse({ ...base, modelOverridesEnabled: false })).toMatchObject({ modelOverridesEnabled: false });
    expect(notificationSettingsUpdateSchema.safeParse({ ...base, modelOverridesEnabled: 'no' }).success).toBe(false);
    expect(notificationListQuerySchema.parse({ kind: 'model_override_expiring' })).toMatchObject({ kind: 'model_override_expiring' });
  });
});
