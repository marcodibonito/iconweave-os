import { randomBytes } from 'node:crypto';
import { open, readdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import {
  type LoadThresholdsFile,
  loadTestReportObservedSchema,
  loadThresholdsFileSchema,
} from '@iconweave/contracts';
import {
  type ApprovedLoadThresholdVersion,
  classifyThresholdChange,
  effectiveLoadThresholds,
  type EffectiveLoadThresholds,
  isLoadThresholdKey,
  LOAD_TEST_REPORT_FILE_PATTERN,
  LOAD_THRESHOLD_KEYS,
  type LoadThresholdChange,
  type LoadThresholdKey,
  type LoadThresholdLimits,
  PROPOSED_LOAD_THRESHOLDS,
} from '@iconweave/core';

// Soglie approvate della prova sotto carico (puntata 71): lettura e validazione di `docs/capacita/soglie.json`, ultimo
// rapporto della cartella, riepilogo di un cambio e scrittura atomica che aggiunge una versione in fondo. Funzioni
// provabili senza terminale: il comando `pnpm load:thresholds` le collega soltanto. Nessun database, nessun `.env`.

/** Percorso del file, relativo alla radice del repository. */
export const LOAD_THRESHOLDS_RELATIVE_PATH = 'docs/capacita/soglie.json';
/** Cartella dei rapporti, relativa alla radice del repository. */
export const LOAD_REPORTS_RELATIVE_DIR = 'docs/capacita';

export function loadThresholdsPath(root: string): string {
  return path.join(root, LOAD_THRESHOLDS_RELATIVE_PATH);
}

export type ParsedThresholdsText = { ok: true; file: LoadThresholdsFile } | { ok: false; message: string };

/** Primo problema dello schema, in parole: percorso del campo e messaggio, mai l'intero contenuto. */
function firstIssue(issues: readonly { path: readonly PropertyKey[]; message: string }[]): string {
  const issue = issues[0];
  if (!issue) return 'contenuto non valido';
  const where = issue.path.map(String).join('.');
  return where ? `${where}: ${issue.message}` : issue.message;
}

/** Legge il testo del file: JSON valido e conforme allo schema, altrimenti un messaggio in parole. */
export function parseLoadThresholdsText(text: string): ParsedThresholdsText {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, message: 'il file non è un JSON valido' };
  }
  const parsed = loadThresholdsFileSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: firstIssue(parsed.error.issues) };
  return { ok: true, file: parsed.data };
}

export type ThresholdsFileState =
  | { status: 'missing' }
  | { status: 'ok'; file: LoadThresholdsFile; text: string }
  | { status: 'invalid'; message: string };

/** Stato del file: assente (vale «nessuna versione»), valido o non valido. Ogni altro errore di lettura ⇒ non valido. */
export async function readLoadThresholdsFile(filePath: string): Promise<ThresholdsFileState> {
  let text: string;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return { status: 'missing' };
    return { status: 'invalid', message: 'il file non si riesce a leggere' };
  }
  const parsed = parseLoadThresholdsText(text);
  return parsed.ok ? { status: 'ok', file: parsed.file, text } : { status: 'invalid', message: parsed.message };
}

/** Versioni del file nella forma delle regole di core. */
export function approvedVersions(file: LoadThresholdsFile | null): ApprovedLoadThresholdVersion[] {
  return (file?.versions ?? []).map((v) => ({ ...v, thresholds: { ...v.thresholds } }));
}

export type LoadThresholdsForRun = { ok: true; effective: EffectiveLoadThresholds } | { ok: false; message: string };

/**
 * Soglie per una prova: file assente ⇒ proposte; valido ⇒ ultima versione (o proposte se l'elenco è vuoto); non
 * valido ⇒ la prova si ferma con il messaggio (mai un ripiego silenzioso sui proposti).
 */
export async function loadThresholdsForRun(filePath: string): Promise<LoadThresholdsForRun> {
  const state = await readLoadThresholdsFile(filePath);
  if (state.status === 'invalid') {
    return {
      ok: false,
      message: `Il file delle soglie ${filePath} non è valido (${state.message}): correggilo o ricrealo con pnpm load:thresholds. La prova non parte.`,
    };
  }
  return { ok: true, effective: effectiveLoadThresholds(approvedVersions(state.status === 'ok' ? state.file : null)) };
}

export interface LatestLoadReport {
  fileName: string;
  generatedAt: string;
  profile: string;
  /** Valore osservato per chiave (null: non misurato). Le chiavi assenti dal rapporto mancano. */
  observed: Partial<Record<LoadThresholdKey, number | null>>;
}

/**
 * Ultimo rapporto JSON della cartella (il nome porta l'ora UTC: l'ordine alfabetico è quello del tempo). Un file
 * illeggibile o di forma sconosciuta si salta e si passa al precedente; nessuno ⇒ null.
 */
export async function latestLoadReport(dir: string): Promise<LatestLoadReport | null> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return null;
  }
  const candidates = names.filter((name) => LOAD_TEST_REPORT_FILE_PATTERN.test(name) && name.endsWith('.json')).sort().reverse();
  for (const fileName of candidates) {
    try {
      const parsed = loadTestReportObservedSchema.safeParse(JSON.parse(await readFile(path.join(dir, fileName), 'utf8')));
      if (!parsed.success) continue;
      const observed: Partial<Record<LoadThresholdKey, number | null>> = {};
      for (const scenario of parsed.data.scenarios) {
        for (const t of scenario.thresholds) if (isLoadThresholdKey(t.key)) observed[t.key] = t.observed;
      }
      return { fileName, generatedAt: parsed.data.generatedAt, profile: parsed.data.profile, observed };
    } catch {
      // file illeggibile: si guarda il precedente
    }
  }
  return null;
}

