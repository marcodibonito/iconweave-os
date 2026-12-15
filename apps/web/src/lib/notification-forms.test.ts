import { describe, expect, it } from 'vitest';
import { prepare } from './crm-forms';
import { FORM_SPECS } from './form-specs';
import { groupsTurnedOff, notificationSettingsSpec, readSettingsOutcome, SETTINGS_OUTCOMES } from './notification-forms';

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

const FULL = { expectedVersion: '3', approvalsEnabled: 'on', uncertainEnabled: 'on', failuresEnabled: 'on', digestEnabled: 'on', modelBudgetEnabled: 'on', agentReportsEnabled: 'on', modelOverridesEnabled: 'on', backupsEnabled: 'on', agentTasksEnabled: 'on', quietStart: '21:00', quietEnd: '07:00', digestAt: '07:30' };

describe('preferenze delle notifiche', () => {
  it('sostituzione completa: caselle non spuntate ⇒ false, orari come HH:MM, versione mostrata', () => {
    const { digestEnabled: _off, failuresEnabled: _off2, ...rest } = FULL;
    const result = prepare(notificationSettingsSpec, form(rest));
    expect(result.ok && result.input).toEqual({
      expectedVersion: 3,
      approvalsEnabled: true,
      uncertainEnabled: true,
      failuresEnabled: false,
      digestEnabled: false,
      modelBudgetEnabled: true,
      agentReportsEnabled: true,
      modelOverridesEnabled: true,
      backupsEnabled: true,
      agentTasksEnabled: true,
      quietStart: '21:00',
      quietEnd: '07:00',
      digestAt: '07:30',
    });
  });

  it('versione 0 (preferenze mai salvate) ammessa; versione mancante o malformata rifiutata', () => {
    expect(prepare(notificationSettingsSpec, form({ ...FULL, expectedVersion: '0' })).ok).toBe(true);
    expect(prepare(notificationSettingsSpec, form({ ...FULL, expectedVersion: '' })).ok).toBe(false);
    expect(prepare(notificationSettingsSpec, form({ ...FULL, expectedVersion: '1e3' })).ok).toBe(false);
  });

  it('orario malformato ⇒ errore accanto al campo', () => {
    const result = prepare(notificationSettingsSpec, form({ ...FULL, digestAt: '7:30' }));
    expect(!result.ok && result.state.fieldErrors.digestAt).toContain('HH:MM');
    const late = prepare(notificationSettingsSpec, form({ ...FULL, quietEnd: '24:00' }));
    expect(!late.ok && late.state.fieldErrors.quietEnd).toBeTruthy();
  });

  it('il riepilogo dentro il silenzio lo rifiuta l’API (422 con field), non il modulo', () => {
    expect(prepare(notificationSettingsSpec, form({ ...FULL, digestAt: '23:00' })).ok).toBe(true);
    expect(notificationSettingsSpec.fields).toContain('digestAt');
  });

  it('tipi spenti con questo invio, per la conferma', () => {
    const before = { approvalsEnabled: true, uncertainEnabled: true, failuresEnabled: false, digestEnabled: true, modelBudgetEnabled: true, agentReportsEnabled: true, modelOverridesEnabled: true, backupsEnabled: true, agentTasksEnabled: true };
    const { digestEnabled: _off, ...rest } = FULL;
    expect(groupsTurnedOff(before, form(rest))).toEqual(['digestEnabled']);
    expect(groupsTurnedOff(before, form(FULL))).toEqual([]);
  });

  it('esiti dopo il ricaricamento: solo i valori noti', () => {
    expect(readSettingsOutcome('preferenze-salvate')).toBe('preferenze-salvate');
    expect(readSettingsOutcome(['preferenze-in-conflitto'])).toBe('preferenze-in-conflitto');
    expect(readSettingsOutcome('<script>')).toBeNull();
    expect(readSettingsOutcome('toString')).toBeNull();
    expect(SETTINGS_OUTCOMES['preferenze-in-conflitto'].text).toContain('non sono state salvate');
  });

  it('il modulo è disponibile per nome al modulo nel browser', () => {
    expect(FORM_SPECS.notificationSettings).toBeDefined();
  });
});
