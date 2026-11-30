import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseBackupKey } from '@iconweave/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runBackupSetup } from './backup-setup.js';

// `pnpm backup:setup` su un `.env` temporaneo (mai quello della radice).
let dir: string;
let envPath: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'iw-backup-setup-'));
  envPath = join(dir, '.env');
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('backup:setup', () => {
  it('genera la chiave, la scrive con permessi 600 senza toccare il resto e la mostra una volta', async () => {
    await writeFile(envPath, 'PORT=3000\nOWNER_EMAIL=a@example.test\nBACKUP_ENCRYPTION_KEY=\n');
    const lines: string[] = [];
    const result = await runBackupSetup({ envPath, print: (line) => lines.push(line) });
    expect(result.outcome).toBe('GENERATED');
    const text = await readFile(envPath, 'utf8');
    expect(text.startsWith('PORT=3000\nOWNER_EMAIL=a@example.test\n')).toBe(true);
    const value = /BACKUP_ENCRYPTION_KEY=(.+)/.exec(text)?.[1] ?? '';
    expect(parseBackupKey(value)).not.toBeNull();
    expect((await stat(envPath)).mode & 0o777).toBe(0o600);
    expect(lines.join('\n')).toContain(value);
    expect(lines.join('\n')).toMatch(/gestore delle password/);
    expect(lines.join('\n')).toContain(result.fingerprint as string);
    // seconda volta: non la mostra né la cambia
    const again: string[] = [];
    const second = await runBackupSetup({ envPath, print: (line) => again.push(line) });
    expect(second).toEqual({ outcome: 'ALREADY_PRESENT', fingerprint: result.fingerprint });
    expect(again.join('\n')).not.toContain(value);
    expect(await readFile(envPath, 'utf8')).toBe(text);
  });

  it('crea il .env se manca; una chiave non valida non si sostituisce né si mostra', async () => {
    const created = await runBackupSetup({ envPath, print: () => undefined });
    expect(created.outcome).toBe('GENERATED');
    await writeFile(envPath, 'BACKUP_ENCRYPTION_KEY=non-valida\n');
    const lines: string[] = [];
    const result = await runBackupSetup({ envPath, print: (line) => lines.push(line) });
    expect(result.outcome).toBe('INVALID_PRESENT');
    expect(lines.join('\n')).not.toContain('non-valida');
    expect(await readFile(envPath, 'utf8')).toBe('BACKUP_ENCRYPTION_KEY=non-valida\n');
  });
});