/** Istante ISO 8601 con lo scostamento di Europe/Rome (per esempio `2026-12-03T10:15:00+01:00`), al secondo. */
export function romeIsoTimestamp(at: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Rome',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'longOffset',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  const offset = (parts.timeZoneName ?? 'GMT').replace('GMT', '') || '+00:00';
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;
}

/** Data in parole italiane (gg/mm/aaaa, fuso Europe/Rome). */
export function italianDate(iso: string): string {
  return new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso));
}

const number = (value: number) => new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 }).format(value);
const withUnit = (key: LoadThresholdKey, value: number) => `${number(value)} ${PROPOSED_LOAD_THRESHOLDS[key].unit}`;

const CHANGE_TEXT: Record<LoadThresholdChange['change'], string> = {
  loosened: 'ALLENTA: accetti un sistema più lento o più pesante',
  tightened: 'restringe: chiedi di più al sistema',
  unchanged: 'invariata',
};

/** Righe del riepilogo di un cambio, in italiano: una per soglia, poi i conteggi. */
export function describeThresholdChange(previous: LoadThresholdLimits, next: LoadThresholdLimits, previousLabel: string): string[] {
  const changes = classifyThresholdChange(previous, next);
  const lines = changes.map((c) =>
    c.change === 'unchanged'
      ? `- ${PROPOSED_LOAD_THRESHOLDS[c.key].label}: ${withUnit(c.key, c.next)} (${CHANGE_TEXT.unchanged})`
      : `- ${PROPOSED_LOAD_THRESHOLDS[c.key].label}: ${withUnit(c.key, c.previous)} → ${withUnit(c.key, c.next)} (${CHANGE_TEXT[c.change]})`,
  );
  const loosened = changes.filter((c) => c.change === 'loosened').length;
  const tightened = changes.filter((c) => c.change === 'tightened').length;
  lines.push(`Rispetto a ${previousLabel}: ${loosened} allentate, ${tightened} ristrette, ${changes.length - loosened - tightened} invariate.`);
  if (loosened > 0) lines.push('Allentare una soglia è una decisione tua (regola 6): il motivo resta scritto nella versione.');
  return lines;
}

/** Testo del file con una versione in più: le versioni precedenti restano quelle lette, campo per campo. */
export function appendVersionText(existingText: string | null, version: ApprovedLoadThresholdVersion): string {
  const raw: { formatVersion: 1; versions: unknown[] } =
    existingText === null ? { formatVersion: 1, versions: [] } : (JSON.parse(existingText) as { formatVersion: 1; versions: unknown[] });
  const entry: Record<string, unknown> = {
    version: version.version,
    approvedAt: version.approvedAt,
    approvedBy: version.approvedBy,
    reason: version.reason,
  };
  if (version.basedOnReport !== undefined) entry.basedOnReport = version.basedOnReport;
  entry.thresholds = Object.fromEntries(LOAD_THRESHOLD_KEYS.map((key) => [key, version.thresholds[key]]));
  return `${JSON.stringify({ formatVersion: raw.formatVersion, versions: [...raw.versions, entry] }, null, 2)}\n`;
}

export type AppendThresholdVersionResult =
  | { status: 'saved'; version: number }
  | { status: 'conflict'; message: string }
  | { status: 'invalid'; message: string };

/**
 * Aggiunge la versione in fondo al file con una scrittura atomica: rilegge il file, controlla che l'ultima versione sia
 * ancora `expectedLastVersion` (0 se il file non c'era) e che il testo letto sia ancora quello (nessuno l'ha cambiato
 * nel frattempo), scrive un file temporaneo nella stessa cartella, lo sincronizza e lo rinomina sul file. Il risultato
 * si ricontrolla con lo schema prima di scriverlo.
 */
export async function appendThresholdVersion(
  filePath: string,
  expectedLastVersion: number,
  version: ApprovedLoadThresholdVersion,
): Promise<AppendThresholdVersionResult> {
  const state = await readLoadThresholdsFile(filePath);
  if (state.status === 'invalid') return { status: 'invalid', message: `Il file delle soglie non è valido (${state.message}): nulla è cambiato.` };
  const existingText = state.status === 'ok' ? state.text : null;
  const lastVersion = state.status === 'ok' ? (state.file.versions.at(-1)?.version ?? 0) : 0;
  if (lastVersion !== expectedLastVersion || version.version !== expectedLastVersion + 1) {
    return { status: 'conflict', message: `Il file delle soglie è cambiato nel frattempo (ultima versione ${lastVersion}): nulla è cambiato, rilancia il comando.` };
  }
  const nextText = appendVersionText(existingText, version);
  const checked = parseLoadThresholdsText(nextText);
  if (!checked.ok) return { status: 'invalid', message: `La nuova versione non è valida (${checked.message}): nulla è cambiato.` };
  const temporary = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    const handle = await open(temporary, 'wx', 0o644);
    try {
      await handle.writeFile(nextText, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    // Ultimo controllo subito prima della rinomina: se il file è cambiato, la nuova versione non lo sovrascrive.
    const again = await readLoadThresholdsFile(filePath);
    const againText = again.status === 'ok' ? again.text : null;
    if (again.status === 'invalid' || againText !== existingText) {
      await rm(temporary, { force: true });
      return { status: 'conflict', message: 'Il file delle soglie è cambiato nel frattempo: nulla è cambiato, rilancia il comando.' };
    }
    await rename(temporary, filePath);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  return { status: 'saved', version: version.version };
}
