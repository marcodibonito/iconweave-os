import { BACKUP_RUN_ERROR_VALUES, CALENDAR_OUTCOME_CODES, IMPORT_OUTCOME_CODES, MAIL_OUTCOME_CODES } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SystemSleepPreview } from '../app/anteprima-stile/system-sleep-preview';
import { BackupStatusPill } from '../components/backups';
import { SyncRunStatusPill } from '../components/calendar';
import { ImportStatusPill } from '../components/invoices';
import { MailRunStatusPill } from '../components/mail';
import { backupStatusLabel } from './backup-labels';
import { isSystemSlept, SYSTEM_SLEPT_CODE, SYSTEM_SLEPT_MANUAL_TEXT, SYSTEM_SLEPT_STATUS, SYSTEM_SLEPT_TEXT, systemSleptText } from './system-sleep-labels';

// Esecuzioni interrotte dal sonno del computer (puntata 107): stesse parole nelle quattro pagine, mai come un guasto.

describe('sonno del computer', () => {
  it('il codice è quello dei contratti, in tutti e quattro gli elenchi', () => {
    for (const codes of [IMPORT_OUTCOME_CODES, MAIL_OUTCOME_CODES, CALENDAR_OUTCOME_CODES, BACKUP_RUN_ERROR_VALUES]) {
      expect(codes as readonly string[]).toContain(SYSTEM_SLEPT_CODE);
    }
    expect(isSystemSlept('SYSTEM_SLEPT')).toBe(true);
    expect(isSystemSlept('TIMEOUT')).toBe(false);
    expect(isSystemSlept(null)).toBe(false);
  });

  it('frase secondo chi l’ha chiesta', () => {
    expect(SYSTEM_SLEPT_TEXT).toBe('Interrotta dal sonno del computer: si riprova da sola appena il computer è sveglio.');
    expect(systemSleptText('schedule')).toBe(SYSTEM_SLEPT_TEXT);
    expect(systemSleptText('scheduled')).toBe(SYSTEM_SLEPT_TEXT);
    expect(systemSleptText('manual')).toBe(SYSTEM_SLEPT_MANUAL_TEXT);
  });

  it('pillola neutra al posto di «non riuscita»; un errore vero resta un errore', () => {
    expect(SYSTEM_SLEPT_STATUS.tone).toBe('neutral');
    const slept = { status: 'failed', outcomeCode: SYSTEM_SLEPT_CODE } as const;
    for (const markup of [
      renderToStaticMarkup(<ImportStatusPill run={slept} />),
      renderToStaticMarkup(<MailRunStatusPill run={slept} />),
      renderToStaticMarkup(<SyncRunStatusPill run={slept} />),
      renderToStaticMarkup(<BackupStatusPill run={{ kind: 'backup', status: 'failed', passed: null, errorCode: SYSTEM_SLEPT_CODE }} />),
    ]) {
      expect(markup).toContain('Interrotta dal sonno');
    }
    expect(renderToStaticMarkup(<ImportStatusPill run={{ status: 'failed', outcomeCode: 'UNAUTHORIZED' }} />)).not.toContain('sonno');
    expect(backupStatusLabel({ kind: 'backup', status: 'failed', passed: null, errorCode: 'DUMP_FAILED' })).not.toEqual(SYSTEM_SLEPT_STATUS);
    expect(backupStatusLabel({ kind: 'restore_test', status: 'failed', passed: false, errorCode: SYSTEM_SLEPT_CODE })).toEqual(SYSTEM_SLEPT_STATUS);
  });

  it('demo: le quattro esecuzioni, le due frasi e nessuna parola di verdetto', () => {
    const markup = renderToStaticMarkup(<SystemSleepPreview />);
    expect(markup.match(/Interrotta dal sonno</g)).toHaveLength(4);
    expect(markup).toContain(SYSTEM_SLEPT_TEXT);
    expect(markup).toContain(SYSTEM_SLEPT_MANUAL_TEXT);
    expect(markup).not.toMatch(/superat|promoss|pronto per il rilascio/i);
  });
});
