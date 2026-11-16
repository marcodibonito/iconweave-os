import { NOTIFICATION_TICK_SCHEDULE } from '@iconweave/contracts';
import { validatePublicWebUrl } from '@iconweave/core';
import { TELEGRAM_PRIVATE_CHAT_PATTERN, TELEGRAM_TOKEN_PATTERN, type TelegramCredentials } from '@iconweave/integrations';

// Configurazione delle notifiche Telegram, letta solo dal worker (file `.env` della radice):
// - `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID`: scritti da `pnpm telegram:setup`. Ne manca uno, o non ha la forma
//   attesa ⇒ notifiche non configurate: nessun controllo periodico, nessun avviso maturato, nessuna scrittura nel
//   registro. Il worker non si ferma per un valore sbagliato: lo dice nella riga di avvio, senza ripeterlo.
// - `PUBLIC_WEB_URL` (non segreto): indirizzo pubblico dell'interfaccia per i link nei messaggi; assente o non valido
//   ⇒ i messaggi partono senza link.
// - `NOTIFICATIONS_SCHEDULE`: espressione cron del controllo periodico (predefinita ogni minuto), oppure `off`.
// I valori non escono mai da qui: né nei log, né nel registro, né negli errori, né nel payload (dove la conversazione è
// l'alias `telegram:proprietario`).

export interface NotificationWorkerConfig {
  credentials: TelegramCredentials | null;
  /** Perché non è configurato (senza valori): `missing` o `invalid`; null se configurato. */
  credentialsIssue: 'missing' | 'invalid' | null;
  /** Base dei link (`PUBLIC_WEB_URL` validato), oppure null. */
  linkBase: string | null;
  linkIssue: 'missing' | 'invalid' | null;
  /** Controllo periodico; null se spento. */
  schedule: string | null;
}

const value = (env: NodeJS.ProcessEnv, name: string): string | null => {
  const raw = env[name]?.trim();
  return raw ? raw : null;
};

export function readNotificationConfig(env: NodeJS.ProcessEnv): NotificationWorkerConfig {
  const botToken = value(env, 'TELEGRAM_BOT_TOKEN');
  const chatId = value(env, 'TELEGRAM_CHAT_ID');
  const credentialsIssue =
    botToken === null || chatId === null
      ? 'missing'
      : TELEGRAM_TOKEN_PATTERN.test(botToken) && TELEGRAM_PRIVATE_CHAT_PATTERN.test(chatId)
        ? null
        : 'invalid';
  const link = validatePublicWebUrl(env.PUBLIC_WEB_URL);
  const rawSchedule = value(env, 'NOTIFICATIONS_SCHEDULE');
  let schedule: string | null = rawSchedule === null ? NOTIFICATION_TICK_SCHEDULE : rawSchedule.toLowerCase() === 'off' ? null : rawSchedule;
  if (schedule !== null && schedule.split(/\s+/).length !== 5) schedule = NOTIFICATION_TICK_SCHEDULE;
  return {
    credentials: credentialsIssue === null && botToken && chatId ? { botToken, chatId } : null,
    credentialsIssue,
    linkBase: link.ok ? link.base : null,
    linkIssue: link.ok ? null : link.reason === 'MISSING' ? 'missing' : 'invalid',
    schedule,
  };
}

/** Riga di avvio: solo «configurate / non configurate» e perché, mai i valori. */
export function describeNotificationConfig(config: NotificationWorkerConfig): string {
  if (!config.credentials) {
    return config.credentialsIssue === 'invalid'
      ? 'notifiche Telegram non configurate (TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID non validi: ripeti pnpm telegram:setup)'
      : 'notifiche Telegram non configurate (TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID mancanti)';
  }
  const link =
    config.linkIssue === null ? 'con i link' : config.linkIssue === 'invalid' ? 'senza link (PUBLIC_WEB_URL non valido)' : 'senza link (PUBLIC_WEB_URL mancante)';
  return `notifiche Telegram configurate, ${link}${config.schedule === null ? ', controllo periodico spento' : ''}`;
}
