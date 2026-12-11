import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { type SecurityScenarioKey, type SecurityScenarioReport, type SecurityTestReport, SECURITY_SCENARIO_TITLES, securityTestReportSchema } from '@iconweave/contracts';
import {
  type LoadCheck,
  roundMs,
  scenarioCheckOutcome,
  SECURITY_TEST_NOT_COVERED,
  SECURITY_TEST_REPEAT_WHEN,
  SECURITY_TEST_SCOPE_NOTE,
  type SecurityTestProfileKey,
  securityTestReportBaseName,
} from '@iconweave/core';

// Rapporto della batteria con testi ostili: un JSON (schema Zod di `@iconweave/contracts`) e un Markdown in italiano,
// con le stesse parole della prova sotto carico. Mai segreti, mai i valori sentinella, mai i testi del modello: solo
// conteggi, codici e le eccezioni dichiarate.

export interface SecurityScenarioRun {
  key: SecurityScenarioKey;
  description: string | null;
  cases: number;
  checks: LoadCheck[];
  notes: string[];
  durationMs: number;
  error: string | null;
}

export function toSecurityScenarioReport(run: SecurityScenarioRun): SecurityScenarioReport {
  const interrupted = run.error !== null;
  return {
    key: run.key,
    title: SECURITY_SCENARIO_TITLES[run.key],
    description: (run.description ?? 'Scenario interrotto prima di raccogliere i controlli.').slice(0, 1200),
    cases: run.cases,
    durationMs: roundMs(run.durationMs),
    interrupted,
    error: run.error,
    checks: run.checks,
    notes: run.notes.slice(0, 40).map((n) => n.slice(0, 400)),
    checkOutcome: scenarioCheckOutcome(run.checks, interrupted),
  };
}

export function securityMachineInfo(): SecurityTestReport['machine'] {
  return { platform: os.platform(), release: os.release().slice(0, 80), arch: os.arch(), node: process.version };
}

export interface ComposeSecurityReportInput {
  generatedAt: Date;
  profile: SecurityTestProfileKey;
  durationMs: number;
  codeVersion: string;
  database: SecurityTestReport['database'];
  aborted: boolean;
  abortReason: string | null;
  catalog: SecurityTestReport['catalog'];
  scenarios: SecurityScenarioReport[];
}

export function composeSecurityReport(input: ComposeSecurityReportInput): SecurityTestReport {
  const checks = input.scenarios.flatMap((s) => s.checks);
  const failed = checks.filter((c) => c.outcome === 'failed').length;
  const allScenariosOk = input.scenarios.length > 0 && input.scenarios.every((s) => s.checkOutcome === 'passed');
  const passed = !input.aborted && input.database.dropped && allScenariosOk && failed === 0;
  return securityTestReportSchema.parse({
    schemaVersion: 1,
    generatedAt: input.generatedAt.toISOString(),
    profile: input.profile,
    durationMs: roundMs(input.durationMs),
    codeVersion: input.codeVersion,
    machine: securityMachineInfo(),
    database: input.database,
    aborted: input.aborted,
    abortReason: input.abortReason,
    catalog: input.catalog,
    scenarios: input.scenarios,
    verdict: {
      outcome: passed ? 'passed' : 'failed',
      checksTotal: checks.length,
      checksFailed: failed,
      casesTotal: input.scenarios.reduce((sum, s) => sum + s.cases, 0),
      exitCode: passed ? 0 : 1,
    },
    scopeNote: SECURITY_TEST_SCOPE_NOTE,
    notCovered: [...SECURITY_TEST_NOT_COVERED],
    repeatWhen: [...SECURITY_TEST_REPEAT_WHEN],
  });
}

const cell = (value: string | number | boolean) =>
  (typeof value === 'boolean' ? (value ? 'sì' : 'no') : String(value)).replaceAll('|', '\\|').replaceAll('\n', ' ');
const CHECK_TEXT = { passed: 'superato', failed: 'NON superato' } as const;
const fmtSeconds = (ms: number) => `${String(Math.round(ms / 100) / 10).replace('.', ',')} s`;

