import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  LOAD_TEST_REPORT_FILE_REGEX,
  LOAD_THRESHOLD_BOUNDS_COPY,
  LOAD_THRESHOLD_KEY_VALUES,
  loadTestReportSchema,
  loadThresholdsFileSchema,
} from '@iconweave/contracts';
import {
  type ApprovedLoadThresholdVersion,
  evaluateThreshold,
  LOAD_TEST_REPORT_FILE_PATTERN,
  LOAD_THRESHOLD_BOUNDS,
  LOAD_THRESHOLD_KEYS,
  loadCheck,
  proposedLoadThresholdLimits,
} from '@iconweave/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isExplicitYes, parseThresholdAnswer, runLoadThresholds } from '../cli/load-thresholds.js';
import { composeReport, reportMarkdown, thresholdLimitText, toScenarioReport } from './report.js';
import {
  appendThresholdVersion,
  appendVersionText,
  describeThresholdChange,
  latestLoadReport,
  loadThresholdsForRun,
  parseLoadThresholdsText,
  readLoadThresholdsFile,
  romeIsoTimestamp,
} from './thresholds.js';

// Soglie approvate della prova sotto carico (puntata 71): file, scrittura atomica, comando e rapporto. Tutto in cartelle
// temporanee: mai sul `docs/capacita/soglie.json` vero.

let dir = '';
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'iw-soglie-'));
});
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

const version = (n: number, approvedAt: string, delivery = 500): ApprovedLoadThresholdVersion => ({
  version: n,
  approvedAt,
  approvedBy: 'proprietario',
  reason: `Motivo ${n}`,
  thresholds: { ...proposedLoadThresholdLimits(), delivery_ms_p95: delivery },
});

describe('soglie: copie dei contratti uguali a core', () => {
  it('chiavi, limiti e nome dei rapporti', () => {
    expect([...LOAD_THRESHOLD_KEY_VALUES]).toEqual([...LOAD_THRESHOLD_KEYS]);
    expect(LOAD_THRESHOLD_BOUNDS_COPY).toEqual(LOAD_THRESHOLD_BOUNDS);
    expect(LOAD_TEST_REPORT_FILE_REGEX.source).toBe(LOAD_TEST_REPORT_FILE_PATTERN.source);
  });
});

describe('soglie: lettura del file', () => {
  it('assente vale «nessuna versione» e la prova usa le proposte', async () => {
    const file = path.join(dir, 'soglie.json');
    expect(await readLoadThresholdsFile(file)).toEqual({ status: 'missing' });
    expect(await loadThresholdsForRun(file)).toEqual({ ok: true, effective: { source: { status: 'proposed' }, limits: proposedLoadThresholdLimits() } });
  });

  it('illeggibile o non valido ferma la prova con un messaggio in parole, mai un ripiego sui proposti', async () => {
    const file = path.join(dir, 'soglie.json');
    for (const text of ['{ non json', JSON.stringify({ formatVersion: 1, versions: [{ version: 2 }] }), '[]']) {
      await writeFile(file, text);
      const state = await readLoadThresholdsFile(file);
      expect(state.status).toBe('invalid');
      const run = await loadThresholdsForRun(file);
      expect(run.ok).toBe(false);
      if (!run.ok) expect(run.message).toContain('La prova non parte');
    }
    expect(parseLoadThresholdsText('{ non json')).toEqual({ ok: false, message: 'il file non è un JSON valido' });
    // una cartella al posto del file: non leggibile
    const folder = path.join(dir, 'cartella.json');
    await mkdir(folder);
    expect(await readLoadThresholdsFile(folder)).toMatchObject({ status: 'invalid' });
  });

  it('valido: vale l’ultima versione', async () => {
    const file = path.join(dir, 'soglie.json');
    await writeFile(file, appendVersionText(appendVersionText(null, version(1, '2026-12-03T10:00:00+01:00', 400)), version(2, '2026-12-04T10:00:00+01:00', 650)));
    const run = await loadThresholdsForRun(file);
    expect(run.ok && run.effective.limits.delivery_ms_p95).toBe(650);
    expect(run.ok && run.effective.source).toMatchObject({ status: 'approved', version: 2 });
  });
});

