import { chmod, writeFile } from 'node:fs/promises';
import { TELEGRAM_API_BASE_URL, TELEGRAM_PRIVATE_CHAT_PATTERN, TELEGRAM_TOKEN_PATTERN } from '@iconweave/integrations';
import { getValue, readEnv, setValue } from './mail-setup.js';

// `pnpm telegram:setup`: collega il bot Telegram delle notifiche, da eseguire solo nel proprio terminale.
// 1. Token: da TELEGRAM_BOT_TOKEN nel .env se c'è ed è valido, altrimenti chiesto senza eco (istruzioni di BotFather).
// 2. `getMe`: il token funziona (si mostra solo il nome pubblico del bot).
// 3. `deleteWebhook`: toglie un eventuale webhook (senza cancellare i messaggi in attesa), altrimenti `getUpdates` non
//    risponde. Il sistema non imposta mai un webhook.
// 4. Il proprietario scrive al bot in privato; una sola lettura `getUpdates`: si accetta solo una conversazione privata.
//    Più conversazioni private ⇒ si dice solo quante sono e si chiede di riprovare; nessun contenuto si mostra o si salva.
// 5. TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID nel .env (permessi 600), senza mostrarli.
// 6. Messaggio di conferma nella conversazione.
// È l'unico punto che legge da Telegram, una volta sola: il worker non legge mai (nessun webhook, nessun polling).
// Errori di rete con frasi fisse: l'indirizzo della Bot API contiene il token e non si stampa mai.

export const TELEGRAM_SETUP_TIMEOUT_MS = 15_000;

export const TELEGRAM_CONFIRMATION_TEXT =
  'Iconweave OS\nCollegamento riuscito: qui arriveranno le notifiche. Il bot non legge i messaggi che gli scrivi e non esegue comandi.';

export interface TelegramSetupOptions {
  envPath: string;
  print: (line: string) => void;
  /** Domanda con eco (solo per «premi Invio»). */
  ask: (prompt: string) => Promise<string>;
  /** Domanda senza eco, per il token. */
  askSecret: (prompt: string) => Promise<string>;
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  apiBaseUrl?: string;
  timeoutMs?: number;
}

export type TelegramSetupOutcome =
  | 'CONFIGURED'
  | 'TOKEN_MISSING'
  | 'TOKEN_INVALID'
  | 'TOKEN_REJECTED'
  | 'SERVICE_UNREACHABLE'
  | 'WEBHOOK_NOT_REMOVED'
  | 'NO_PRIVATE_CHAT'
  | 'MULTIPLE_PRIVATE_CHATS'
  | 'CONFIRMATION_FAILED';

export interface TelegramSetupResult {
  outcome: TelegramSetupOutcome;
  /** Nome pubblico del bot (`@nome`), se il token è stato accettato. Mai il token né la conversazione. */
  botUsername: string | null;
  /** Conversazioni private trovate nell'unica lettura (solo il numero). */
  privateChats: number;
}

const BOTFATHER = [
  'Per creare il bot (una volta sola):',
  '  1. In Telegram apri @BotFather e scrivi /newbot.',
  '  2. Scegli un nome e un nome utente che finisca con «bot».',
  '  3. BotFather risponde con il token (numero:lettere). Non incollarlo in chat, nei documenti o nei ticket.',
  '  4. Facoltativo: /setjoingroups ⇒ Disable, così nessuno può aggiungere il bot a un gruppo.',
];

type Call = { ok: true; result: unknown } | { ok: false; status: number; unreachable: boolean };

