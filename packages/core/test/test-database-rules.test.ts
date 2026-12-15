import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  checkTestCleanupUrl,
  formatDatabaseSize,
  isLocalDatabaseHost,
  isTestCleanupCandidate,
  maskDatabaseUrl,
  restoreDatabaseName,
  TEST_DATABASE_KINDS,
  testDatabaseKind,
} from '../src/index.js';

// Puntata 77: riconoscimento stretto dei database usa e getta, maschera dell'indirizzo, solo server locali.

describe('riconoscimento dei database usa e getta', () => {
  it('riconosce le sei forme esatte, con i nomi generati come nel codice', () => {
    expect(testDatabaseKind(`iconweave_test_${randomBytes(6).toString('hex')}`)).toBe('tests');
    expect(testDatabaseKind(`iw_load_${randomBytes(8).toString('hex')}`)).toBe('load_test');
    expect(testDatabaseKind(`iw_sec_${randomBytes(8).toString('hex')}`)).toBe('security_test');
    expect(testDatabaseKind(restoreDatabaseName(randomBytes(8).toString('hex')))).toBe('restore_test');
    expect(testDatabaseKind('iw_tmp_0123abcd')).toBe('schema_pull');
    expect(testDatabaseKind(`iw_tmp_${'a'.repeat(32)}`)).toBe('schema_pull');
    expect(testDatabaseKind(`iw_tpl_${randomBytes(8).toString('hex')}`)).toBe('test_template');
    expect(testDatabaseKind('iw_tpl_0123456789abcdef')).toBe('test_template');
    expect(TEST_DATABASE_KINDS).toHaveLength(6);
  });

  it.each([
    'iconweave',
    'postgres',
    'template0',
    'template1',
    'iconweave_dev',
    'iconweave_test',
    'iconweave_test_',
    'iconweave_test_0123456789a', // 11
    'iconweave_test_0123456789abc', // 13
    'iconweave_test_0123456789AB', // maiuscole
    'ICONWEAVE_TEST_0123456789ab',
    'iconweave_test_0123456789ag', // non esadecimale
    'xiconweave_test_0123456789ab', // prefisso in mezzo
    'iconweave_iconweave_test_0123456789ab',
    'iconweave_test_0123456789ab_copia',
    'iconweave_test_0123456789ab\n',
    ' iconweave_test_0123456789ab',
    '"iconweave_test_0123456789ab"',
    "iconweave_test_0123456789ab'",
    'iconweave_test_0123456789ab;drop database iconweave',
    'iw_load_0123456789abcde', // 15
    'iw_load_0123456789abcdef0', // 17
    'iw_load_0123456789ABCDEF',
    'iw_sec_0123456789abcde', // 15
    'iw_sec_0123456789ABCDEF',
    'iw_restore_0123456789abcde',
    'iw_restore_0123456789abcdef0',
    'iw_restore_0123456789abcdeF',
    'iw_tmp_0123abc', // 7
    `iw_tmp_${'a'.repeat(33)}`,
    'iw_tmp_0123ABCD',
    'iw_tpl_0123456789abcde', // 15
    'iw_tpl_0123456789abcdef0', // 17
    'iw_tpl_0123456789ABCDEF',
    'IW_TPL_0123456789abcdef',
    'iw_tpl_0123456789abcdeg', // non esadecimale
    'iw_tpl_0123456789abcdef\n',
    'xiw_tpl_0123456789abcdef',
    'iw_tpl_0123456789abcdef_tmp',
    'iw_tpl_',
    'iw_keep_0123456789abcdef',
    'iw_tmp',
    '',
  ])('non è mai candidato: %j', (name) => {
    expect(testDatabaseKind(name)).toBeNull();
    expect(isTestCleanupCandidate(name, 'postgres')).toBe(false);
  });

  it('esclude il database dell\'indirizzo usato, anche con maiuscole diverse', () => {
    expect(isTestCleanupCandidate('iconweave_test_0123456789ab', 'postgres')).toBe(true);
    expect(isTestCleanupCandidate('iconweave_test_0123456789ab', 'iconweave_test_0123456789ab')).toBe(false);
    expect(isTestCleanupCandidate('iconweave_test_0123456789ab', 'ICONWEAVE_TEST_0123456789AB')).toBe(false);
  });
});

describe('indirizzo del comando', () => {
  it('maschera la password e toglie i parametri', () => {
    expect(maskDatabaseUrl('postgres://utente:segreto@localhost:5432/postgres?sslmode=require#x')).toBe(
      'postgres://utente:***@localhost:5432/postgres',
    );
    expect(maskDatabaseUrl('postgres://localhost/postgres')).toBe('postgres://localhost/postgres');
    expect(maskDatabaseUrl('non un indirizzo')).toBe('indirizzo non leggibile');
  });

  it('riconosce solo gli host locali', () => {
    expect(isLocalDatabaseHost('localhost')).toBe(true);
    expect(isLocalDatabaseHost('LOCALHOST')).toBe(true);
    expect(isLocalDatabaseHost('127.0.0.1')).toBe(true);
    expect(isLocalDatabaseHost('[::1]')).toBe(true);
    expect(isLocalDatabaseHost('::1')).toBe(true);
    for (const host of ['', 'db.example.com', '127.0.0.2', 'localhost.example.com', '0.0.0.0', '10.0.0.1', '[::2]']) {
      expect(isLocalDatabaseHost(host)).toBe(false);
    }
  });

  it('ammette un server locale con il database di servizio, con la password mascherata', () => {
    for (const raw of [
      'postgres://utente:segreto@localhost:5432/postgres',
      'postgresql://utente:segreto@127.0.0.1/postgres',
      'postgres://utente:segreto@[::1]:5432/postgres',
    ]) {
      const checked = checkTestCleanupUrl(raw);
      expect(checked.ok).toBe(true);
      if (checked.ok) {
        expect(checked.masked).not.toContain('segreto');
        expect(checked.database).toBe('postgres');
      }
    }
  });

  it.each([
    [undefined],
    [''],
    ['   '],
    ['non un indirizzo'],
    ['mysql://utente:segreto@localhost/postgres'],
    ['postgres://utente:segreto@db.example.com:5432/postgres'],
    ['postgres://utente:segreto@10.0.0.5/postgres'],
    ['postgres://utente:segreto@localhost:5432/iconweave'],
    ['postgres://utente:segreto@localhost:5432/'],
    ['postgres://utente:segreto@localhost:5432/postgres?host=db.example.com'],
    ['postgres://utente:segreto@localhost:5432/postgres?HOSTADDR=10.0.0.1'],
  ])('rifiuta %j senza mostrare la password', (raw) => {
    const checked = checkTestCleanupUrl(raw);
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect(checked.message).not.toContain('segreto');
  });
});

describe('dimensione in parole', () => {
  it('formatta in italiano', () => {
    expect(formatDatabaseSize(512)).toBe('512 byte');
    expect(formatDatabaseSize(8 * 1024 * 1024 + 100 * 1024)).toBe('8,1 MB');
    expect(formatDatabaseSize(1536)).toBe('1,5 kB');
    expect(formatDatabaseSize(null)).toBe('dimensione non nota');
    expect(formatDatabaseSize(-1)).toBe('dimensione non nota');
  });
});