describe('soglie: scrittura che aggiunge in fondo', () => {
  it('crea il file alla prima versione e aggiunge le successive senza riscrivere le precedenti', async () => {
    const file = path.join(dir, 'soglie.json');
    expect(await appendThresholdVersion(file, 0, version(1, '2026-12-03T10:00:00+01:00', 400))).toEqual({ status: 'saved', version: 1 });
    const first = await readFile(file, 'utf8');
    // un campo scritto a mano nella prima versione, con un ordine dei campi diverso, resta com'era
    const edited = JSON.parse(first) as { versions: Record<string, unknown>[] };
    const v1 = edited.versions[0] as Record<string, unknown>;
    edited.versions[0] = { thresholds: v1.thresholds, reason: 'Motivo scritto a mano', version: 1, approvedAt: v1.approvedAt, approvedBy: v1.approvedBy };
    await writeFile(file, JSON.stringify(edited, null, 2));
    expect(await appendThresholdVersion(file, 1, version(2, '2026-12-04T10:00:00+01:00', 650))).toEqual({ status: 'saved', version: 2 });
    const after = JSON.parse(await readFile(file, 'utf8')) as { versions: Record<string, unknown>[] };
    expect(after.versions[0]).toEqual(edited.versions[0]);
    expect(Object.keys(after.versions[0] as object)).toEqual(['thresholds', 'reason', 'version', 'approvedAt', 'approvedBy']);
    expect(after.versions.map((v) => v.version)).toEqual([1, 2]);
    expect(loadThresholdsFileSchema.safeParse(after).success).toBe(true);
    // nessun file temporaneo rimasto
    expect(await readdir(dir)).toEqual(['soglie.json']);
  });

  it('rifiuta se il file è cambiato nel frattempo o se la versione non è la successiva', async () => {
    const file = path.join(dir, 'soglie.json');
    await appendThresholdVersion(file, 0, version(1, '2026-12-03T10:00:00+01:00'));
    const before = await readFile(file, 'utf8');
    expect(await appendThresholdVersion(file, 0, version(1, '2026-12-04T10:00:00+01:00'))).toMatchObject({ status: 'conflict' });
    expect(await appendThresholdVersion(file, 1, version(3, '2026-12-04T10:00:00+01:00'))).toMatchObject({ status: 'conflict' });
    // data all'indietro: la nuova versione non è valida
    expect(await appendThresholdVersion(file, 1, version(2, '2026-12-01T10:00:00+01:00'))).toMatchObject({ status: 'invalid' });
    expect(await readFile(file, 'utf8')).toBe(before);
    expect(await readdir(dir)).toEqual(['soglie.json']);
  });

  it('non tocca un file non valido', async () => {
    const file = path.join(dir, 'soglie.json');
    await writeFile(file, '{ rotto');
    expect(await appendThresholdVersion(file, 0, version(1, '2026-12-03T10:00:00+01:00'))).toMatchObject({ status: 'invalid' });
    expect(await readFile(file, 'utf8')).toBe('{ rotto');
  });
});

describe('soglie: ultimo rapporto, date e riepilogo', () => {
  it('ultimo rapporto JSON per nome, anche della versione 1; i file rotti si saltano', async () => {
    expect(await latestLoadReport(path.join(dir, 'manca'))).toBeNull();
    expect(await latestLoadReport(dir)).toBeNull();
    const report = (observed: number) => ({
      schemaVersion: 1,
      generatedAt: '2026-12-02T16:31:29.000Z',
      profile: 'pieno',
      scenarios: [{ thresholds: [{ key: 'delivery_ms_p95', observed }, { key: 'briefing_ms', observed: null }, { key: 'sconosciuta', observed: 1 }] }],
    });
    await writeFile(path.join(dir, 'prova-carico-20261201-100000-pieno.json'), JSON.stringify(report(11)));
    await writeFile(path.join(dir, 'prova-carico-20261202-163129-pieno.json'), JSON.stringify(report(22)));
    await writeFile(path.join(dir, 'prova-carico-20261203-100000-piccolo.json'), '{ rotto');
    await writeFile(path.join(dir, 'prova-carico-20261204-100000-piccolo.md'), '# solo markdown');
    expect(await latestLoadReport(dir)).toEqual({
      fileName: 'prova-carico-20261202-163129-pieno.json',
      generatedAt: '2026-12-02T16:31:29.000Z',
      profile: 'pieno',
      observed: { delivery_ms_p95: 22, briefing_ms: null },
    });
  });

  it('istante con lo scostamento di Roma, ora legale compresa', () => {
    expect(romeIsoTimestamp(new Date('2026-12-03T09:15:07.900Z'))).toBe('2026-12-03T10:15:07+01:00');
    expect(romeIsoTimestamp(new Date('2026-07-01T09:15:07Z'))).toBe('2026-07-01T11:15:07+02:00');
  });

  it('riepilogo in parole: allentamenti, restrizioni e invariate', () => {
    const previous = proposedLoadThresholdLimits();
    const lines = describeThresholdChange(previous, { ...previous, delivery_ms_p95: 700, db_connections_peak: 60 }, 'le soglie proposte');
    expect(lines.join('\n')).toContain('Consegna al Tool Gateway (p95): 500 ms → 700 ms (ALLENTA');
    expect(lines.join('\n')).toContain('Connessioni al database (picco): 80 connessioni → 60 connessioni (restringe');
    expect(lines).toContain('Rispetto a le soglie proposte: 1 allentate, 1 ristrette, 6 invariate.');
    expect(lines.at(-1)).toContain('regola 6');
  });
});

