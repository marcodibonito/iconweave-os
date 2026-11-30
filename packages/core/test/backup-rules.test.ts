import { describe, expect, it } from 'vitest';
import {
  BACKUP_ATTENTION_CODES,
  BACKUP_ERROR_CODES,
  BACKUP_HEADER_BYTES,
  BACKUP_PROPOSED_SETTINGS,
  BACKUP_RESTORE_CHECK_CODES,
  BACKUP_RPO_HOURS,
  BACKUP_RTO_HOURS,
  BACKUP_RUN_TRANSITIONS,
  backupAttention,
  backupDueDate,
  backupFileName,
  backupFilesToRemove,
  backupKeyFingerprint,
  checkBackupSettings,
  decodeBackupHeader,
  encodeBackupHeader,
  isBackupFileName,
  nextBackupAt,
  parseBackupKey,
  restoreChecksPassed,
  restoreDatabaseName,
  restoreTargetAllowed,
  restoreTestDue,
  restoreTestRecent,
  withinRpo,
  withinRto,
} from '../src/index.js';

// Regole pure dei backup cifrati e della prova di ripristino (T12, baseline sezione 23).

const KEY = new Uint8Array(32).fill(7);
const HOUR = 3_600_000;
/** Lunedì 30/11/2026, 03:10 a Roma (02:10 UTC). */
const T = new Date('2026-11-30T02:10:00.000Z');
const on = { enabled: true, dailyTime: '03:00' };

describe('chiave e testata', () => {
  it('impronta: 16 cifre esadecimali, stabile, diversa per chiavi diverse; mai la chiave', () => {
    const fp = backupKeyFingerprint(KEY);
    expect(fp).toMatch(/^[0-9a-f]{16}$/);
    expect(backupKeyFingerprint(KEY)).toBe(fp);
    expect(backupKeyFingerprint(new Uint8Array(32).fill(8))).not.toBe(fp);
    expect(fp).not.toContain(Buffer.from(KEY).toString('hex').slice(0, 16));
    expect(() => backupKeyFingerprint(new Uint8Array(31))).toThrow();
  });

  it('chiave dal .env: base64 di 32 byte, anche base64url; il resto è null', () => {
    const b64 = Buffer.from(KEY).toString('base64');
    expect(parseBackupKey(b64)).toEqual(KEY);
    expect(parseBackupKey(Buffer.from(KEY).toString('base64url'))).toEqual(KEY);
    expect(parseBackupKey(` ${b64} `)).toEqual(KEY);
    expect(parseBackupKey('')).toBeNull();
    expect(parseBackupKey(undefined)).toBeNull();
    expect(parseBackupKey(Buffer.alloc(16).toString('base64'))).toBeNull();
    expect(parseBackupKey('non è base64!')).toBeNull();
  });

  it('testata: IWBK, versione 1, impronta, IV; letta di nuovo uguale; alterata ⇒ FILE_TAMPERED', () => {
    const iv = new Uint8Array(12).fill(3);
    const header = encodeBackupHeader({ fingerprint: backupKeyFingerprint(KEY), iv });
    expect(header.length).toBe(BACKUP_HEADER_BYTES);
    expect(header.subarray(0, 4).toString('ascii')).toBe('IWBK');
    expect(header[4]).toBe(1);
    expect(decodeBackupHeader(header)).toEqual({ ok: true, version: 1, fingerprint: backupKeyFingerprint(KEY), iv: Buffer.from(iv) });
    const wrongMagic = Buffer.from(header);
    wrongMagic[0] = 0x58;
    expect(decodeBackupHeader(wrongMagic)).toEqual({ ok: false, code: 'FILE_TAMPERED' });
    const wrongVersion = Buffer.from(header);
    wrongVersion[4] = 2;
    expect(decodeBackupHeader(wrongVersion)).toEqual({ ok: false, code: 'FILE_TAMPERED' });
    expect(decodeBackupHeader(header.subarray(0, 10))).toEqual({ ok: false, code: 'FILE_TAMPERED' });
    expect(() => encodeBackupHeader({ fingerprint: 'xyz', iv })).toThrow();
    expect(() => encodeBackupHeader({ fingerprint: backupKeyFingerprint(KEY), iv: new Uint8Array(8) })).toThrow();
  });
});