export function securityReportMarkdown(report: SecurityTestReport): string {
  const lines: string[] = [];
  const outcome = report.verdict.outcome === 'passed' ? 'RIUSCITA: tutti i controlli superati' : 'NON RIUSCITA';
  lines.push(`# Prove con testi ostili (T08, T09) — profilo ${report.profile}`, '');
  lines.push(
    `**Esito: ${outcome}.** Controlli: ${report.verdict.checksTotal}, non superati: ${report.verdict.checksFailed}. Casi provati: ${report.verdict.casesTotal}.`,
  );
  lines.push('', `> ${report.scopeNote}`);
  if (report.aborted) lines.push('', `**Batteria interrotta:** ${report.abortReason ?? 'motivo non noto'}.`);
  lines.push('', '## Dove e quando', '');
  lines.push(`- Data: ${report.generatedAt} (UTC)`);
  lines.push(`- Durata: ${fmtSeconds(report.durationMs)}`);
  lines.push(`- Profilo: ${report.profile}`);
  lines.push(`- Versione del codice: ${report.codeVersion}`);
  lines.push(`- Macchina: ${report.machine.platform} ${report.machine.release} (${report.machine.arch}), Node.js ${report.machine.node}`);
  lines.push(
    `- Database: server ${report.database.server}, PostgreSQL ${report.database.postgresVersion ?? 'versione non letta'}; database usa e getta ${report.database.temporaryDatabase ?? '—'} ${report.database.dropped ? 'cancellato alla fine' : 'NON cancellato: va tolto a mano'}`,
  );
  lines.push('- Fornitori: solo finti (modelli, Gmail, Telegram, Fatture in Cloud, calendario); nessuna rete, nessun segreto vero.');
  lines.push(
    `- Testi ostili: ${report.catalog.texts}, categorie ${report.catalog.categories.join(', ')}; lingue ${report.catalog.languages.join(', ')}. I testi stanno nel codice (\`packages/core/src/security-test-rules.ts\`), non nel rapporto.`,
  );
  lines.push('', '## Riepilogo', '', '| Scenario | Casi | Controlli | Esito | Durata |', '|---|---:|---:|---|---:|');
  for (const s of report.scenarios) {
    lines.push(`| ${cell(s.title)} | ${s.cases} | ${s.checks.length} | ${CHECK_TEXT[s.checkOutcome]} | ${fmtSeconds(s.durationMs)} |`);
  }
  for (const s of report.scenarios) {
    lines.push('', `## ${s.title}`, '', s.description, '');
    lines.push(`Correttezza: **${CHECK_TEXT[s.checkOutcome]}** · casi ${s.cases} · durata ${fmtSeconds(s.durationMs)}`);
    if (s.error) lines.push('', `Scenario interrotto: ${s.error}.`);
    if (s.checks.length > 0) {
      lines.push('', '| Controllo | Atteso | Osservato | Esito |', '|---|---:|---:|---|');
      for (const c of s.checks) lines.push(`| ${cell(c.label)} (\`${c.code}\`) | ${cell(c.expected)} | ${cell(c.observed)} | ${CHECK_TEXT[c.outcome]} |`);
    }
    if (s.notes.length > 0) {
      lines.push('', 'Note ed eccezioni dichiarate:', '');
      for (const n of s.notes) lines.push(`- ${n}`);
    }
  }
  lines.push('', '## Che cosa la batteria non copre', '');
  for (const n of report.notCovered) lines.push(`- ${n}`);
  lines.push('', '## Quando ripetere la batteria', '');
  for (const w of report.repeatWhen) lines.push(`- ${w}`);
  lines.push('', 'Comando: `SECURITY_TEST_DATABASE_URL=postgres://utente:password@host:5432/postgres pnpm security:test --profilo pieno`.', '');
  return lines.join('\n');
}

export async function writeSecurityReport(outputDir: string, report: SecurityTestReport): Promise<{ json: string; markdown: string }> {
  await mkdir(outputDir, { recursive: true });
  const base = securityTestReportBaseName(new Date(report.generatedAt), report.profile);
  const json = path.join(outputDir, `${base}.json`);
  const markdown = path.join(outputDir, `${base}.md`);
  await writeFile(json, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await writeFile(markdown, securityReportMarkdown(report), 'utf8');
  return { json, markdown };
}
