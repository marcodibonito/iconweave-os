import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { ROOT_ENV } from '../scripts/root-env.mjs';

// Difetto 1 (prima prova del proprietario): `next dev` e `next start` non leggevano il .env della radice,
// quindi API_URL e PORT impostati lì non avevano effetto. Ora gli script passano da scripts/next.mjs,
// che carica quel file prima della CLI di Next.js. Il .env reale non viene mai letto da queste prove.

const webDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(webDir, '../..');
const loader = join(webDir, 'scripts', 'root-env.mjs');
const scripts = (JSON.parse(readFileSync(join(webDir, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;

const sandbox = mkdtempSync(join(tmpdir(), 'iw-web-env-'));
afterAll(() => rmSync(sandbox, { recursive: true, force: true }));

/** Carica un .env di prova in un processo separato e restituisce "API_URL PORT" visti da quel processo. */
function loadInChild(file: string, env: NodeJS.ProcessEnv): string {
  const code = `const { loadRootEnv } = await import(${JSON.stringify(loader)});
loadRootEnv(${JSON.stringify(file)});
console.log(process.env.API_URL + ' ' + process.env.PORT);`;
  return execFileSync(process.execPath, ['--input-type=module', '-e', code], { env, encoding: 'utf8' }).trim();
}

describe(".env della radice per l'interfaccia", () => {
  it.each(['dev', 'build', 'start'])('lo script "%s" passa dall\'avviatore che carica il .env della radice', (name) => {
    expect(scripts[name]).toBe(`node scripts/next.mjs ${name}`);
  });

  it('il file caricato è il .env della radice del repository, qualunque sia la cartella corrente', () => {
    expect(existsSync(join(repoRoot, 'pnpm-workspace.yaml'))).toBe(true);
    expect(ROOT_ENV).toBe(join(repoRoot, '.env'));
  });

  it('le variabili del file arrivano al processo; quelle della riga di comando prevalgono', () => {
    const file = join(sandbox, '.env');
    writeFileSync(file, 'API_URL=http://localhost:3999\nPORT=3998\n');
    const { API_URL: _apiUrl, PORT: _port, ...base } = process.env;
    expect(loadInChild(file, base)).toBe('http://localhost:3999 3998');
    expect(loadInChild(file, { ...base, PORT: '3100' })).toBe('http://localhost:3999 3100');
  });

  it('senza .env (per esempio in CI) parte lo stesso', () => {
    const { API_URL: _apiUrl, PORT: _port, ...base } = process.env;
    expect(loadInChild(join(sandbox, 'assente.env'), base)).toBe('undefined undefined');
  });
});