describe('soglie: risposte del comando', () => {
  it('invio tiene il predefinito; cifre con i punti delle migliaia; fuori limite o non numeri rifiutati', () => {
    expect(parseThresholdAnswer('delivery_ms_p95', '', 500)).toEqual({ ok: true, value: 500 });
    expect(parseThresholdAnswer('delivery_ms_p95', ' 650 ', 500)).toEqual({ ok: true, value: 650 });
    expect(parseThresholdAnswer('briefing_ms', '15.000', 1)).toEqual({ ok: true, value: 15000 });
    for (const bad of ['0', '-5', '1,5', 'tanti', '60001', '1e3']) expect(parseThresholdAnswer('delivery_ms_p95', bad, 500).ok, bad).toBe(false);
    expect(isExplicitYes('sì')).toBe(true);
    expect(isExplicitYes(' SI ')).toBe(true);
    for (const no of ['', 's', 'y', 'yes', 'si grazie', 'no']) expect(isExplicitYes(no), no).toBe(false);
  });
});

describe('soglie: comando pnpm load:thresholds', () => {
  const scripted = (answers: string[]) => {
    const asked: string[] = [];
    return {
      asked,
      ask: async (prompt: string) => {
        asked.push(prompt);
        const answer = answers.shift();
        if (answer === undefined) throw new Error('Nessuna risposta preparata');
        return answer;
      },
    };
  };
  const capacity = () => path.join(dir, 'docs', 'capacita');

  it('senza terminale rifiuta, non chiede nulla e non scrive nulla', async () => {
    const lines: string[] = [];
    const { ask, asked } = scripted([]);
    const result = await runLoadThresholds({ root: dir, interactive: false, ask, print: (l) => lines.push(l) });
    expect(result).toEqual({ outcome: 'NOT_INTERACTIVE', exitCode: 1 });
    expect(asked).toEqual([]);
    expect(lines.join('\n')).toContain('solo nel tuo terminale');
    expect(await readdir(dir)).toEqual([]);
  });

  it('prima versione: proposti come predefiniti, motivo, conferma, file nuovo con il rapporto guardato', async () => {
    await mkdir(capacity(), { recursive: true });
    await writeFile(
      path.join(capacity(), 'prova-carico-20261202-163129-pieno.json'),
      JSON.stringify({ schemaVersion: 1, generatedAt: '2026-12-02T16:31:29.000Z', profile: 'pieno', scenarios: [{ thresholds: [{ key: 'delivery_ms_p95', observed: 37.5 }] }] }),
    );
    const lines: string[] = [];
    // otto soglie: la prima cambiata, una risposta sbagliata e poi giusta, le altre con invio
    const { ask } = scripted(['650', 'tanti', '250', '', '', '', '', '', '', 'Prova piena del 2/12 guardata', '', 'sì']);
    const result = await runLoadThresholds({ root: dir, interactive: true, ask, print: (l) => lines.push(l), now: () => new Date('2026-12-03T09:00:00Z') });
    expect(result).toEqual({ outcome: 'SAVED', exitCode: 0 });
    const text = lines.join('\n');
    expect(text).toContain('nessuna versione approvata');
    expect(text).toContain('Ultimo rapporto: prova-carico-20261202-163129-pieno.json');
    expect(text).toContain('osservato 37,5 ms');
    expect(text).toContain('Scrivi un numero intero');
    expect(text).toContain('1 allentate, 1 ristrette');
    const saved = loadThresholdsFileSchema.parse(JSON.parse(await readFile(path.join(capacity(), 'soglie.json'), 'utf8')));
    expect(saved.versions).toEqual([
      {
        version: 1,
        approvedAt: '2026-12-03T10:00:00+01:00',
        approvedBy: 'proprietario',
        reason: 'Prova piena del 2/12 guardata',
        basedOnReport: 'prova-carico-20261202-163129-pieno.json',
        thresholds: { ...proposedLoadThresholdLimits(), delivery_ms_p95: 650, l2_denial_ms_p95: 250 },
      },
    ]);

    // seconda volta: predefiniti = versione in vigore; nessun cambio ⇒ nulla da salvare
    const again = scripted(['', '', '', '', '', '', '', '']);
    expect(await runLoadThresholds({ root: dir, interactive: true, ask: again.ask, print: () => undefined })).toEqual({ outcome: 'NO_CHANGE', exitCode: 0 });
    expect(again.asked[0]).toContain('[invio = 650]');

    // senza «sì» esplicito nulla cambia
    const before = await readFile(path.join(capacity(), 'soglie.json'), 'utf8');
    const cancel = scripted(['700', '', '', '', '', '', '', '', 'Motivo', '', 'ok']);
    expect(await runLoadThresholds({ root: dir, interactive: true, ask: cancel.ask, print: () => undefined })).toEqual({ outcome: 'CANCELLED', exitCode: 0 });
    expect(await readFile(path.join(capacity(), 'soglie.json'), 'utf8')).toBe(before);
  });

  it('file non valido: rifiuta prima di chiedere i valori', async () => {
    await mkdir(capacity(), { recursive: true });
    await writeFile(path.join(capacity(), 'soglie.json'), '{ rotto');
    const { ask, asked } = scripted([]);
    expect(await runLoadThresholds({ root: dir, interactive: true, ask, print: () => undefined })).toEqual({ outcome: 'INVALID_FILE', exitCode: 1 });
    expect(asked).toEqual([]);
  });

  it('troppe risposte non valide: si ferma senza scrivere', async () => {
    const { ask } = scripted(['x', 'x', 'x', 'x', 'x']);
    expect(await runLoadThresholds({ root: dir, interactive: true, ask, print: () => undefined })).toEqual({ outcome: 'INVALID_INPUT', exitCode: 1 });
    expect(await readdir(dir)).toEqual([]);
  });
});

