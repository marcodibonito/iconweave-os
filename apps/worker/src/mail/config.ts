import type { GmailCredentials } from '@iconweave/integrations';
import { FIC_SCHEDULE_TZ } from '../fic/config.js';
import { isCronSchedule } from '../scheduled-reads/cron.js';

// Configurazione della lettura della posta, letta solo dal worker (file `.env` della radice):
// - `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`: app OAuth interna al Workspace; `GMAIL_REFRESH_TOKEN`: scritto da
//   `pnpm mail:setup`; `GMAIL_MAILBOX`: indirizzo della casella autorizzata. Ne manca una ⇒ ogni lettura chiude
//   «non configurata». Non escono mai da qui: né nei log, né nel registro, né negli errori, né nel payload.
// - `MAIL_IMPORT_FROM`: inizio della prima finestra (AAAA-MM-GG, mezzanotte a Roma); predefinito 30 giorni prima.
// - `MAIL_IMPORT_SCHEDULE`: espressione cron della lettura pianificata (fuso Europe/Rome), oppure `off`.

export const DEFAULT_MAIL_SCHEDULE = '30 6 * * *';
/** Prima finestra quando `MAIL_IMPORT_FROM` manca. */
export const DEFAULT_MAIL_LOOKBACK_DAYS = 30;

export interface MailWorkerConfig {
  credentials: GmailCredentials | null;
  /** Inizio della prima finestra: data fissa, oppure null per il predefinito. */
  importFrom: string | null;
  schedule: string | null;
}

export class MailConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MailConfigError';
  }
}

const value = (env: NodeJS.ProcessEnv, name: string): string | null => {
  const raw = env[name]?.trim();
  return raw ? raw : null;
};

function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

export function readMailConfig(env: NodeJS.ProcessEnv): MailWorkerConfig {
  const clientId = value(env, 'GMAIL_CLIENT_ID');
  const clientSecret = value(env, 'GMAIL_CLIENT_SECRET');
  const refreshToken = value(env, 'GMAIL_REFRESH_TOKEN');
  const mailbox = value(env, 'GMAIL_MAILBOX');
  const importFrom = value(env, 'MAIL_IMPORT_FROM');
  if (importFrom !== null && !isDate(importFrom)) {
    throw new MailConfigError('MAIL_IMPORT_FROM non valida: serve una data AAAA-MM-GG.');
  }
  if (mailbox !== null && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mailbox)) {
    // Il valore non si ripete nel messaggio.
    throw new MailConfigError('GMAIL_MAILBOX non valida: serve un indirizzo email.');
  }
  const rawSchedule = value(env, 'MAIL_IMPORT_SCHEDULE');
  const schedule = rawSchedule === null ? DEFAULT_MAIL_SCHEDULE : rawSchedule.toLowerCase() === 'off' ? null : rawSchedule;
  if (schedule !== null && !isCronSchedule(schedule)) {
    throw new MailConfigError("MAIL_IMPORT_SCHEDULE non valida: serve un'espressione cron a cinque campi oppure off.");
  }
  return {
    credentials:
      clientId && clientSecret && refreshToken && mailbox ? { clientId, clientSecret, refreshToken, mailbox } : null,
    importFrom,
    schedule,
  };
}

/**
 * Credenziali dell'invio di email (permesso Google distinto, solo `gmail.send`): `GMAIL_SEND_REFRESH_TOKEN`, scritto
 * da `pnpm mail:send-setup`, più `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` e `GMAIL_MAILBOX` condivise con la lettura.
 * Ne manca una ⇒ null: il fornitore d'invio non si registra e un consenso dato resta non consumato.
 */
export function readMailSendCredentials(env: NodeJS.ProcessEnv): GmailCredentials | null {
  const clientId = value(env, 'GMAIL_CLIENT_ID');
  const clientSecret = value(env, 'GMAIL_CLIENT_SECRET');
  const refreshToken = value(env, 'GMAIL_SEND_REFRESH_TOKEN');
  const mailbox = value(env, 'GMAIL_MAILBOX');
  if (mailbox !== null && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mailbox)) {
    throw new MailConfigError('GMAIL_MAILBOX non valida: serve un indirizzo email.');
  }
  return clientId && clientSecret && refreshToken && mailbox ? { clientId, clientSecret, refreshToken, mailbox } : null;
}

/** Mezzanotte di un giorno a Roma, come istante. */
export function romeMidnight(date: string): Date {
  const utc = new Date(`${date}T00:00:00Z`);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: FIC_SCHEDULE_TZ,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(utc);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0');
  const asIfUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'));
  // differenza tra l'ora di Roma e UTC in quel momento (1 o 2 ore)
  return new Date(utc.getTime() - (asIfUtc - utc.getTime()));
}

/** Inizio della prima finestra: quello configurato (mezzanotte a Roma) oppure `DEFAULT_MAIL_LOOKBACK_DAYS` prima. */
export function firstWindowStart(config: Pick<MailWorkerConfig, 'importFrom'>, now: Date): Date {
  if (config.importFrom) return romeMidnight(config.importFrom);
  return new Date(now.getTime() - DEFAULT_MAIL_LOOKBACK_DAYS * 86_400_000);
}
