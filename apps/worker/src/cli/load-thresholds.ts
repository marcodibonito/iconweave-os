import path from 'node:path';
import {
  buildNextLoadThresholdVersion,
  effectiveLoadThresholds,
  isLoadThresholdApproverAllowed,
  isLoadThresholdLimitAllowed,
  LOAD_THRESHOLD_BOUNDS,
  LOAD_THRESHOLD_KEYS,
  LOAD_THRESHOLD_REASON_MAX,
  type LoadThresholdKey,
  type LoadThresholdLimits,
  PROPOSED_LOAD_THRESHOLDS,
  proposedLoadThresholdLimits,
} from '@iconweave/core';
import {
  appendThresholdVersion,
  approvedVersions,
  describeThresholdChange,
  italianDate,
  latestLoadReport,
  LOAD_REPORTS_RELATIVE_DIR,
  LOAD_THRESHOLDS_RELATIVE_PATH,
  readLoadThresholdsFile,
  romeIsoTimestamp,
} from '../load-test/thresholds.js';

// `pnpm load:thresholds` (puntata 71): il proprietario approva o cambia le soglie della prova sotto carico, nel suo
// terminale. Mostra la versione in vigore, i proposti e l'ultimo rapporto; chiede un valore per soglia, il motivo e chi
// approva; riassume allentamenti e restrizioni e chiede conferma; aggiunge la versione in fondo al file con una
// scrittura atomica. Non legge il `.env`, non tocca il database, non riscrive le versioni precedenti.

export type LoadThresholdsOutcome = 'SAVED' | 'NO_CHANGE' | 'CANCELLED' | 'NOT_INTERACTIVE' | 'INVALID_FILE' | 'INVALID_INPUT' | 'CONFLICT';

export interface RunLoadThresholdsInput {
  /** Radice del repository: il file è `docs/capacita/soglie.json`, i rapporti in `docs/capacita/`. */
  root: string;
  /** Standard input e output sono un terminale interattivo. Senza, il comando rifiuta e non chiede nulla. */
  interactive: boolean;
  ask: (prompt: string) => Promise<string>;
  print: (line: string) => void;
  now?: () => Date;
}

/** Tentativi per una risposta non valida prima di fermarsi senza salvare. */
export const LOAD_THRESHOLDS_MAX_ATTEMPTS = 5;

const number = (value: number) => new Intl.NumberFormat('it-IT').format(value);
const withUnit = (key: LoadThresholdKey, value: number) => `${number(value)} ${PROPOSED_LOAD_THRESHOLDS[key].unit}`;

/** Un valore scritto dal proprietario: vuoto ⇒ il predefinito; altrimenti cifre (punti delle migliaia ammessi). */
export function parseThresholdAnswer(key: LoadThresholdKey, answer: string, fallback: number): { ok: true; value: number } | { ok: false; message: string } {
  const trimmed = answer.trim();
  if (trimmed === '') return { ok: true, value: fallback };
  const digits = /^\d{1,3}(\.\d{3})+$/.test(trimmed) ? trimmed.replaceAll('.', '') : trimmed;
  const bounds = LOAD_THRESHOLD_BOUNDS[key];
  if (!/^\d+$/.test(digits)) return { ok: false, message: `Scrivi un numero intero (da ${number(bounds.min)} a ${number(bounds.max)}), oppure premi invio.` };
  const value = Number(digits);
  if (!isLoadThresholdLimitAllowed(key, value)) {
    return { ok: false, message: `Fuori dai limiti di buon senso: da ${withUnit(key, bounds.min)} a ${withUnit(key, bounds.max)}.` };
  }
  return { ok: true, value };
}

/** Conferma esplicita: solo «sì» (o «si»), senza distinguere le maiuscole. */
export function isExplicitYes(answer: string): boolean {
  return /^s[iì]$/i.test(answer.trim());
}

