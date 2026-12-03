import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTestReportSchema } from '@iconweave/contracts';
import { proposedLoadThresholdLimits } from '@iconweave/core';
import { createDatabase, sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkLoadTestUrl } from './database.js';
import { runLoadTest } from './run.js';
import { appendVersionText, loadThresholdsForRun, loadThresholdsPath } from './thresholds.js';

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
let thresholdsDir = '';

beforeAll(async () => {
  output = await mkdtemp(path.join(os.tmpdir(), 'iw-prova-carico-'));
  thresholdsDir = await mkdtemp(path.join(os.tmpdir(), 'iw-prova-soglie-'));
});

afterAll(async () => {
  if (output) await rm(output, { recursive: true, force: true });
  if (thresholdsDir) await rm(thresholdsDir, { recursive: true, force: true });
});

describe('prova sotto carico (profilo piccolo)', () => {
  it('tutti i controlli passano, il database usa e getta è cancellato, nessuna password nei file', async () => {
    // Soglie: con `docs/capacita/soglie.json` del repository la prova (anche nella CI) usa quello, letto e mai scritto;
    // senza, una versione di prova in una cartella temporanea percorre la stessa strada delle soglie approvate.
    const realPath = loadThresholdsPath(root);
    const real = await loadThresholdsForRun(realPath);
    expect(real.ok).toBe(true);
    const usesRealFile = real.ok && real.effective.source.status === 'approved';
    const thresholdsPath = usesRealFile ? realPath : path.join(thresholdsDir, 'soglie.json');
    if (!usesRealFile) {
      await writeFile(
        thresholdsPath,
        appendVersionText(null, {
          version: 1,
          approvedAt: '2026-12-03T10:00:00+01:00',
          approvedBy: 'proprietario',
          reason: 'Prova della CI',
          thresholds: { ...proposedLoadThresholdLimits(), delivery_ms_p95: 900 },
        }),
      );
    }
    const expected = await loadThresholdsForRun(thresholdsPath);
    if (!expected.ok) throw new Error(expected.message);
    const lines: string[] = [];
    const started = Date.now();
    const result = await runLoadTest({ serviceUrl, profile: 'piccolo', outputDir: output, root, thresholdsPath, print: (line) => lines.push(line) });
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
    // soglie del file: provenienza nel rapporto, limite approvato con il proposto accanto
    expect(result.report.thresholdSource).toEqual(expected.effective.source);
    for (const t of result.report.scenarios.flatMap((s) => s.thresholds)) {
      expect(t.limit, t.key).toBe(expected.effective.limits[t.key as keyof typeof expected.effective.limits]);
      expect(t.proposedLimit, t.key).toBe(proposedLoadThresholdLimits()[t.key as keyof typeof expected.effective.limits]);
    }
    expect(lines.join('\n')).toMatch(/Soglie approvate, versione \d+\./);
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
    expect(markdown).toContain('In uso: soglie approvate, versione');
    if (!usesRealFile) expect(markdown).toContain('900 ms (proposto 500 ms)');
    const password = new URL(serviceUrl).password;
    for (const text of [json, markdown, lines.join('\n')]) {
      expect(text).not.toContain(serviceUrl);
      if (password) expect(text).not.toContain(`:${password}@`);
      expect(text).toContain(':***@');
    }
  }, 180_000);

  it('un file delle soglie non valido ferma la prova prima di creare il database', async () => {
    const thresholdsPath = path.join(thresholdsDir, 'rotto.json');
    await writeFile(thresholdsPath, JSON.stringify({ formatVersion: 1, versions: [{ version: 1 }] }));
    const result = await runLoadTest({ serviceUrl, profile: 'piccolo', outputDir: output, root, thresholdsPath });
    expect(result).toMatchObject({ status: 'rejected', exitCode: 1 });
    if (result.status === 'rejected') expect(result.message).toContain('La prova non parte');
  });

  it('rifiuta un indirizzo verso un database diverso da quello di servizio, senza creare nulla', async () => {
    const other = new URL(serviceUrl);
    other.pathname = '/iconweave';
    const result = await runLoadTest({ serviceUrl: other.toString(), profile: 'piccolo', outputDir: output, root });
    expect(result).toMatchObject({ status: 'rejected', exitCode: 1 });
    expect(checkLoadTestUrl(other.toString()).ok).toBe(false);
  });
});
