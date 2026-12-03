import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  type LoadScenarioReport,
  type LoadThresholdSourceReport,
  LOAD_TEST_UNKNOWN_VERSION,
  type LoadTestReport,
  loadTestReportSchema,
} from '@iconweave/contracts';
import {
  composeLoadTestVerdict,
  LOAD_TEST_PROFILES,
  LOAD_TEST_REPEAT_WHEN,
  type LoadTestProfileKey,
  loadTestReportBaseName,
  observedSustainableConcurrency,
  roundMs,
  scenarioCheckOutcome,
  scenarioThresholdOutcome,
} from '@iconweave/core';
import type { ScenarioDraft } from './scenarios.js';
import { italianDate } from './thresholds.js';

// Rapporto di capacità: un JSON (schema Zod di `@iconweave/contracts`) e un Markdown in italiano, nella cartella scelta.
// Mai segreti: l'indirizzo del database solo mascherato, nessun dato dell'azienda (il database è usa e getta).

export interface ScenarioRun {
  draft: ScenarioDraft | null;
  key: ScenarioDraft['key'];
  title: string;
  durationMs: number;
  error: string | null;
}

/** Messaggio fisso per un errore: nome e codice, mai il testo (potrebbe contenere un indirizzo o una query). */
export function describeError(error: unknown): string {
  const name = error instanceof Error ? error.name : 'Errore';
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Z0-9_]{1,60}$/.test(code) ? `${name} (${code})` : name;
}

export function toScenarioReport(run: ScenarioRun): LoadScenarioReport {
  const draft = run.draft;
  const interrupted = draft === null || run.error !== null;
  const checks = draft?.checks ?? [];
  const thresholds = draft?.thresholds ?? [];
  return {
    key: run.key,
    title: run.title,
    description: draft?.description ?? 'Scenario interrotto prima di raccogliere le misure.',
    concurrency: draft?.concurrency ?? 0,
    durationMs: roundMs(run.durationMs),
    interrupted,
    error: run.error,
    latencies: draft?.latencies ?? [],
    measures: draft?.measures ?? [],
    checks,
    thresholds,
    checkOutcome: scenarioCheckOutcome(checks, interrupted),
    thresholdOutcome: scenarioThresholdOutcome(thresholds),
  };
}

/** Versione del codice: `git rev-parse --short HEAD` nella radice; se non riesce, «non nota». */
export function codeVersion(root: string): Promise<string> {
  return new Promise((resolve) => {
    execFile('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, timeout: 5000 }, (error, stdout) => {
      const value = String(stdout ?? '').trim();
      resolve(error || !/^[0-9a-f]{4,40}$/.test(value) ? LOAD_TEST_UNKNOWN_VERSION : value);
    });
  });
}

export function machineInfo(): LoadTestReport['machine'] {
  const cpus = os.cpus();
  return {
    cpuModel: (cpus[0]?.model ?? 'non noto').slice(0, 200),
    cpuCount: cpus.length,
    memoryTotalMb: Math.round(os.totalmem() / (1024 * 1024)),
    platform: os.platform(),
    release: os.release().slice(0, 80),
    arch: os.arch(),
    node: process.version,
  };
}

export interface ComposeReportInput {
  generatedAt: Date;
  profile: LoadTestProfileKey;
  durationMs: number;
  codeVersion: string;
  machine: LoadTestReport['machine'];
  database: LoadTestReport['database'];
  aborted: boolean;
  abortReason: string | null;
  scenarios: LoadScenarioReport[];
  /** Provenienza delle soglie usate: predefinita «proposte». */
  thresholdSource?: LoadThresholdSourceReport;
}

