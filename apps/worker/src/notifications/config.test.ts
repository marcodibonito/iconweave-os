import { FAKE_TELEGRAM_CHAT_ID, FAKE_TELEGRAM_TOKEN } from '@iconweave/integrations/testing';
import { describe, expect, it } from 'vitest';
import { describeNotificationConfig, readNotificationConfig } from './config.js';

describe('configurazione delle notifiche', () => {
  it('senza variabili: non configurate, nessun link, controllo ogni minuto (che però non parte senza credenziali)', () => {
    const config = readNotificationConfig({});
    expect(config).toEqual({ credentials: null, credentialsIssue: 'missing', linkBase: null, linkIssue: 'missing', schedule: '* * * * *' });
    expect(describeNotificationConfig(config)).toBe('notifiche Telegram non configurate (TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID mancanti)');
  });

  it('valori validi: configurate con i link; la riga di avvio non contiene mai i valori', () => {
    const config = readNotificationConfig({
      TELEGRAM_BOT_TOKEN: ` ${FAKE_TELEGRAM_TOKEN} `,
      TELEGRAM_CHAT_ID: FAKE_TELEGRAM_CHAT_ID,
      PUBLIC_WEB_URL: 'https://os.example.it/',
    });
    expect(config.credentials).toEqual({ botToken: FAKE_TELEGRAM_TOKEN, chatId: FAKE_TELEGRAM_CHAT_ID });
    expect(config.linkBase).toBe('https://os.example.it');
    const line = describeNotificationConfig(config);
    expect(line).toBe('notifiche Telegram configurate, con i link');
    expect(line).not.toContain(FAKE_TELEGRAM_TOKEN);
    expect(line).not.toContain(FAKE_TELEGRAM_CHAT_ID);
  });

  it('token o conversazione con una forma sbagliata (gruppo, canale): non configurate, senza ripetere il valore', () => {
    for (const env of [
      { TELEGRAM_BOT_TOKEN: 'non-un-token', TELEGRAM_CHAT_ID: FAKE_TELEGRAM_CHAT_ID },
      { TELEGRAM_BOT_TOKEN: FAKE_TELEGRAM_TOKEN, TELEGRAM_CHAT_ID: '-1001234567890' },
    ]) {
      const config = readNotificationConfig(env);
      expect(config.credentials).toBeNull();
      expect(config.credentialsIssue).toBe('invalid');
      const line = describeNotificationConfig(config);
      expect(line).toContain('non validi');
      expect(line).not.toContain('non-un-token');
      expect(line).not.toContain('-1001234567890');
    }
  });

  it('PUBLIC_WEB_URL non valido o con parametri ⇒ senza link; NOTIFICATIONS_SCHEDULE=off spegne il controllo', () => {
    for (const url of ['http://os.example.it', 'ftp://x', 'https://os.example.it/?token=1', 'javascript:alert(1)']) {
      const config = readNotificationConfig({ TELEGRAM_BOT_TOKEN: FAKE_TELEGRAM_TOKEN, TELEGRAM_CHAT_ID: FAKE_TELEGRAM_CHAT_ID, PUBLIC_WEB_URL: url });
      expect(config.linkBase).toBeNull();
      expect(config.linkIssue).toBe('invalid');
    }
    expect(readNotificationConfig({ PUBLIC_WEB_URL: 'http://localhost:3100' }).linkBase).toBe('http://localhost:3100');
    const off = readNotificationConfig({ TELEGRAM_BOT_TOKEN: FAKE_TELEGRAM_TOKEN, TELEGRAM_CHAT_ID: FAKE_TELEGRAM_CHAT_ID, NOTIFICATIONS_SCHEDULE: 'OFF' });
    expect(off.schedule).toBeNull();
    expect(describeNotificationConfig(off)).toContain('controllo periodico spento');
    expect(readNotificationConfig({ NOTIFICATIONS_SCHEDULE: 'ogni tanto' }).schedule).toBe('* * * * *');
  });
});
