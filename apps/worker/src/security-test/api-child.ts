import { spawn } from 'node:child_process';
import path from 'node:path';
import { type SecurityApiResult, securityApiResultSchema } from '@iconweave/contracts';
import type { SecurityTestProfileKey } from '@iconweave/core';

// Parte API della batteria (puntata 81): l'API vera gira in un processo figlio (`apps/api/dist/cli/security-api-main.js`,
// va compilata prima), sullo stesso database usa e getta. Al figlio passano SOLO le tre variabili SECURITY_API_* e PATH:
// nessun'altra variabile d'ambiente, mai il `.env`. L'ultima riga dell'uscita standard è il risultato in JSON; il resto
// dell'uscita non si stampa mai (potrebbe contenere dati).

export const SECURITY_API_CLI = path.join('apps', 'api', 'dist', 'cli', 'security-api-main.js');
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

export type SecurityApiChildResult = { ok: true; result: SecurityApiResult } | { ok: false; error: string };

export function runSecurityApiChild(input: {
  root: string;
  databaseUrl: string;
  profile: SecurityTestProfileKey;
  seed: string;
  timeoutMs?: number;
}): Promise<SecurityApiChildResult> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(input.root, SECURITY_API_CLI)], {
      cwd: input.root,
      env: {
        PATH: process.env.PATH ?? '',
        SECURITY_API_DATABASE_URL: input.databaseUrl,
        SECURITY_API_PROFILE: input.profile,
        SECURITY_API_SEED: input.seed,
        NODE_ENV: 'test',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (value: SecurityApiChildResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ ok: false, error: 'Processo dell’API oltre il tempo massimo' });
    }, input.timeoutMs ?? 15 * 60_000);
    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT_BYTES) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 2000) stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => finish({ ok: false, error: `Processo dell’API non avviato (${error.name})` }));
    child.on('close', (code) => {
      const last = stdout.trim().split('\n').at(-1) ?? '';
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(last);
      } catch {
        parsed = null;
      }
      const result = securityApiResultSchema.safeParse(parsed);
      if (code === 0 && result.success) return finish({ ok: true, result: result.data });
      // Dell'errore standard solo il codice finale, che la CLI scrive come «…: CODICE».
      const label = /: ([A-Za-z0-9_]{1,60})\s*$/.exec(stderr.trim())?.[1] ?? 'senza codice';
      finish({ ok: false, error: `Processo dell’API terminato con ${code ?? 'segnale'} (${label})` });
    });
  });
}
