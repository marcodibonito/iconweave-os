import {
  BACKUP_ATTENTION_VALUES,
  BACKUP_CONFIG_ISSUE_VALUES,
  BACKUP_RESTORE_CHECK_VALUES,
  BACKUP_RUN_ERROR_VALUES,
  BACKUP_RUN_STATUS_VALUES,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEMO_SUMMARY_GOOD,
  DEMO_SUMMARY_NOT_CONFIGURED,
  DEMO_SUMMARY_TAMPERED,
} from '../app/anteprima-stile/backup-preview-data';
import { prepare } from './crm-forms';
import { backupSettingsSpec } from './backup-forms';
import {
  BACKUP_ATTENTION_TEXT,
  BACKUP_CHECK_TEXT,
  BACKUP_CONFIG_ISSUE_TEXT,
  BACKUP_ERROR_TEXT,
  BACKUP_STATUS,
  backupCheckDetail,
  backupConflictOutcome,
  backupStatusLabel,
  backupSteps,
  backupSummaryText,
  backupWatch,
  durationText,
  readBackupOutcome,
  rpoText,
  rtoText,
} from './backup-labels';
import { FORM_SPECS } from './form-specs';

// T12 · Backup visti dall'interfaccia: parole di ogni codice, passi onesti, RPO e RTO, righe di Home e Impostazioni,
// moduli e esiti. Nessuno stato ricavato: solo i codici dell'API tradotti.

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

