import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeBackupConfig, inspectBackupConfig, insideProject, parseCommand, readBackupConfig } from './config.js';
import { commandEnv, databaseTarget, pgDumpArgs, pgRestoreArgs, urlForDatabase } from './commands.js';
import { assertRestoreTarget } from './runner.js';

// Configurazione dei backup: valori letti solo dal worker, problemi a codici chiusi, mai i valori nella riga d'avvio.

const PROJECT = '/srv/iconweave';
let outside: string;
const key = randomBytes(32).toString('base64');
beforeAll(async () => {
  outside = await mkdtemp(join(tmpdir(), 'iw-backup-dir-'));
});
afterAll(async () => {
  await rm(outside, { recursive: true, force: true });
});

const env = (fields: Record<string, string> = {}) => ({
  BACKUP_ENCRYPTION_KEY: key,
  BACKUP_DIR: outside,
  BACKUP_PG_DUMP_COMMAND: '["pg_dump"]',
  BACKUP_PG_RESTORE_COMMAND: '["docker","exec","-i","-e","PGPASSWORD","iconweaveos-postgres-1","pg_restore"]',
  ...fields,
});

describe('configurazione', () => {
  it('completa ⇒ nessun problema; la riga d’avvio dice solo l’impronta', async () => {
    const config = await inspectBackupConfig(readBackupConfig(env(), PROJECT));
    expect(config.issues).toEqual([]);
    expect(config.keyFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(config.restoreCommand).toEqual(['docker', 'exec', '-i', '-e', 'PGPASSWORD', 'iconweaveos-postgres-1', 'pg_restore']);
    const line = describeBackupConfig(config);
    expect(line).toContain(config.keyFingerprint as string);
    expect(line).not.toContain(key);
    expect(line).not.toContain(outside);
  });

  it('problemi a codici chiusi, mai i valori', async () => {
    const empty = readBackupConfig({}, PROJECT);
    expect(empty.issues).toEqual(['KEY_MISSING', 'DIR_MISSING', 'DUMP_COMMAND_MISSING', 'RESTORE_COMMAND_MISSING']);
    const bad = readBackupConfig(env({ BACKUP_ENCRYPTION_KEY: 'corta', BACKUP_DIR: 'relativa', BACKUP_PG_DUMP_COMMAND: 'pg_dump -Fc' }), PROJECT);
    expect(bad.issues).toEqual(['KEY_INVALID', 'DIR_NOT_ABSOLUTE', 'COMMAND_INVALID']);
    expect(describeBackupConfig(bad)).not.toContain('corta');
    const inside = readBackupConfig(env({ BACKUP_DIR: `${PROJECT}/backup` }), PROJECT);
    expect(inside.issues).toEqual(['DIR_INSIDE_PROJECT']);
    expect(readBackupConfig(env({ BACKUP_DIR: PROJECT }), PROJECT).issues).toEqual(['DIR_INSIDE_PROJECT']);
    const missing = await inspectBackupConfig(readBackupConfig(env({ BACKUP_DIR: join(outside, 'non-esiste') }), PROJECT));
    expect(missing.issues).toEqual(['DIR_MISSING']);
  });

  it('cartella dentro o fuori dal progetto; comandi come array JSON', () => {
    expect(insideProject('/srv/iconweave/x', PROJECT)).toBe(true);
    expect(insideProject('/srv/iconweave-backup', PROJECT)).toBe(false);
    expect(insideProject('/srv', PROJECT)).toBe(false);
    expect(parseCommand(null)).toBeNull();
    expect(parseCommand('["pg_dump"]')).toEqual(['pg_dump']);
    expect(parseCommand('[]')).toBe('invalid');
    expect(parseCommand('["pg_dump", 3]')).toBe('invalid');
    expect(parseCommand('["pg_dump\\n; rm -rf /"]')).toBe('invalid');
  });
});

describe('comandi', () => {
  const url = 'postgres://iconweave:segreta@localhost:5433/iconweave';
  it('la password va solo nell’ambiente, mai negli argomenti', () => {
    const target = databaseTarget(url);
    const dump = pgDumpArgs(['pg_dump'], target);
    expect(dump).toEqual(['pg_dump', '--format=custom', '--no-owner', '--no-privileges', '--username=iconweave', '--dbname=iconweave']);
    expect(dump.join(' ')).not.toContain('segreta');
    expect(pgRestoreArgs(['pg_restore'], target, 'iw_restore_0123456789abcdef').join(' ')).not.toContain('segreta');
    const childEnv = commandEnv(target, { PATH: '/bin', BACKUP_ENCRYPTION_KEY: key, OWNER_API_TOKEN: 'x' });
    expect(childEnv).toEqual({ PATH: '/bin', PGHOST: 'localhost', PGPORT: '5433', PGPASSWORD: 'segreta', PGCONNECT_TIMEOUT: '10' });
    expect(urlForDatabase(url, 'iw_restore_0123456789abcdef')).toBe('postgres://iconweave:segreta@localhost:5433/iw_restore_0123456789abcdef');
  });

  it('il ripristino non va mai nel database configurato', () => {
    expect(() => assertRestoreTarget('iconweave', 'iconweave')).toThrow();
    expect(() => assertRestoreTarget('iw_restore_0123456789abcdef', 'iw_restore_0123456789abcdef')).toThrow();
    expect(() => assertRestoreTarget('iw_restore_x', 'iconweave')).toThrow();
    expect(() => assertRestoreTarget('iw_restore_0123456789abcdef', 'iconweave')).not.toThrow();
  });
});
