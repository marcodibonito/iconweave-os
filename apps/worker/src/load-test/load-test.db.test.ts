import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTestReportSchema } from '@iconweave/contracts';
import { createDatabase, sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkLoadTestUrl } from './database.js';
import { runLoadTest } from './run.js';

// Prova sotto carico, profilo «piccolo», su PostgreSQL reale (puntata 67). Lo stesso comando di `pnpm load:test`, con
// un'uscita in una cartella temporanea: tutti i controlli passano, il database usa e getta sparisce, i file non portano
// la password dell'indirizzo.

const serviceUrl = (() => {
  const url = new URL(process.env.TEST_DATABASE_URL ?? 'postgres://iconweave:iconweave@localhost:5432/postgres');
  url.pathname = '/postgres';
  return url.toString();
})();
const root = fileURLToPath(new URL('../../../../', import.meta.url));
let output = '';

beforeAll(async () => {
  output = await mkdtemp(path.join(os.tmpdir(), 'iw-prova-carico-'));
});

afterAll(async () => {
  if (output) await rm(output, { recursive: true, force: true });
});

describe('prova sotto carico (profilo piccolo)', () => {
  it('tutti i controlli passano, il database usa e getta è cancellato, nessuna password nei file', async () => {
    const lines: string[] = [];
    const started = Date.now();
    const result = await runLoadTest({ serviceUrl, profile: 'piccolo', outputDir: output, root, print: (line) => lines.push(line) });
    const seconds = (Date.now() - started) / 1000;
    expect(result.status).toBe('done');
    if (result.status !== 'done') return;
    const failed = result.report.scenarios.flatMap((s) => [
      ...(s.error ? [`${s.key}: ${s.error}`] : []),
      ...s.checks.filter((c) => c.outcome === 'failed').map((c) => `${s.key}.${c.code}: atteso ${c.expected}, osservato ${c.observed}`),
    ]);
    expect(failed).toEqual([]);
    expect(result.report.aborted).toBe(false);
    expect(result.report.verdict).toMatchObject({ outcome: 'passed', checksFailed: 0, exitCode: 0 });
    expect(result.exitCode).toBe(0);
    expect(result.report.scenarios.map((s) => s.key)).toEqual([
      'repeated_deliveries',
      'l2_without_consent',
      'concurrent_approvals',
      'emergency_stop',
      'queue_and_briefing',
      'database',
      'process',
    ]);
    // il profilo piccolo resta piccolo (CI): con margine sulla macchina della CI
    expect(seconds).toBeLessThan(60);

    // database usa e getta: con il nome giusto e cancellato
    expect(result.databaseName).toMatch(/^iw_load_[0-9a-f]{16}$/);
    expect(result.report.database).toMatchObject({ temporaryDatabase: result.databaseName, dropped: true });
    const admin = createDatabase(serviceUrl, { max: 1 });
    try {
      const rows = await admin.db.execute<{ n: number }>(sql`select count(*)::int as n from pg_database where datname = ${result.databaseName}`);
      expect(rows[0]?.n).toBe(0);
    } finally {
      await admin.close();
    }

    // file: JSON valido secondo lo schema, Markdown in italiano; nessuna password, nessun indirizzo intero
    const files = (await readdir(output)).sort();
    expect(files).toHaveLength(2);
    expect(files[0]).toMatch(/^prova-carico-\d{8}-\d{6}-piccolo\.json$/);
    expect(files[1]).toMatch(/^prova-carico-\d{8}-\d{6}-piccolo\.md$/);
    const json = await readFile(result.files.json, 'utf8');
    const markdown = await readFile(result.files.markdown, 'utf8');
    expect(loadTestReportSchema.parse(JSON.parse(json))).toEqual(result.report);
    expect(markdown).toContain('## Concorrenza sostenibile osservata');
    expect(markdown).toContain('## Quando ripetere la prova');
    const password = new URL(serviceUrl).password;
    for (const text of [json, markdown, lines.join('\n')]) {
      expect(text).not.toContain(serviceUrl);
      if (password) expect(text).not.toContain(`:${password}@`);
      expect(text).toContain(':***@');
    }
  }, 180_000);

  it('rifiuta un indirizzo verso un database diverso da quello di servizio, senza creare nulla', async () => {
    const other = new URL(serviceUrl);
    other.pathname = '/iconweave';
    const result = await runLoadTest({ serviceUrl: other.toString(), profile: 'piccolo', outputDir: output, root });
    expect(result).toMatchObject({ status: 'rejected', exitCode: 1 });
    expect(checkLoadTestUrl(other.toString()).ok).toBe(false);
  });
});