export function composeReport(input: ComposeReportInput): LoadTestReport {
  const verdictInputs = input.scenarios.map((s) => ({ checks: s.checks, thresholds: s.thresholds, interrupted: s.interrupted, concurrency: s.concurrency }));
  const verdict = composeLoadTestVerdict(verdictInputs, input.aborted);
  return loadTestReportSchema.parse({
    schemaVersion: 2,
    generatedAt: input.generatedAt.toISOString(),
    profile: input.profile,
    durationMs: roundMs(input.durationMs),
    codeVersion: input.codeVersion,
    machine: input.machine,
    database: input.database,
    aborted: input.aborted,
    abortReason: input.abortReason,
    scenarios: input.scenarios,
    verdict,
    thresholdSource: input.thresholdSource ?? { status: 'proposed' },
    sustainableConcurrency: observedSustainableConcurrency(verdictInputs),
    repeatWhen: [...LOAD_TEST_REPEAT_WHEN],
  });
}

const fmt = (value: number | null, unit = '') => (value === null ? '—' : `${String(value).replace('.', ',')}${unit ? ` ${unit}` : ''}`);
const cell = (value: string | number | boolean) =>
  (typeof value === 'boolean' ? (value ? 'sì' : 'no') : String(value)).replaceAll('|', '\\|').replaceAll('\n', ' ');
const CHECK_TEXT = { passed: 'superato', failed: 'NON superato' } as const;
const THRESHOLD_TEXT = { within: 'entro', over: 'oltre', not_measured: 'non misurata' } as const;

/** Provenienza delle soglie in parole: «soglie approvate, versione N del gg/mm/aaaa, motivo …» o «proposte». */
export function thresholdSourceText(source: LoadThresholdSourceReport): string {
  if (source.status === 'proposed') return 'soglie proposte, non approvate';
  const report = source.basedOnReport ? `, guardando il rapporto ${source.basedOnReport}` : '';
  return `soglie approvate, versione ${source.version} del ${italianDate(source.approvedAt)} (${source.approvedBy}${report}), motivo: «${source.reason.replaceAll('\n', ' ')}»`;
}

/** Limite di una soglia nel Markdown: il valore usato e, se diverso, il proposto accanto. */
export function thresholdLimitText(t: { limit: number; proposedLimit: number; unit: string }): string {
  return t.limit === t.proposedLimit ? fmt(t.limit, t.unit) : `${fmt(t.limit, t.unit)} (proposto ${fmt(t.proposedLimit, t.unit)})`;
}

