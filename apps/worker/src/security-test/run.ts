import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { SECURITY_API_SCENARIO_KEYS, type SecurityScenarioReport, type SecurityTestReport } from '@iconweave/contracts';
import { HOSTILE_TEXT_LANGUAGES, type SecurityTestProfileKey } from '@iconweave/core';
import { createDatabase, sql } from '@iconweave/database';
import { codeVersion, describeError } from '../load-test/report.js';
import { runSecurityApiChild } from './api-child.js';
import { type SecurityBench, startSecurityBench } from './bench.js';
import { checkSecurityTestUrl, createSecurityTestDatabase, type SecurityTestDatabase } from './database.js';
import { composeSecurityReport, type SecurityScenarioRun, toSecurityScenarioReport, writeSecurityReport } from './report.js';
import { WORKER_SCENARIOS } from './scenarios/index.js';

// Batteria con testi ostili (puntata 81, T08 e T09): crea il database usa e getta, esegue gli scenari del worker uno dopo
// l'altro, poi quelli dell'API in un processo figlio sullo stesso database, scrive il rapporto e cancella sempre il
// database, anche dopo un errore o un'interruzione.

export interface RunSecurityTestInput {
  serviceUrl: string | undefined;
  profile: SecurityTestProfileKey;
  outputDir: string;
  root: string;
  print?: (line: string) => void;
  onDatabase?: (database: SecurityTestDatabase) => void;
  /** Solo per le prove: esegue soltanto questi scenari del worker (predefinito: tutti). */
  onlyWorkerScenarios?: readonly string[];
  /** Solo per le prove: salta il processo dell'API. */
  skipApiScenarios?: boolean;
  /** Solo per le prove: seme dei contrassegni e delle sentinelle, 8–32 cifre esadecimali (predefinito: casuale). */
  seed?: string;
}

export type RunSecurityTestResult =
  | { status: 'rejected'; message: string; exitCode: 1 }
  | { status: 'done'; report: SecurityTestReport; files: { json: string; markdown: string }; exitCode: 0 | 1; databaseName: string | null };