describe('soglie: rapporto con e senza versioni', () => {
  const base = {
    generatedAt: new Date('2026-12-03T08:00:00.000Z'),
    profile: 'piccolo' as const,
    durationMs: 1234,
    codeVersion: 'abc1234',
    machine: { cpuModel: 'CPU', cpuCount: 4, memoryTotalMb: 8192, platform: 'linux', release: '6', arch: 'x64', node: 'v26' },
    database: { server: 'postgres://u:***@h:5432/postgres', postgresVersion: '16.15', temporaryDatabase: 'iw_load_0123456789abcdef', dropped: true },
    aborted: false,
    abortReason: null,
  };
  const scenario = (limit: number) => {
    const draft = {
      key: 'repeated_deliveries' as const,
      title: 'Consegne ripetute',
      description: 'Descrizione',
      concurrency: 8,
      latencies: [],
      measures: [],
      checks: [loadCheck('PROVIDER_CALLS', 'Chiamate', 3, 3)],
      thresholds: [evaluateThreshold('delivery_ms_p95', 600, { ...proposedLoadThresholdLimits(), delivery_ms_p95: limit })],
    };
    return toScenarioReport({ key: draft.key, title: draft.title, draft, durationMs: 10, error: null });
  };

  it('senza versioni: «soglie proposte, non approvate», nessun proposto accanto', () => {
    const report = composeReport({ ...base, scenarios: [scenario(500)] });
    expect(report.schemaVersion).toBe(2);
    expect(report.thresholdSource).toEqual({ status: 'proposed' });
    const text = reportMarkdown(report);
    expect(text).toContain('In uso: soglie proposte, non approvate.');
    expect(text).toContain('| Soglia proposta | Limite |');
    expect(text).toContain('| Consegna al Tool Gateway (p95) | 500 ms | 600 ms | oltre |');
    expect(report.sustainableConcurrency).toBeNull();
  });

  it('con una versione: «soglie approvate, versione N del gg/mm/aaaa, motivo …» e il proposto accanto se diverso', () => {
    const thresholdSource = {
      status: 'approved' as const,
      version: 3,
      approvedAt: '2026-12-03T10:00:00+01:00',
      approvedBy: 'proprietario',
      reason: 'Prova piena guardata',
      basedOnReport: 'prova-carico-20261202-163129-pieno.json',
    };
    const report = composeReport({ ...base, scenarios: [scenario(800)], thresholdSource });
    expect(loadTestReportSchema.parse(report)).toEqual(report);
    expect(report.scenarios[0]?.thresholds[0]).toMatchObject({ limit: 800, proposedLimit: 500, outcome: 'within' });
    expect(report.sustainableConcurrency).toBe(8);
    const text = reportMarkdown(report);
    expect(text).toContain(
      'In uso: soglie approvate, versione 3 del 03/12/2026 (proprietario, guardando il rapporto prova-carico-20261202-163129-pieno.json), motivo: «Prova piena guardata».',
    );
    expect(text).toContain('| Soglia approvata | Limite |');
    expect(text).toContain('| Consegna al Tool Gateway (p95) | 800 ms (proposto 500 ms) | 600 ms | entro |');
    expect(thresholdLimitText({ limit: 500, proposedLimit: 500, unit: 'ms' })).toBe('500 ms');
  });
});
