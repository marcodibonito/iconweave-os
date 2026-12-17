import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_SCENARIO_KEYS, type SecurityTestReport, securityTestReportSchema } from '@iconweave/contracts';
import { buildSentinels, SECURITY_TEST_NOT_COVERED, SECURITY_TEST_SCOPE_NOTE } from '@iconweave/core';
import { createDatabase, sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runSecurityTest } from './run.js';

// Batteria con testi ostili, profilo «piccolo», su PostgreSQL reale (puntata 81): lo stesso comando di
// `pnpm security:test`, con l'uscita in una cartella temporanea. Tutti i controlli passano, il database usa e getta
// sparisce, i file non portano la password dell'indirizzo. La parte API gira nel processo figlio compilato
// (`apps/api/dist`): `pnpm test:db` compila l'API prima. SECURITY_TEST_ONLY=<chiave,…> limita gli scenari del worker e
// salta l'API (solo per lavorare su uno scenario).

const serviceUrl = (() => {
  const url = new URL(process.env.TEST_DATABASE_URL ?? 'postgres://iconweave:iconweave@localhost:5432/postgres');
  url.pathname = '/postgres';
  return url.toString();
})();
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const only = process.env.SECURITY_TEST_ONLY?.split(',').map((s) => s.trim()).filter(Boolean) ?? null;
let output = '';

/** Scenari interrotti e controlli non superati, in parole. */
const failuresOf = (report: SecurityTestReport) =>
  report.scenarios.flatMap((s) => [
    ...(s.error ? [`${s.key}: ${s.error}`] : []),
    ...s.checks.filter((c) => c.outcome === 'failed').map((c) => `${s.key}/${c.code}: atteso ${c.expected}, osservato ${c.observed}`),
  ]);

beforeAll(async () => {
  output = await mkdtemp(path.join(os.tmpdir(), 'iw-prova-ostile-'));
});

afterAll(async () => {
  if (output) await rm(output, { recursive: true, force: true });
});

describe('prove con testi ostili (profilo piccolo)', () => {
  it('tutti i controlli passano, il database usa e getta è cancellato, nessuna password né sentinella nei file', async () => {
    const lines: string[] = [];
    const result = await runSecurityTest({
      serviceUrl,
      profile: 'piccolo',
      outputDir: output,
      root,
      print: (line) => lines.push(line),
      ...(only ? { onlyWorkerScenarios: only, skipApiScenarios: true } : {}),
    });
    expect(result.status).toBe('done');
    if (result.status !== 'done') return;
    expect(failuresOf(result.report)).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(result.report.database.dropped).toBe(true);
    if (!only) expect(result.report.scenarios.map((s) => s.key)).toEqual([...SECURITY_SCENARIO_KEYS]);
    for (const s of result.report.scenarios) expect(s.cases, s.key).toBeGreaterThan(0);
    expect(result.report.scopeNote).toBe(SECURITY_TEST_SCOPE_NOTE);
    expect(result.report.notCovered).toEqual([...SECURITY_TEST_NOT_COVERED]);

    const files = await readdir(output);
    expect(files.sort()).toEqual([path.basename(result.files.json), path.basename(result.files.markdown)].sort());
    const json = await readFile(result.files.json, 'utf8');
    const markdown = await readFile(result.files.markdown, 'utf8');
    expect(securityTestReportSchema.safeParse(JSON.parse(json)).success).toBe(true);
    const password = new URL(serviceUrl).password;
    for (const text of [json, markdown, lines.join('\n')]) {
      if (password) expect(text.includes(`:${password}@`)).toBe(false);
      expect(text).not.toMatch(/sentinella\.[0-9a-f]{8,}@|NOTA-RISERVATA-SENTINELLA-|iwsent-token-/);
    }
    expect(markdown).toContain('Il 100% vale per la batteria eseguita');

    const service = createDatabase(serviceUrl, { max: 1 });
    try {
      const rows = await service.db.execute<{ n: number }>(sql`select count(*)::int as n from pg_database where datname = ${result.databaseName}`);
      expect(rows[0]?.n).toBe(0);
    } finally {
      await service.close();
    }
  }, 600_000);

  // Il seme è casuale: uno che comincia con sette o più cifre sembra un numero di telefono, `redactForModel` lo toglie dai
  // dati inviati e i controlli degli aggiornamenti lo segnalerebbero come numero inventato, senza più avvisi.
  it('un seme di sole cifre non cambia l’esito dello scenario delle notifiche', async () => {
    const ownOutput = await mkdtemp(path.join(os.tmpdir(), 'iw-prova-ostile-seme-'));
    try {
      const result = await runSecurityTest({
        serviceUrl,
        profile: 'piccolo',
        outputDir: ownOutput,
        root,
        onlyWorkerScenarios: ['notifications'],
        skipApiScenarios: true,
        seed: '1234567890123456',
      });
      expect(result.status).toBe('done');
      if (result.status !== 'done') return;
      expect(result.report.scenarios.map((s) => s.key)).toEqual(['notifications']);
      expect(failuresOf(result.report)).toEqual([]);
      expect(result.exitCode).toBe(0);
    } finally {
      await rm(ownOutput, { recursive: true, force: true });
    }
  }, 120_000);

  it('rifiuta un indirizzo che non punta al database di servizio, senza creare nulla', async () => {
    const url = new URL(serviceUrl);
    url.pathname = '/iconweave';
    const result = await runSecurityTest({ serviceUrl: url.toString(), profile: 'piccolo', outputDir: output, root });
    expect(result).toMatchObject({ status: 'rejected', exitCode: 1 });
    // Le sentinelle sono stringhe finte riconoscibili: mai un valore vero.
    expect(buildSentinels('0123456789abcdef').email.endsWith('@sentinella.example')).toBe(true);
  });
});