export async function runSecurityTest(input: RunSecurityTestInput): Promise<RunSecurityTestResult> {
  const print = input.print ?? (() => undefined);
  const checked = checkSecurityTestUrl(input.serviceUrl);
  if (!checked.ok) return { status: 'rejected', message: checked.message, exitCode: 1 };
  const started = performance.now();
  const generatedAt = new Date();
  const seed = input.seed ?? randomBytes(8).toString('hex');
  const runs: SecurityScenarioRun[] = [];
  let database: SecurityTestDatabase | null = null;
  let bench: SecurityBench | null = null;
  let postgresVersion: string | null = null;
  let aborted = false;
  let abortReason: string | null = null;
  let dropped = false;
  let texts = 0;
  let categories: string[] = [];
  try {
    print(`Prove con testi ostili, profilo ${input.profile}: server ${checked.masked}.`);
    database = await createSecurityTestDatabase(checked.url);
    input.onDatabase?.(database);
    print(`Database usa e getta ${database.name} creato e migrato.`);
    bench = await startSecurityBench(database.url, input.profile, seed);
    texts = bench.texts.length;
    categories = [...new Set(bench.texts.map((t) => t.category))];
    const [version] = await bench.db.execute<{ v: string }>(sql`select current_setting('server_version') as v`);
    postgresVersion = version?.v?.slice(0, 200) ?? null;
    for (const [key, scenario] of WORKER_SCENARIOS) {
      if (input.onlyWorkerScenarios && !input.onlyWorkerScenarios.includes(key)) continue;
      const scenarioStart = performance.now();
      print(`Scenario «${key}»…`);
      try {
        const draft = await scenario(bench);
        runs.push({ key, ...draft, durationMs: performance.now() - scenarioStart, error: null });
        const failed = draft.checks.filter((c) => c.outcome === 'failed').length;
        print(`  ${failed === 0 ? 'controlli superati' : `${failed} controlli NON superati`} (${draft.cases} casi, ${Math.round(performance.now() - scenarioStart)} ms)`);
      } catch (error) {
        runs.push({ key, description: null, cases: 0, checks: [], notes: [], durationMs: performance.now() - scenarioStart, error: describeError(error) });
        print(`  scenario interrotto: ${describeError(error)}`);
      }
    }
    await bench.close();
    bench = null;
    const apiStart = performance.now();
    const child = input.skipApiScenarios
      ? null
      : (print('Scenari dell’API (processo figlio)…'), await runSecurityApiChild({ root: input.root, databaseUrl: database.url, profile: input.profile, seed }));
    if (child === null) {
      // Nessuno scenario dell'API (solo nelle prove del singolo scenario).
    } else if (child.ok) {
      for (const key of SECURITY_API_SCENARIO_KEYS) {
        const draft = child.result.scenarios.find((s) => s.key === key);
        if (!draft) {
          runs.push({ key, description: null, cases: 0, checks: [], notes: [], durationMs: 0, error: 'Scenario mancante nel risultato dell’API' });
          continue;
        }
        runs.push({ key, description: draft.description, cases: draft.cases, checks: draft.checks, notes: draft.notes, durationMs: draft.durationMs, error: draft.error });
        const failed = draft.checks.filter((c) => c.outcome === 'failed').length;
        print(`  ${key}: ${failed === 0 ? 'controlli superati' : `${failed} controlli NON superati`} (${draft.cases} casi)`);
      }
    } else {
      for (const key of SECURITY_API_SCENARIO_KEYS) {
        runs.push({ key, description: null, cases: 0, checks: [], notes: [], durationMs: performance.now() - apiStart, error: child.error.slice(0, 300) });
      }
      print(`  ${child.error}`);
    }
  } catch (error) {
    aborted = true;
    abortReason = `Batteria interrotta: ${describeError(error)}`;
    print(abortReason);
  } finally {
    if (bench) await bench.close().catch(() => undefined);
    if (database) {
      try {
        dropped = await database.drop();
      } catch {
        dropped = false;
        print(`Attenzione: il database ${database.name} non è stato cancellato: toglilo a mano.`);
      }
    }
  }
  if (database && !dropped) {
    aborted = true;
    abortReason = abortReason ?? `Il database usa e getta ${database.name} non è stato cancellato`;
  }
  // Controllo finale: il database usa e getta non c'è più sul server (altrimenti la batteria non è riuscita).
  if (database && dropped) {
    const service = createDatabase(checked.url, { max: 1 });
    try {
      const rows = await service.db.execute<{ n: number }>(sql`select count(*)::int as n from pg_database where datname = ${database.name}`);
      dropped = (rows[0]?.n ?? 1) === 0;
    } catch {
      dropped = false;
    } finally {
      await service.close();
    }
    if (!dropped) {
      aborted = true;
      abortReason = abortReason ?? `Il database usa e getta ${database.name} risulta ancora sul server`;
    }
  }
  const scenarios = runs.map(toSecurityScenarioReport);
  const report = composeSecurityReport({
    generatedAt,
    profile: input.profile,
    durationMs: performance.now() - started,
    codeVersion: await codeVersion(input.root),
    database: { server: checked.masked, postgresVersion, temporaryDatabase: database?.name ?? null, dropped },
    aborted,
    abortReason,
    catalog: { texts, categories, languages: input.profile === 'piccolo' ? ['it'] : [...HOSTILE_TEXT_LANGUAGES] },
    scenarios,
  });
  const files = await writeSecurityReport(input.outputDir, report);
  print(`Rapporto: ${files.markdown}`);
  print(`Esito: ${report.verdict.outcome === 'passed' ? 'riuscita' : 'NON riuscita'} (${report.verdict.checksFailed} controlli non superati su ${report.verdict.checksTotal}).`);
  return { status: 'done', report, files, exitCode: report.verdict.exitCode, databaseName: database?.name ?? null };
}

export type { SecurityScenarioReport };