export async function runTelegramSetup(options: TelegramSetupOptions): Promise<TelegramSetupResult> {
  const { print } = options;
  const doFetch = options.fetch ?? ((input: string, init: RequestInit) => fetch(input, init));
  const base = (options.apiBaseUrl ?? TELEGRAM_API_BASE_URL).replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? TELEGRAM_SETUP_TIMEOUT_MS;
  const result = (outcome: TelegramSetupOutcome, botUsername: string | null = null, privateChats = 0): TelegramSetupResult => ({
    outcome,
    botUsername,
    privateChats,
  });

  const lines = (await readEnv(options.envPath)).split('\n');
  let token = getValue(lines, 'TELEGRAM_BOT_TOKEN');
  if (token && TELEGRAM_TOKEN_PATTERN.test(token)) {
    print('Uso il token del bot già presente nel .env (non lo mostro).');
  } else {
    if (token) print('Il token nel .env non ha la forma attesa: serve quello nuovo.');
    for (const line of BOTFATHER) print(line);
    token = (await options.askSecret('Incolla il token del bot (non verrà mostrato): ')).trim();
    if (!token) {
      print('Nessun token: non ho scritto nulla.');
      return result('TOKEN_MISSING');
    }
    if (!TELEGRAM_TOKEN_PATTERN.test(token)) {
      print('Il testo incollato non ha la forma di un token di BotFather (numero:lettere): non ho scritto nulla.');
      return result('TOKEN_INVALID');
    }
  }

  const call = async (method: string, body: Record<string, unknown>): Promise<Call> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await doFetch(`${base}/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
        redirect: 'error',
      });
      const parsed = (await response.json().catch(() => null)) as { ok?: unknown; result?: unknown } | null;
      if (response.ok && parsed?.ok === true) return { ok: true, result: parsed.result };
      return { ok: false, status: response.status, unreachable: response.status >= 500 };
    } catch {
      return { ok: false, status: 0, unreachable: true };
    } finally {
      clearTimeout(timer);
    }
  };
  const unreachable = () => {
    print('Telegram non risponde (rete o servizio): non ho scritto nulla. Riprova più tardi.');
    return result('SERVICE_UNREACHABLE');
  };

  const me = await call('getMe', {});
  if (!me.ok) {
    if (me.unreachable) return unreachable();
    print('Telegram non accetta il token (forse revocato o copiato male): non ho scritto nulla. Chiedine uno a @BotFather (/token).');
    return result('TOKEN_REJECTED');
  }
  const username = (me.result as { username?: unknown } | null)?.username;
  const botUsername = typeof username === 'string' && /^[A-Za-z0-9_]{5,64}$/.test(username) ? `@${username}` : null;
  print(`Token valido${botUsername ? `: bot ${botUsername}` : ''}.`);

  const webhook = await call('deleteWebhook', { drop_pending_updates: false });
  if (!webhook.ok) {
    if (webhook.unreachable) return unreachable();
    print('Non sono riuscito a togliere il webhook del bot: non ho scritto nulla.');
    return result('WEBHOOK_NOT_REMOVED', botUsername);
  }

  print(`Ora apri Telegram, cerca ${botUsername ?? 'il tuo bot'} e scrivigli un messaggio qualsiasi in privato (per esempio /start).`);
  print('Il bot non risponde e non esegue comandi: serve solo a sapere in quale conversazione scrivere.');
  await options.ask('Quando hai scritto, premi Invio. ');

  const updates = await call('getUpdates', { timeout: 0, allowed_updates: ['message'] });
  if (!updates.ok) {
    if (updates.unreachable) return unreachable();
    print('Telegram non ha restituito i messaggi del bot: non ho scritto nulla. Riprova.');
    return result('NO_PRIVATE_CHAT', botUsername);
  }
  // Solo identificativo e tipo della conversazione: il testo dei messaggi non si legge.
  const privateChats = new Set<string>();
  let others = 0;
  for (const update of Array.isArray(updates.result) ? updates.result : []) {
    const chat = (update as { message?: { chat?: { id?: unknown; type?: unknown } } } | null)?.message?.chat;
    if (!chat) continue;
    const id = typeof chat.id === 'number' || typeof chat.id === 'string' ? String(chat.id) : '';
    if (chat.type === 'private' && TELEGRAM_PRIVATE_CHAT_PATTERN.test(id)) privateChats.add(id);
    else others++;
  }
  if (others > 0) print(`Ignorati ${others} ${others === 1 ? 'messaggio' : 'messaggi'} da gruppi o canali: valgono solo le conversazioni private.`);
  if (privateChats.size === 0) {
    print('Nessun messaggio privato al bot: non ho scritto nulla. Scrivigli in privato e ripeti pnpm telegram:setup.');
    return result('NO_PRIVATE_CHAT', botUsername);
  }
  if (privateChats.size > 1) {
    print(
      `Al bot hanno scritto ${privateChats.size} conversazioni private: non so quale sia la tua e non ho scritto nulla. ` +
        'Aspetta un giorno (Telegram tiene i messaggi non letti al massimo 24 ore) o crea un bot nuovo, poi scrivi solo tu e riprova.',
    );
    return result('MULTIPLE_PRIVATE_CHATS', botUsername, privateChats.size);
  }
  const [chatId] = [...privateChats] as [string];

  setValue(lines, 'TELEGRAM_BOT_TOKEN', token);
  setValue(lines, 'TELEGRAM_CHAT_ID', chatId);
  await writeFile(options.envPath, lines.join('\n'), { mode: 0o600 });
  await chmod(options.envPath, 0o600);
  print('Scritti TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID nel .env (permessi 600). Non li mostro.');

  const confirmation = await call('sendMessage', {
    chat_id: chatId,
    text: TELEGRAM_CONFIRMATION_TEXT,
    link_preview_options: { is_disabled: true },
  });
  if (!confirmation.ok) {
    print('Il messaggio di conferma non è partito: controlla di non aver bloccato il bot e ripeti pnpm telegram:setup.');
    return result('CONFIRMATION_FAILED', botUsername, 1);
  }
  print('Messaggio di conferma inviato. Riavvia il worker (pnpm dev:worker) e concedi al notifier il permesso');
  print('L0 «telegram.notification.send» sulla risorsa telegram:proprietario da Impostazioni › Agenti:');
  print('senza, gli avvisi restano «permesso mancante».');
  print('Per i link nei messaggi imposta PUBLIC_WEB_URL nel .env (https://…, oppure http://localhost in sviluppo).');
  return result('CONFIGURED', botUsername, 1);
}
