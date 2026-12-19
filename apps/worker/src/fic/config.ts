import type { FattureInCloudCredentials } from '@iconweave/integrations';
import { isCronSchedule } from '../scheduled-reads/cron.js';

// Configurazione dell'importazione da Fatture in Cloud, letta solo dal worker (file `.env` della radice):
// - `FIC_ACCESS_TOKEN`, `FIC_COMPANY_ID`: credenziali. Mancano ⇒ ogni importazione chiude «non configurato».
//   Non escono mai da qui: né nei log, né nel registro, né negli errori.
// - `FIC_IMPORT_FROM`: inizio della finestra (AAAA-MM-GG); predefinito il 1° gennaio dell'anno precedente.
// - `FIC_IMPORT_SCHEDULE`: espressione cron dell'importazione pianificata (fuso Europe/Rome), oppure `off`. All'ora prevista
//   o, se il worker era fermo, appena riparte.

export const DEFAULT_FIC_SCHEDULE = '0 6 * * *';
export const FIC_SCHEDULE_TZ = 'Europe/Rome';

export interface FicWorkerConfig {
  credentials: FattureInCloudCredentials | null;
  /** Inizio della finestra: fisso, oppure null per il predefinito calcolato al momento dell'importazione. */
  importFrom: string | null;
  /** Cron della pianificazione, null se spenta. */
  schedule: string | null;
}

export class FicConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FicConfigError';
  }
}

const value = (env: NodeJS.ProcessEnv, name: string): string | null => {
  const raw = env[name]?.trim();
  return raw ? raw : null;
};

export function readFicConfig(env: NodeJS.ProcessEnv): FicWorkerConfig {
  const accessToken = value(env, 'FIC_ACCESS_TOKEN');
  const companyId = value(env, 'FIC_COMPANY_ID');
  const importFrom = value(env, 'FIC_IMPORT_FROM');
  if (importFrom !== null && !isDate(importFrom)) {
    throw new FicConfigError('FIC_IMPORT_FROM non valida: serve una data AAAA-MM-GG.');
  }
  const rawSchedule = value(env, 'FIC_IMPORT_SCHEDULE');
  const schedule = rawSchedule === null ? DEFAULT_FIC_SCHEDULE : rawSchedule.toLowerCase() === 'off' ? null : rawSchedule;
  if (schedule !== null && !isCronSchedule(schedule)) {
    throw new FicConfigError('FIC_IMPORT_SCHEDULE non valida: serve un\'espressione cron a cinque campi oppure off.');
  }
  return {
    credentials: accessToken && companyId ? { accessToken, companyId } : null,
    importFrom,
    schedule,
  };
}

function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

/** Giorno di calendario a Roma per un istante (la finestra arriva fino a oggi, ora italiana). */
export function romeDate(instant: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: FIC_SCHEDULE_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Inizio della finestra: quello configurato, altrimenti il 1° gennaio dell'anno precedente (ora italiana). */
export function windowStart(config: Pick<FicWorkerConfig, 'importFrom'>, now: Date): string {
  if (config.importFrom) return config.importFrom;
  const year = Number(romeDate(now).slice(0, 4)) - 1;
  return `${year}-01-01`;
}