describe('nome del file e rotazione', () => {
  it('nome in UTC con l’id breve; solo questi nomi sono copie', () => {
    const name = backupFileName(new Date('2026-11-30T02:05:09.000Z'), 'ABCDEF12-3456-4789-8abc-def012345678');
    expect(name).toBe('iconweave-20261130-020509-abcdef12.iwbk');
    expect(isBackupFileName(name)).toBe(true);
    expect(isBackupFileName(`${name}.part`)).toBe(false);
    expect(isBackupFileName('note.txt')).toBe(false);
    expect(isBackupFileName('iconweave-20261130-020509-abcdef12.iwbk.dec')).toBe(false);
    expect(() => backupFileName(new Date(), 'zz')).toThrow();
  });

  it('toglie solo le copie oltre le più recenti da tenere, mai altri file né quelle protette', () => {
    const files = [
      'iconweave-20261128-030000-aaaaaaaa.iwbk',
      'iconweave-20261130-030000-cccccccc.iwbk',
      'iconweave-20261129-030000-bbbbbbbb.iwbk',
      'iconweave-20261127-030000-dddddddd.iwbk',
      'appunti.txt',
      'iconweave-20261126-030000-eeeeeeee.iwbk.part',
      'iconweave-20261126-030000-eeeeeeee.iwbk',
    ];
    expect(backupFilesToRemove(files, 2)).toEqual([
      'iconweave-20261128-030000-aaaaaaaa.iwbk',
      'iconweave-20261127-030000-dddddddd.iwbk',
      'iconweave-20261126-030000-eeeeeeee.iwbk',
    ]);
    expect(backupFilesToRemove(files, 14)).toEqual([]);
    expect(backupFilesToRemove(files, 1, ['iconweave-20261127-030000-dddddddd.iwbk'])).not.toContain('iconweave-20261127-030000-dddddddd.iwbk');
    expect(() => backupFilesToRemove(files, 0)).toThrow();
  });
});

describe('database della prova', () => {
  it('nome casuale col prefisso; mai il database configurato', () => {
    const name = restoreDatabaseName('0123456789abcdef');
    expect(name).toBe('iw_restore_0123456789abcdef');
    expect(restoreTargetAllowed(name, 'iconweave')).toBe(true);
    expect(restoreTargetAllowed('iconweave', 'iconweave')).toBe(false);
    expect(restoreTargetAllowed(name, name.toUpperCase())).toBe(false);
    expect(restoreTargetAllowed('iw_restore_x; drop database iconweave', 'iconweave')).toBe(false);
    expect(() => restoreDatabaseName('xyz')).toThrow();
  });
});

