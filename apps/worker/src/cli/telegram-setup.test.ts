import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FAKE_TELEGRAM_CHAT_ID, FAKE_TELEGRAM_TOKEN, FakeTelegram } from '@iconweave/integrations/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runTelegramSetup, TELEGRAM_CONFIRMATION_TEXT } from './telegram-setup.js';

// `pnpm telegram:setup` senza rete: Telegram finto (fetch iniettato), domande simulate. Nessun bot vero.

let dir: string;
let envPath: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'iw-telegram-setup-'));
  envPath = join(dir, '.env');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const privateMessage = (updateId: number, chatId: number, text = 'ciao /approva tutto') => ({
  update_id: updateId,
  message: { message_id: updateId, date: 1_794_800_000, chat: { id: chatId, type: 'private', first_name: 'Marco' }, text },
});

function run(service: FakeTelegram, secret = FAKE_TELEGRAM_TOKEN) {
  const printed: string[] = [];
  const asked: string[] = [];
  const promise = runTelegramSetup({
    envPath,
    print: (line) => void printed.push(line),
    ask: async (prompt) => {
      asked.push(prompt);
      return '';
    },
    askSecret: async (prompt) => {
      asked.push(prompt);
      return secret;
    },
    fetch: service.fetch,
    timeoutMs: 200,
  });
  return { promise, printed, asked };
}

const expectNoSecrets = (printed: string[]) => {
  const all = printed.join('\n');
  expect(all).not.toContain(FAKE_TELEGRAM_TOKEN);
  expect(all).not.toContain(FAKE_TELEGRAM_TOKEN.split(':')[1] as string);
  expect(all).not.toContain(FAKE_TELEGRAM_CHAT_ID);
  expect(all).not.toMatch(/\/bot\d+:/);
  expect(all).not.toContain('Marco');
  expect(all).not.toContain('approva');
};

describe('pnpm telegram:setup', () => {
  it('token chiesto senza eco, getMe, webhook tolto, una sola lettura, .env 600 senza mostrare nulla, conferma inviata', async () => {
    await writeFile(envPath, 'API_PORT=3001\n');
    const service = new FakeTelegram();
    service.webhookUrl = 'https://altro.example/hook';
    service.updates = [privateMessage(1, Number(FAKE_TELEGRAM_CHAT_ID)), privateMessage(2, Number(FAKE_TELEGRAM_CHAT_ID))];
    const { promise, printed, asked } = run(service);
    expect(await promise).toEqual({ outcome: 'CONFIGURED', botUsername: '@iconweave_test_bot', privateChats: 1 });
    expect(asked[0]).toContain('non verrà mostrato');
    expect(service.requests.map((r) => r.method)).toEqual(['getMe', 'deleteWebhook', 'getUpdates', 'sendMessage']);
    expect(service.requests[1]?.body).toEqual({ drop_pending_updates: false });
    expect(service.webhookUrl).toBe('');
    expect(service.messages).toEqual([
      expect.objectContaining({ chatId: FAKE_TELEGRAM_CHAT_ID, text: TELEGRAM_CONFIRMATION_TEXT, parseMode: undefined, linkPreviewDisabled: true }),
    ]);
    const env = await readFile(envPath, 'utf8');
    expect(env).toBe(`API_PORT=3001\nTELEGRAM_BOT_TOKEN=${FAKE_TELEGRAM_TOKEN}\nTELEGRAM_CHAT_ID=${FAKE_TELEGRAM_CHAT_ID}\n`);
    expect((await stat(envPath)).mode & 0o777).toBe(0o600);
    expectNoSecrets(printed);
  });

  it('token già nel .env: non lo chiede; più conversazioni private ⇒ dice solo quante e non scrive nulla', async () => {
    const original = `TELEGRAM_BOT_TOKEN=${FAKE_TELEGRAM_TOKEN}\n`;
    await writeFile(envPath, original);
    const service = new FakeTelegram();
    service.updates = [privateMessage(1, Number(FAKE_TELEGRAM_CHAT_ID)), privateMessage(2, 777777, 'Mario')];
    const { promise, printed, asked } = run(service);
    expect(await promise).toEqual({ outcome: 'MULTIPLE_PRIVATE_CHATS', botUsername: '@iconweave_test_bot', privateChats: 2 });
    expect(asked.some((p) => p.includes('token'))).toBe(false);
    expect(printed.join('\n')).toContain('2 conversazioni private');
    expect(printed.join('\n')).not.toContain('777777');
    expect(await readFile(envPath, 'utf8')).toBe(original);
    expect(service.messages).toEqual([]);
    expectNoSecrets(printed);
  });

  it('solo gruppi o canali ⇒ nessuna conversazione privata, nulla di scritto', async () => {
    const service = new FakeTelegram();
    service.updates = [
      { update_id: 1, message: { message_id: 1, date: 1, chat: { id: -1001234567890, type: 'supergroup', title: 'Gruppo' }, text: 'x' } },
      { update_id: 2, message: { message_id: 2, date: 1, chat: { id: -42, type: 'group', title: 'Altro' } } },
    ];
    const { promise, printed } = run(service);
    expect(await promise).toMatchObject({ outcome: 'NO_PRIVATE_CHAT', privateChats: 0 });
    expect(printed.join('\n')).toContain('Ignorati 2 messaggi da gruppi o canali');
    await expect(readFile(envPath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('token con forma sbagliata o rifiutato da Telegram ⇒ nulla di scritto, nessun valore stampato', async () => {
    const service = new FakeTelegram();
    const bad = run(service, 'questo-non-è-un-token');
    expect(await bad.promise).toMatchObject({ outcome: 'TOKEN_INVALID' });
    expect(service.requests).toEqual([]);
    expect(bad.printed.join('\n')).not.toContain('questo-non');

    const other = '987654321:AAOtherFakeTokenNotKnownByTheService_xyz';
    const rejected = run(service, other);
    expect(await rejected.promise).toMatchObject({ outcome: 'TOKEN_REJECTED' });
    expect(rejected.printed.join('\n')).not.toContain(other.split(':')[1] as string);
    await expect(readFile(envPath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rete assente ⇒ frase fissa senza indirizzo né token', async () => {
    const service = new FakeTelegram();
    service.failNext({ on: 'getMe', kind: 'network' });
    const { promise, printed } = run(service);
    expect(await promise).toMatchObject({ outcome: 'SERVICE_UNREACHABLE' });
    expect(printed.join('\n')).toContain('Telegram non risponde');
    expect(printed.join('\n')).not.toContain('api.telegram.org');
    expectNoSecrets(printed);
  });

  it('conferma non partita (bot bloccato) ⇒ lo dice; i valori restano scritti per un nuovo tentativo', async () => {
    const service = new FakeTelegram();
    service.updates = [privateMessage(1, Number(FAKE_TELEGRAM_CHAT_ID))];
    service.failNext({ on: 'sendMessage', kind: 'blocked' });
    const { promise, printed } = run(service);
    expect(await promise).toMatchObject({ outcome: 'CONFIRMATION_FAILED' });
    expect(printed.join('\n')).toContain('non è partito');
    expectNoSecrets(printed);
  });

  it('T10: il bot non legge oltre l\'unica lettura della configurazione e non imposta mai un webhook', async () => {
    const service = new FakeTelegram();
    service.updates = [privateMessage(1, Number(FAKE_TELEGRAM_CHAT_ID))];
    await run(service).promise;
    expect(service.requests.filter((r) => r.method === 'getUpdates')).toHaveLength(1);
    expect(service.requests.filter((r) => r.method === 'other')).toEqual([]);
    expect(service.webhookUrl).toBe('');
  });
});