export async function runLoadThresholds(input: RunLoadThresholdsInput): Promise<{ outcome: LoadThresholdsOutcome; exitCode: 0 | 1 }> {
  const { print, ask } = input;
  if (!input.interactive) {
    print('pnpm load:thresholds si esegue solo nel tuo terminale (serve un terminale interattivo): nulla è cambiato.');
    return { outcome: 'NOT_INTERACTIVE', exitCode: 1 };
  }
  const filePath = path.join(input.root, LOAD_THRESHOLDS_RELATIVE_PATH);
  const state = await readLoadThresholdsFile(filePath);
  if (state.status === 'invalid') {
    print(`Il file ${LOAD_THRESHOLDS_RELATIVE_PATH} non è valido (${state.message}): correggilo a mano prima di aggiungere una versione. Nulla è cambiato.`);
    return { outcome: 'INVALID_FILE', exitCode: 1 };
  }
  const versions = approvedVersions(state.status === 'ok' ? state.file : null);
  const current = effectiveLoadThresholds(versions);
  const proposed = proposedLoadThresholdLimits();
  const lastVersion = versions.at(-1)?.version ?? 0;

  print('Soglie della prova sotto carico');
  print(`File: ${LOAD_THRESHOLDS_RELATIVE_PATH}`);
  if (current.source.status === 'approved') {
    print(`In vigore: versione ${current.source.version} del ${italianDate(current.source.approvedAt)} (${current.source.approvedBy}), motivo: «${current.source.reason}».`);
  } else {
    print('In vigore: nessuna versione approvata, la prova usa le soglie proposte dal codice.');
  }
  const report = await latestLoadReport(path.join(input.root, LOAD_REPORTS_RELATIVE_DIR));
  print(
    report
      ? `Ultimo rapporto: ${report.fileName} (profilo ${report.profile}, ${italianDate(report.generatedAt)}).`
      : 'Ultimo rapporto: nessuno in docs/capacita/ (lancia pnpm load:test per avere i valori osservati).',
  );
  print('Per ogni soglia scrivi il nuovo limite, oppure premi invio per tenere quello indicato. Un limite più alto allenta.');

  const next = {} as Record<LoadThresholdKey, number>;
  for (const key of LOAD_THRESHOLD_KEYS) {
    const definition = PROPOSED_LOAD_THRESHOLDS[key];
    const fallback = current.limits[key];
    const observed = report?.observed[key];
    print('');
    print(`${definition.label}`);
    print(
      `  in vigore ${withUnit(key, current.limits[key])} · proposto ${withUnit(key, proposed[key])} · osservato ${
        observed === undefined ? '—' : observed === null ? 'non misurato' : withUnit(key, observed)
      }`,
    );
    let accepted: number | null = null;
    for (let attempt = 0; attempt < LOAD_THRESHOLDS_MAX_ATTEMPTS && accepted === null; attempt += 1) {
      const parsed = parseThresholdAnswer(key, await ask(`  Nuovo limite in ${definition.unit} [invio = ${number(fallback)}]: `), fallback);
      if (parsed.ok) accepted = parsed.value;
      else print(`  ${parsed.message}`);
    }
    if (accepted === null) {
      print('Troppe risposte non valide: nulla è cambiato.');
      return { outcome: 'INVALID_INPUT', exitCode: 1 };
    }
    next[key] = accepted;
  }

  const unchanged = LOAD_THRESHOLD_KEYS.every((key) => next[key] === current.limits[key]);
  if (unchanged && lastVersion > 0) {
    print('');
    print(`Nessuna soglia cambia rispetto alla versione ${lastVersion}: nulla da salvare.`);
    return { outcome: 'NO_CHANGE', exitCode: 0 };
  }

  print('');
  let reason: string | null = null;
  for (let attempt = 0; attempt < LOAD_THRESHOLDS_MAX_ATTEMPTS && reason === null; attempt += 1) {
    const answer = (await ask(`Motivo (obbligatorio, al più ${LOAD_THRESHOLD_REASON_MAX} caratteri): `)).trim();
    if (answer.length === 0) print('Il motivo è obbligatorio.');
    else if (answer.length > LOAD_THRESHOLD_REASON_MAX) print(`Troppo lungo: ${answer.length} caratteri su ${LOAD_THRESHOLD_REASON_MAX}.`);
    else reason = answer;
  }
  let approvedBy: string | null = null;
  for (let attempt = 0; attempt < LOAD_THRESHOLDS_MAX_ATTEMPTS && approvedBy === null; attempt += 1) {
    const answer = (await ask('Chi approva [invio = proprietario]: ')).trim() || 'proprietario';
    if (isLoadThresholdApproverAllowed(answer)) approvedBy = answer;
    else print('Un nome breve su una riga, senza indirizzi email (al più 60 caratteri).');
  }
  if (reason === null || approvedBy === null) {
    print('Troppe risposte non valide: nulla è cambiato.');
    return { outcome: 'INVALID_INPUT', exitCode: 1 };
  }

  const approvedAt = romeIsoTimestamp((input.now ?? (() => new Date()))());
  const built = buildNextLoadThresholdVersion({
    previous: versions,
    thresholds: next as LoadThresholdLimits,
    reason,
    approvedBy,
    approvedAt,
    basedOnReport: report?.fileName ?? null,
  });
  if (!built.ok) {
    print(`La nuova versione non è valida (${built.errors.map((e) => e.code).join(', ')}): nulla è cambiato.`);
    return { outcome: 'INVALID_INPUT', exitCode: 1 };
  }
  const version = built.version;
  print('');
  print(`Riepilogo della versione ${version.version} (${italianDate(version.approvedAt)}, ${version.approvedBy}):`);
  for (const line of describeThresholdChange(current.limits, next, lastVersion > 0 ? `la versione ${lastVersion}` : 'le soglie proposte')) print(line);
  print(`Motivo: «${version.reason}»`);
  print(version.basedOnReport ? `Rapporto guardato: ${version.basedOnReport}` : 'Rapporto guardato: nessuno');
  print('Le versioni precedenti restano nel file così come sono.');
  if (!isExplicitYes(await ask('Confermi? Scrivi «sì» per salvare: '))) {
    print('Non confermato: nulla è cambiato.');
    return { outcome: 'CANCELLED', exitCode: 0 };
  }
  const saved = await appendThresholdVersion(filePath, lastVersion, version);
  if (saved.status !== 'saved') {
    print(saved.message);
    return { outcome: saved.status === 'conflict' ? 'CONFLICT' : 'INVALID_FILE', exitCode: 1 };
  }
  print(`Versione ${saved.version} aggiunta a ${LOAD_THRESHOLDS_RELATIVE_PATH}. La prossima pnpm load:test la usa.`);
  return { outcome: 'SAVED', exitCode: 0 };
}
