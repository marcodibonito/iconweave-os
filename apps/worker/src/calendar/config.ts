import type { GoogleCalendarCredentials } from '@iconweave/integrations';
import { isCronSchedule } from '../scheduled-reads/cron.js';

// Configurazione del calendario delle scadenze, letta solo dal worker (file `.env` della radice):
// - `GCAL_CLIENT_ID`, `GCAL_CLIENT_SECRET`: app OAuth (può essere la stessa della posta, ma il token è distinto);
//   `GCAL_REFRESH_TOKEN` e `GCAL_CALENDAR_ID`: scritti da `pnpm calendar:setup` (permesso `calendar.app.created`, il
//   calendario dedicato creato dall'app). Ne manca una ⇒ nessuna sincronizzazione pianificata o dopo le importazioni;
//   quella chiesta a mano chiude «non configurato» senza alcuna richiesta. I valori non escono mai da qui: né nei log,
//   né nel registro, né negli errori, né nel payload (dove il calendario è l'alias `calendar:scadenze`).
// - `CALENDAR_SYNC_SCHEDULE`: espressione cron della sincronizzazione pianificata (fuso Europe/Rome), oppure `off`.

export const DEFAULT_CALENDAR_SCHEDULE = '15 7 * * *';

export interface CalendarWorkerConfig {
  credentials: GoogleCalendarCredentials | null;
  /** Pianificazione; null se spenta. Attiva solo con le credenziali. */
  schedule: string | null;
}

export class CalendarConfigError extends Error {
  readonly code = 'CALENDAR_CONFIG_INVALID';

  constructor(message: string) {
    super(message);
    this.name = 'CalendarConfigError';
  }
}

const value = (env: NodeJS.ProcessEnv, name: string): string | null => {
  const raw = env[name]?.trim();
  return raw ? raw : null;
};

export function readCalendarConfig(env: NodeJS.ProcessEnv): CalendarWorkerConfig {
  const clientId = value(env, 'GCAL_CLIENT_ID');
  const clientSecret = value(env, 'GCAL_CLIENT_SECRET');
  const refreshToken = value(env, 'GCAL_REFRESH_TOKEN');
  const calendarId = value(env, 'GCAL_CALENDAR_ID');
  if (calendarId !== null && (calendarId.length > 1024 || /[\s/?#]/.test(calendarId))) {
    // Il valore non si ripete nel messaggio.
    throw new CalendarConfigError('GCAL_CALENDAR_ID non valido: ripeti pnpm calendar:setup.');
  }
  const rawSchedule = value(env, 'CALENDAR_SYNC_SCHEDULE');
  const schedule = rawSchedule === null ? DEFAULT_CALENDAR_SCHEDULE : rawSchedule.toLowerCase() === 'off' ? null : rawSchedule;
  if (schedule !== null && !isCronSchedule(schedule)) {
    throw new CalendarConfigError("CALENDAR_SYNC_SCHEDULE non valida: serve un'espressione cron a cinque campi oppure off.");
  }
  return {
    credentials:
      clientId && clientSecret && refreshToken && calendarId ? { clientId, clientSecret, refreshToken, calendarId } : null,
    schedule,
  };
}
