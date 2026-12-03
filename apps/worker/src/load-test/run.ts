import { performance } from 'node:perf_hooks';
import type { LoadTestReport } from '@iconweave/contracts';
import { applyLoadThresholdLimits, LOAD_TEST_PROFILES, type LoadTestProfileKey } from '@iconweave/core';
import { sql } from '@iconweave/database';
import { type LoadBench, startLoadBench } from './bench.js';
import { checkLoadTestUrl, createLoadTestDatabase, type LoadTestDatabase } from './database.js';
import { Sampler, type SamplerResult } from './measure.js';
import { codeVersion, composeReport, describeError, machineInfo, type ScenarioRun, toScenarioReport, writeReport } from './report.js';
import {
  concurrentApprovals,
  databaseScenario,
  emergencyStopUnderLoad,
  grantLoadCapabilities,
  l2WithoutConsent,
  processScenario,
  queueAndBriefing,
  repeatedDeliveries,
  SCENARIO_TITLES,
  type ScenarioDraft,
} from './scenarios.js';
import { loadThresholdsForRun, loadThresholdsPath } from './thresholds.js';

// Prova sotto carico (puntata 67): crea il database usa e getta, esegue gli scenari uno dopo l'altro con il
// campionamento acceso, scrive il rapporto e cancella sempre il database, anche dopo un errore o un'interruzione.

export interface RunLoadTestInput {
  /** Indirizzo del server con il database di servizio `postgres` (da LOAD_TEST_DATABASE_URL). */
  serviceUrl: string | undefined;
  profile: LoadTestProfileKey;
  outputDir: string;
  /** Radice del repository (per `git rev-parse` e per il file delle soglie). */
  root: string;
  /** File delle soglie approvate; predefinito `docs/capacita/soglie.json` nella radice. Assente ⇒ soglie proposte. */
  thresholdsPath?: string;
  print?: (line: string) => void;
  /** Chiamato appena il database esiste: chi lancia può cancellarlo su un'interruzione (Ctrl-C). */
  onDatabase?: (database: LoadTestDatabase) => void;
}

export type RunLoadTestResult =
  | { status: 'rejected'; message: string; exitCode: 1 }
  | { status: 'done'; report: LoadTestReport; files: { json: string; markdown: string }; exitCode: 0 | 1; databaseName: string | null };

type ScenarioFn = (bench: LoadBench, profile: (typeof LOAD_TEST_PROFILES)[LoadTestProfileKey]) => Promise<ScenarioDraft>;

const LOAD_SCENARIOS: readonly [ScenarioDraft['key'], ScenarioFn][] = [
  ['repeated_deliveries', repeatedDeliveries],
  ['l2_without_consent', l2WithoutConsent],
  ['concurrent_approvals', concurrentApprovals],
  ['emergency_stop', emergencyStopUnderLoad],
  ['queue_and_briefing', queueAndBriefing],
];

export async function runLoadTest(input: RunLoadTestInput): Promise<RunLoadTestResult> {
  const print = input.print ?? (() => undefined);
  const checked = checkLoadTestUrl(input.serviceUrl);
  if (!checked.ok) return { status: 'rejected', message: checked.message, exitCode: 1 };
  // Soglie prima di creare qualunque cosa: un file non valido ferma la prova, mai un ripiego sui proposti.
  const thresholds = await loadThresholdsForRun(input.thresholdsPath ?? loadThresholdsPath(input.root));
  if (!thresholds.ok) return { status: 'rejected', message: thresholds.message, exitCode: 1 };
  const { limits, source: thresholdSource } = thresholds.effective;
  const withLimits = (draft: ScenarioDraft): ScenarioDraft => ({ ...draft, thresholds: applyLoadThresholdLimits(draft.thresholds, limits) });
  const profile = LOAD_TEST_PROFILES[input.profile];
  const started = performance.now();
  const generatedAt = new Date();
  const runs: ScenarioRun[] = [];
  let database: LoadTestDatabase | null = null;
  let bench: LoadBench | null = null;
  let postgresVersion: string | null = null;
  let aborted = false;
  let abortReason: string | null = null;
  let sampled: SamplerResult | null = null;
  let dropped = false;
  try {
    print(`Prova sotto carico, profilo ${profile.key}: server ${checked.masked}.`);
    print(
      thresholdSource.status === 'approved'
        ? `Soglie approvate, versione ${thresholdSource.version}.`
        : 'Soglie proposte, non approvate (nessuna versione in docs/capacita/soglie.json).',
    );
    database = await createLoadTestDatabase(checked.url);
    input.onDatabase?.(database);
    print(`Database usa e getta ${database.name} creato e migrato.`);
    bench = await startLoadBench(database.url);
    const [version] = await bench.sampler.execute<{ v: string }>(sql`select current_setting('server_version') as v`);
    postgresVersion = version?.v?.slice(0, 200) ?? null;
    await grantLoadCapabilities(bench);
    const sampler = new Sampler(bench.sampler);
    await sampler.start();
    try {
      for (const [key, scenario] of LOAD_SCENARIOS) {
        const scenarioStart = performance.now();
        print(`Scenario «${SCENARIO_TITLES[key]}»…`);
        try {
          const draft = withLimits(await scenario(bench, profile));
          runs.push({ key, title: SCENARIO_TITLES[key], draft, durationMs: performance.now() - scenarioStart, error: null });
          const failed = draft.checks.filter((c) => c.outcome === 'failed').length;
          print(`  ${failed === 0 ? 'controlli superati' : `${failed} controlli NON superati`} (${Math.round(performance.now() - scenarioStart)} ms)`);
        } catch (error) {
          runs.push({ key, title: SCENARIO_TITLES[key], draft: null, durationMs: performance.now() - scenarioStart, error: describeError(error) });
          print(`  scenario interrotto: ${describeError(error)}`);
        }
      }
    } finally {
      sampled = await sampler.stop();
    }
  } catch (error) {
    aborted = true;
    abortReason = `Prova interrotta: ${describeError(error)}`;
    print(abortReason);
  } finally {
    if (bench) await bench.close();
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
    // Un database lasciato in giro rende la prova non riuscita: va tolto a mano.
    aborted = true;
    abortReason = abortReason ?? `Il database usa e getta ${database.name} non è stato cancellato`;
  }
  if (sampled) {
    for (const draft of [databaseScenario(sampled), processScenario(sampled)].map(withLimits)) {
      runs.push({ key: draft.key, title: draft.title, draft, durationMs: sampled.durationMs, error: null });
    }
  }
  const report = composeReport({
    generatedAt,
    profile: profile.key,
    durationMs: performance.now() - started,
    codeVersion: await codeVersion(input.root),
    machine: machineInfo(),
    database: { server: checked.masked, postgresVersion, temporaryDatabase: database?.name ?? null, dropped },
    aborted,
    abortReason,
    scenarios: runs.map(toScenarioReport),
    thresholdSource,
  });
  const files = await writeReport(input.outputDir, report);
  print(`Rapporto: ${files.markdown}`);
  print(`Esito: ${report.verdict.outcome === 'passed' ? 'riuscita' : 'NON riuscita'} (${report.verdict.checksFailed} controlli non superati su ${report.verdict.checksTotal}).`);
  return { status: 'done', report, files, exitCode: report.verdict.exitCode, databaseName: database?.name ?? null };
}