describe('impostazioni e pianificazione', () => {
  it('valori proposti; controllo dei campi', () => {
    expect(BACKUP_PROPOSED_SETTINGS).toEqual({ dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7 });
    const ok = { enabled: true, dailyTime: '03:00', keepCount: 14, restoreTestEveryDays: 7 };
    expect(checkBackupSettings(ok)).toEqual({ ok: true });
    expect(checkBackupSettings({ ...ok, dailyTime: '24:00' })).toMatchObject({ ok: false, field: 'dailyTime' });
    expect(checkBackupSettings({ ...ok, keepCount: 0 })).toMatchObject({ ok: false, field: 'keepCount' });
    expect(checkBackupSettings({ ...ok, keepCount: 91 })).toMatchObject({ ok: false, field: 'keepCount' });
    expect(checkBackupSettings({ ...ok, restoreTestEveryDays: 1.5 })).toMatchObject({ ok: false, field: 'restoreTestEveryDays' });
  });

  it('copia dovuta solo nella finestra del giorno, a Roma, accesa; nessun recupero', () => {
    expect(backupDueDate(T, on)).toBe('2026-11-30');
    expect(backupDueDate(T, { ...on, enabled: false })).toBeNull();
    expect(backupDueDate(new Date('2026-11-30T01:59:00.000Z'), on)).toBeNull();
    expect(backupDueDate(new Date('2026-11-30T04:00:00.000Z'), on)).toBeNull();
    expect(backupDueDate(T, { ...on, dailyTime: 'xx' })).toBeNull();
    expect(nextBackupAt(T, on)?.toISOString()).toBe('2026-12-01T02:00:00.000Z');
    expect(nextBackupAt(T, { ...on, enabled: false })).toBeNull();
  });

  it('prova automatica dovuta nel turno se l’ultima riuscita è di almeno N giorni fa, o mai', () => {
    expect(restoreTestDue({ turnDate: null, lastPassedAt: null, everyDays: 7 })).toBe(false);
    expect(restoreTestDue({ turnDate: '2026-11-30', lastPassedAt: null, everyDays: 7 })).toBe(true);
    expect(restoreTestDue({ turnDate: '2026-11-30', lastPassedAt: new Date('2026-11-23T02:30:00Z'), everyDays: 7 })).toBe(true);
    expect(restoreTestDue({ turnDate: '2026-11-30', lastPassedAt: new Date('2026-11-24T02:30:00Z'), everyDays: 7 })).toBe(false);
  });

  it('RPO 24 ore e RTO 8 ore, confronti esatti; prova recente', () => {
    expect(BACKUP_RPO_HOURS).toBe(24);
    expect(BACKUP_RTO_HOURS).toBe(8);
    expect(withinRpo(new Date(T.getTime() - 24 * HOUR), T)).toBe(true);
    expect(withinRpo(new Date(T.getTime() - 24 * HOUR - 1), T)).toBe(false);
    expect(withinRpo(null, T)).toBe(false);
    expect(withinRto(8 * HOUR)).toBe(true);
    expect(withinRto(8 * HOUR + 1)).toBe(false);
    expect(restoreTestRecent(new Date(T.getTime() - 7 * 24 * HOUR), T, 7)).toBe(true);
    expect(restoreTestRecent(new Date(T.getTime() - 7 * 24 * HOUR - 1), T, 7)).toBe(false);
    expect(restoreTestRecent(null, T, 7)).toBe(false);
  });
});

describe('controlli, stati e riepilogo', () => {
  it('transizioni chiuse: finiti immutabili', () => {
    expect(BACKUP_RUN_TRANSITIONS).toEqual({ queued: ['running', 'failed'], running: ['completed', 'failed'], completed: [], failed: [] });
    expect(BACKUP_ERROR_CODES).toContain('FILE_TAMPERED');
    expect(BACKUP_ERROR_CODES).toContain('KEY_MISMATCH');
  });

  it('prova riuscita solo con tutti i controlli, nell’ordine, superati', () => {
    const all = BACKUP_RESTORE_CHECK_CODES.map((code) => ({ code, ok: true, expected: null, found: null }));
    expect(restoreChecksPassed(all)).toBe(true);
    expect(restoreChecksPassed(all.slice(1))).toBe(false);
    expect(restoreChecksPassed(all.map((c, i) => (i === 1 ? { ...c, ok: false } : c)))).toBe(false);
    expect(restoreChecksPassed([...all].reverse())).toBe(false);
  });

  it('punti da guardare: non configurato, nessuna copia, copia vecchia solo con pianificazione, prova non recente, ultima fallita', () => {
    expect(BACKUP_ATTENTION_CODES).toHaveLength(5);
    const fresh = { configured: true, scheduleEnabled: true, restoreTestEveryDays: 7, lastBackupAt: new Date(T.getTime() - HOUR), lastRestorePassedAt: new Date(T.getTime() - HOUR), lastFinishedFailed: false };
    expect(backupAttention(fresh, T)).toEqual([]);
    expect(backupAttention({ ...fresh, configured: false, lastBackupAt: null, lastRestorePassedAt: null, lastFinishedFailed: true }, T)).toEqual([
      'NOT_CONFIGURED',
      'NO_BACKUP',
      'RESTORE_TEST_NOT_RECENT',
      'LAST_RUN_FAILED',
    ]);
    const old = new Date(T.getTime() - 30 * HOUR);
    expect(backupAttention({ ...fresh, lastBackupAt: old }, T)).toEqual(['BACKUP_STALE']);
    expect(backupAttention({ ...fresh, lastBackupAt: old, scheduleEnabled: false }, T)).toEqual([]);
    expect(backupAttention({ ...fresh, restoreTestEveryDays: null, lastRestorePassedAt: new Date(T.getTime() - 8 * 24 * HOUR) }, T)).toEqual(['RESTORE_TEST_NOT_RECENT']);
  });
});
