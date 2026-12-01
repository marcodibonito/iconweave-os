import { RETENTION_RUN_ERROR_VALUES, RETENTION_RUN_STATUS_VALUES } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEMO_RETENTION_FAILED,
  DEMO_RETENTION_GOOD,
  DEMO_RETENTION_NO_SETTINGS,
  DEMO_RETENTION_PREVIEW,
  DEMO_RETENTION_RUNS,
} from '../app/anteprima-stile/retention-preview-data';
import { prepare } from './crm-forms';
import { retentionSettingsSpec } from './retention-forms';
import {
  RETENTION_ERROR_TEXT,
  RETENTION_STATUS,
  bytesText,
  readRetentionDays,
  readRetentionOutcome,
  retentionConflictOutcome,
  retentionDeletedText,
  retentionErrorText,
  retentionHeadline,
  retentionRunConfirm,
  retentionSettingsConfirm,
  retentionSettingsText,
  retentionSummaryText,
  retentionWatch,
} from './retention-labels';

// Conservazione dei dati vista dall'interfaccia: parole per ogni codice, valore proposto detto tale, conferme con il
// numero di righe che si toglierebbero oggi, righe di Home e Impostazioni solo per una pulizia non riuscita.

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe('etichette della conservazione', () => {
  it('ogni stato e ogni errore ha le sue parole', () => {
    for (const status of RETENTION_RUN_STATUS_VALUES) expect(RETENTION_STATUS[status].label).not.toBe('');
    for (const code of RETENTION_RUN_ERROR_VALUES) expect(retentionErrorText(code)).toBe(RETENTION_ERROR_TEXT[code]);
    expect(retentionErrorText(null)).toBeNull();
    expect(retentionErrorText('ALTRO')).toBe('Errore ALTRO');
  });

  it('senza scelta: il valore proposto è detto «proposto, non approvato»', () => {
    expect(retentionHeadline(DEMO_RETENTION_NO_SETTINGS.settings).tone).toBe('warning');
    const text = retentionSettingsText(DEMO_RETENTION_NO_SETTINGS.settings);
    expect(text).toContain('nessun evento si toglie');
    expect(text).toContain('proposto, non approvato');
    expect(retentionSettingsText(DEMO_RETENTION_GOOD.settings)).toContain('ultimi 30 giorni');
  });

  it('righe tolte in parole, tetto raggiunto e parte di sistema', () => {
    expect(retentionDeletedText(DEMO_RETENTION_RUNS[0]!)).toBe('1.284 eventi tolti');
    expect(retentionDeletedText(DEMO_RETENTION_RUNS[1]!)).toContain('tetto raggiunto');
    expect(retentionDeletedText({ scope: 'system', domainEventsDeleted: 0, workerInstancesDeleted: 1, moreRemaining: false })).toBe('1 avvio del worker tolto');
    expect(bytesText(512)).toBe('512 byte');
    expect(bytesText(5_242_880)).toBe('5 MB');
  });

  it('conferme: quante righe si toglierebbero oggi e il verso del cambio', () => {
    const first = retentionSettingsConfirm(DEMO_RETENTION_PREVIEW, null);
    expect(first.message).toContain('prima scelta');
    expect(first.message).toContain('eventi su 18.402');
    expect(retentionSettingsConfirm(DEMO_RETENTION_PREVIEW, 30).message).toContain('Scende da 30 a 7 giorni');
    expect(retentionSettingsConfirm({ ...DEMO_RETENTION_PREVIEW, days: 60 }, 30).message).toContain('Sale da 30 a 60 giorni');
    expect(retentionSettingsConfirm({ ...DEMO_RETENTION_PREVIEW, days: 30 }, 30).message).toContain('come adesso');
    expect(retentionRunConfirm(DEMO_RETENTION_GOOD).message).toContain('214 eventi su 18.402');
  });

  it('Home e riepilogo: solo con l’ultima pulizia non riuscita', () => {
    expect(retentionWatch(DEMO_RETENTION_GOOD)).toBeNull();
    expect(retentionWatch(DEMO_RETENTION_NO_SETTINGS)).toBeNull();
    expect(retentionSummaryText(DEMO_RETENTION_GOOD)).toBeNull();
    expect(retentionWatch(DEMO_RETENTION_FAILED)).toMatchObject({ title: 'Pulizia dei dati non riuscita', tone: 'danger' });
    expect(retentionSummaryText(DEMO_RETENTION_FAILED)).toContain('si è fermato in ordine');
  });

  it('esiti e giorni dall’indirizzo: solo valori noti', () => {
    expect(readRetentionOutcome('pulizia-accodata')).toBe('pulizia-accodata');
    expect(readRetentionOutcome('<script>')).toBeNull();
    expect(readRetentionOutcome('toString')).toBeNull();
    expect(retentionConflictOutcome('RETENTION_RUN_PENDING')).toBe('gia-in-corso');
    expect(retentionConflictOutcome('RETENTION_SETTINGS_VERSION_CONFLICT')).toBe('impostazioni-in-conflitto');
    expect(retentionConflictOutcome('RETENTION_SETTINGS_INVALID')).toBeNull();
    expect(readRetentionDays('30')).toBe(30);
    expect(readRetentionDays(['7', '9'])).toBe(7);
    for (const bad of ['0', '366', '1.5', '-3', 'trenta', '0030', undefined]) expect(readRetentionDays(bad)).toBeNull();
  });

  it('modulo: giorni e versione al corpo; motivo vuoto tolto; giorni fuori dai limiti rifiutati sul campo', () => {
    const ok = prepare(retentionSettingsSpec, form({ expectedVersion: '2', domainEventsDays: '7', reason: ' Basta una settimana ' }));
    expect(ok).toEqual({ ok: true, input: { expectedVersion: 2, domainEventsDays: 7, reason: 'Basta una settimana' } });
    const noReason = prepare(retentionSettingsSpec, form({ expectedVersion: '0', domainEventsDays: '30', reason: '  ' }));
    expect(noReason).toEqual({ ok: true, input: { expectedVersion: 0, domainEventsDays: 30 } });
    const bad = prepare(retentionSettingsSpec, form({ expectedVersion: '0', domainEventsDays: '400' }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.state.fieldErrors)).toContain('domainEventsDays');
  });
});
