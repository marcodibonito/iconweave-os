import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseAuthConfig } from '../auth/auth.config.js';
import { runOwnerSetup } from './owner-setup.js';

// Prove in una cartella temporanea: i segreti sono generati qui e restano in memoria, mai stampati.
let dir: string;
let envPath: string;
let examplePath: string;
let output: string[];
const print = (line: string) => output.push(line);

function readEnv(text: string): Record<string, string> {
  return Object.fromEntries(
    text
      .split('\n')
      .filter((line) => /^[A-Z_]+=/.test(line))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'iconweave-owner-setup-'));
  envPath = join(dir, '.env');
  examplePath = join(dir, '.env.example');
  await writeFile(examplePath, '# esempio\nAPI_PORT=3001\nOWNER_EMAIL=proprietario@example.test\nOWNER_API_TOKEN=\n');
  output = [];
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('pnpm owner:setup', () => {
  it('senza .env parte dall\'esempio, genera i segreti e scrive con permessi 600', async () => {
    const result = await runOwnerSetup({ envPath, examplePath, print });
    expect(result).toEqual({ generated: ['OWNER_API_TOKEN', 'OWNER_TOTP_SECRET'] });
    const env = readEnv(await readFile(envPath, 'utf8'));
    expect(env.API_PORT).toBe('3001');
    expect(parseAuthConfig(env).ok).toBe(true);
    expect((await stat(envPath)).mode & 0o777).toBe(0o600);
    const text = output.join('\n');
    expect(text).toContain(env.OWNER_API_TOKEN);
    expect(text).toContain(
      `otpauth://totp/Iconweave%20OS:proprietario%40example.test?secret=${env.OWNER_TOTP_SECRET}&issuer=Iconweave%20OS&algorithm=SHA1&digits=6&period=30`,
    );
  });

  it('una seconda esecuzione non cambia nulla e non mostra i segreti', async () => {
    await runOwnerSetup({ envPath, examplePath, print });
    const before = await readFile(envPath, 'utf8');
    const env = readEnv(before);
    output = [];
    const result = await runOwnerSetup({ envPath, examplePath, print });
    expect(result).toEqual({ generated: [] });
    expect(await readFile(envPath, 'utf8')).toBe(before);
    const text = output.join('\n');
    expect(text).not.toContain(env.OWNER_API_TOKEN);
    expect(text).not.toContain(env.OWNER_TOTP_SECRET);
  });

  it('con --mostra rivede i segreti esistenti senza cambiarli', async () => {
    await runOwnerSetup({ envPath, examplePath, print });
    const env = readEnv(await readFile(envPath, 'utf8'));
    output = [];
    await runOwnerSetup({ envPath, examplePath, print, show: true });
    expect(output.join('\n')).toContain(env.OWNER_API_TOKEN);
    expect(readEnv(await readFile(envPath, 'utf8'))).toEqual(env);
  });

  it('genera solo ciò che manca e restringe i permessi di un .env esistente', async () => {
    const token = 'a'.repeat(43);
    await writeFile(envPath, `OWNER_API_TOKEN=${token}\n`, { mode: 0o644 });
    const result = await runOwnerSetup({ envPath, examplePath, print });
    expect(result).toEqual({ generated: ['OWNER_TOTP_SECRET'] });
    const env = readEnv(await readFile(envPath, 'utf8'));
    expect(env.OWNER_API_TOKEN).toBe(token);
    expect(output.join('\n')).not.toContain(token);
    expect((await stat(envPath)).mode & 0o777).toBe(0o600);
  });
});