/** Rapporto in Markdown, in italiano. */
export function reportMarkdown(report: LoadTestReport): string {
  const profile = LOAD_TEST_PROFILES[report.profile];
  const lines: string[] = [];
  const outcome = report.verdict.outcome === 'passed' ? 'RIUSCITA: tutti i controlli superati' : 'NON RIUSCITA';
  lines.push(`# Prova sotto carico — profilo ${report.profile}`, '');
  lines.push(`**Esito: ${outcome}.** Controlli: ${report.verdict.checksTotal}, non superati: ${report.verdict.checksFailed}.`);
  const sourceText = thresholdSourceText(report.thresholdSource);
  lines.push(
    `Soglie: ${report.verdict.thresholds === 'within' ? 'tutte entro' : `${report.verdict.thresholdsOver} oltre, ${report.verdict.thresholdsNotMeasured} non misurate`}. Una soglia superata non rende la prova non riuscita.`,
  );
  lines.push(`In uso: ${sourceText}.`);
  if (report.aborted) lines.push('', `**Prova interrotta:** ${report.abortReason ?? 'motivo non noto'}.`);
  lines.push('', '## Dove e quando', '');
  lines.push(`- Data: ${report.generatedAt} (UTC)`);
  lines.push(`- Durata: ${fmt(Math.round(report.durationMs / 100) / 10, 's')}`);
  lines.push(`- Profilo: ${report.profile} — ${profile.description}`);
  lines.push(`- Versione del codice: ${report.codeVersion}`);
  lines.push(`- Macchina: ${report.machine.cpuModel}, ${report.machine.cpuCount} CPU, ${fmt(report.machine.memoryTotalMb, 'MB')} di memoria, ${report.machine.platform} ${report.machine.release} (${report.machine.arch}), Node.js ${report.machine.node}`);
  lines.push(`- Database: server ${report.database.server}, PostgreSQL ${report.database.postgresVersion ?? 'versione non letta'}; database usa e getta ${report.database.temporaryDatabase ?? '—'} ${report.database.dropped ? 'cancellato alla fine' : 'NON cancellato: va tolto a mano'}`);
  lines.push('- Fornitori: solo finti (nessuna rete, nessun segreto).');
  for (const scenario of report.scenarios) {
    lines.push('', `## ${scenario.title}`, '');
    lines.push(scenario.description, '');
    lines.push(
      `Correttezza: **${CHECK_TEXT[scenario.checkOutcome]}** · tempi: ${scenario.thresholdOutcome === 'within' ? 'entro le soglie' : 'oltre una soglia'} · durata ${fmt(scenario.durationMs, 'ms')}${scenario.concurrency > 0 ? ` · concorrenza ${scenario.concurrency}` : ''}`,
    );
    if (scenario.error) lines.push('', `Scenario interrotto: ${scenario.error}.`);
    if (scenario.latencies.length > 0) {
      lines.push('', '| Tempo | Conteggio | p50 | p95 | p99 | Massimo |', '|---|---:|---:|---:|---:|---:|');
      for (const l of scenario.latencies) {
        lines.push(`| ${cell(l.label)} (ms) | ${l.count} | ${fmt(l.p50)} | ${fmt(l.p95)} | ${fmt(l.p99)} | ${fmt(l.max)} |`);
      }
    }
    if (scenario.measures.length > 0) {
      lines.push('', '| Misura | Valore |', '|---|---:|');
      for (const m of scenario.measures) lines.push(`| ${cell(m.label)} | ${fmt(m.value, m.unit)} |`);
    }
    if (scenario.checks.length > 0) {
      lines.push('', '| Controllo | Atteso | Osservato | Esito |', '|---|---:|---:|---|');
      for (const c of scenario.checks) {
        lines.push(`| ${cell(c.label)} (\`${c.code}\`) | ${cell(c.expected)} | ${cell(c.observed)} | ${CHECK_TEXT[c.outcome]} |`);
      }
    }
    if (scenario.thresholds.length > 0) {
      const header = report.thresholdSource.status === 'approved' ? 'Soglia approvata' : 'Soglia proposta';
      lines.push('', `| ${header} | Limite | Osservato | Esito |`, '|---|---:|---:|---|');
      for (const t of scenario.thresholds) {
        lines.push(`| ${cell(t.label)} | ${cell(thresholdLimitText(t))} | ${fmt(t.observed, t.unit)} | ${THRESHOLD_TEXT[t.outcome]} |`);
      }
    }
  }
  lines.push('', '## Concorrenza sostenibile osservata', '');
  lines.push(
    report.sustainableConcurrency === null
      ? `Nessuno scenario con concorrenza ha superato tutti i controlli restando entro le soglie in uso (${sourceText}): non si indica un valore.`
      : `Fino a **${report.sustainableConcurrency}** consegne o esecuzioni contemporanee gli scenari hanno superato tutti i controlli restando entro le soglie in uso (${sourceText}), su questa macchina e con questo profilo. È un'osservazione, non una garanzia: con il profilo «pieno» il numero è più significativo.`,
  );
  lines.push('', '## Quando ripetere la prova', '');
  for (const when of report.repeatWhen) lines.push(`- ${when}`);
  lines.push('', 'Comando: `LOAD_TEST_DATABASE_URL=postgres://utente:password@host:5432/postgres pnpm load:test --profilo pieno`.');
  lines.push('Soglie: si approvano o si cambiano con `pnpm load:thresholds` (file `docs/capacita/soglie.json`).', '');
  return lines.join('\n');
}

/** Scrive JSON e Markdown nella cartella (creata se manca). Restituisce i due percorsi. */
export async function writeReport(outputDir: string, report: LoadTestReport): Promise<{ json: string; markdown: string }> {
  await mkdir(outputDir, { recursive: true });
  const base = loadTestReportBaseName(new Date(report.generatedAt), report.profile);
  const json = path.join(outputDir, `${base}.json`);
  const markdown = path.join(outputDir, `${base}.md`);
  await writeFile(json, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await writeFile(markdown, reportMarkdown(report), 'utf8');
  return { json, markdown };
}