describe('T12 · backup: parole', () => {
  it('ogni codice chiuso ha le sue parole', () => {
    for (const code of BACKUP_RUN_ERROR_VALUES) expect(BACKUP_ERROR_TEXT[code], code).toBeTruthy();
    for (const code of BACKUP_RESTORE_CHECK_VALUES) expect(BACKUP_CHECK_TEXT[code], code).toBeTruthy();
    for (const code of BACKUP_CONFIG_ISSUE_VALUES) expect(BACKUP_CONFIG_ISSUE_TEXT[code], code).toBeTruthy();
    for (const code of BACKUP_ATTENTION_VALUES) expect(BACKUP_ATTENTION_TEXT[code], code).toBeTruthy();
    for (const status of BACKUP_RUN_STATUS_VALUES) expect(BACKUP_STATUS[status].label, status).toBeTruthy();
  });

  it('una prova completata ma con un controllo fallito non è «riuscita»', () => {
    expect(backupStatusLabel({ kind: 'restore_test', status: 'completed', passed: true }).label).toBe('Ripristino riuscito');
    expect(backupStatusLabel({ kind: 'restore_test', status: 'completed', passed: false }).tone).toBe('danger');
    expect(backupStatusLabel({ kind: 'backup', status: 'completed', passed: null }).label).toBe('Riuscita');
  });

  it('controlli: atteso e trovato; RTO in minuti', () => {
    expect(backupCheckDetail({ code: 'TABLES', ok: false, expected: 88, found: 87 })).toBe('Atteso 88, trovato 87');
    expect(backupCheckDetail({ code: 'RTO', ok: true, expected: 28_800_000, found: 96_000 })).toBe('2 min su un massimo di 480 min');
    expect(backupCheckDetail({ code: 'READ_AUDIT', ok: true, expected: null, found: null })).toBe('Superato');
    expect(durationText(72_000)).toBe('1 min');
    expect(durationText(1_200)).toBe('1 s');
    expect(durationText(null)).toBe('—');
  });

  it('i testi non contengono valori segreti né percorsi: solo nomi delle variabili', () => {
    const all = [...Object.values(BACKUP_ERROR_TEXT), ...Object.values(BACKUP_CONFIG_ISSUE_TEXT)].join(' ');
    expect(all).not.toMatch(/\/Users\//);
    expect(all).toContain('pnpm backup:setup');
  });
});

describe('T12 · backup: passi e obiettivi', () => {
  it('non configurati: i passi della configurazione mancano con che cosa fare', () => {
    const steps = backupSteps(DEMO_SUMMARY_NOT_CONFIGURED);
    expect(steps.map((step) => [step.key, step.state])).toEqual([
      ['key', 'missing'],
      ['dir', 'done'],
      ['commands', 'missing'],
      ['copy', 'missing'],
      ['restore', 'missing'],
    ]);
    expect(steps[2]?.todo).toHaveLength(2);
  });

  it('stato mai dichiarato dal worker: «non ancora noto», mai «fatto»', () => {
    const steps = backupSteps({ ...DEMO_SUMMARY_NOT_CONFIGURED, connection: { configured: null, issues: [], keyFingerprint: null, declaredAt: null } });
    expect(steps.slice(0, 3).every((step) => step.state === 'unknown')).toBe(true);
  });

  it('RPO e RTO in parole, dai valori dell’API', () => {
    expect(rpoText(DEMO_SUMMARY_GOOD)).toMatchObject({ tone: 'success' });
    expect(rpoText(DEMO_SUMMARY_GOOD).text).toContain('6 ore fa');
    expect(rpoText(DEMO_SUMMARY_NOT_CONFIGURED).tone).toBe('danger');
    expect(rtoText(DEMO_SUMMARY_GOOD).text).toContain('entro l’RTO proposto di 8 ore');
    expect(rtoText(DEMO_SUMMARY_TAMPERED).tone).toBe('danger');
  });

  it('Home: riga solo con qualcosa da guardare; rossa per un errore', () => {
    expect(backupWatch(DEMO_SUMMARY_GOOD)).toBeNull();
    expect(backupWatch(DEMO_SUMMARY_TAMPERED)).toMatchObject({ title: 'Backup da guardare', tone: 'danger' });
    expect(backupWatch(DEMO_SUMMARY_NOT_CONFIGURED)).toMatchObject({ title: 'Backup da configurare', tone: 'warning', meta: 'Copia non ancora esterna' });
  });

  it('riepilogo di Impostazioni: dice sempre che la copia non è esterna', () => {
    expect(backupSummaryText(DEMO_SUMMARY_NOT_CONFIGURED)).toBe('Non configurati: nessuna copia del database');
    expect(backupSummaryText(DEMO_SUMMARY_GOOD)).toContain('copia non ancora esterna');
  });
});

describe('T12 · backup: moduli ed esiti', () => {
  const FULL = { expectedVersion: '0', enabled: 'on', dailyTime: '03:00', keepCount: '14', restoreTestEveryDays: '7', reason: '' };

  it('impostazioni: casella, ora, interi, motivo facoltativo', () => {
    const result = prepare(backupSettingsSpec, form(FULL));
    expect(result.ok && result.input).toEqual({ expectedVersion: 0, enabled: true, dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7 });
    const { enabled: _off, ...rest } = FULL;
    const off = prepare(backupSettingsSpec, form({ ...rest, reason: ' Spenta per prova ' }));
    expect(off.ok && off.input).toMatchObject({ enabled: false, reason: 'Spenta per prova' });
  });

  it('valori sbagliati ⇒ errore accanto al campo', () => {
    const time = prepare(backupSettingsSpec, form({ ...FULL, dailyTime: '3:00' }));
    expect(!time.ok && time.state.fieldErrors.dailyTime).toBeTruthy();
    const keep = prepare(backupSettingsSpec, form({ ...FULL, keepCount: '0' }));
    expect(!keep.ok && keep.state.fieldErrors.keepCount).toBeTruthy();
    const every = prepare(backupSettingsSpec, form({ ...FULL, restoreTestEveryDays: 'sette' }));
    expect(!every.ok && every.state.fieldErrors.restoreTestEveryDays).toBeTruthy();
  });

  it('esiti: solo i valori noti; i conflitti dell’API ricaricano la pagina', () => {
    expect(readBackupOutcome('copia-accodata')).toBe('copia-accodata');
    expect(readBackupOutcome(['prova-accodata'])).toBe('prova-accodata');
    expect(readBackupOutcome('<script>')).toBeNull();
    expect(readBackupOutcome('toString')).toBeNull();
    expect(backupConflictOutcome('BACKUP_RUN_PENDING')).toBe('gia-in-corso');
    expect(backupConflictOutcome('BACKUP_NOT_CONFIGURED')).toBe('non-configurati');
    expect(backupConflictOutcome('BACKUP_NOT_RESTORABLE')).toBe('non-provabile');
    expect(backupConflictOutcome('BACKUP_SETTINGS_VERSION_CONFLICT')).toBe('impostazioni-in-conflitto');
    expect(backupConflictOutcome('BACKUP_SETTINGS_INVALID')).toBeNull();
  });

  it('i moduli sono disponibili per nome al modulo nel browser', () => {
    expect(FORM_SPECS.backupCreate).toBeDefined();
    expect(FORM_SPECS.backupRestoreTest).toBeDefined();
    expect(FORM_SPECS.backupSettings).toBeDefined();
  });
});
