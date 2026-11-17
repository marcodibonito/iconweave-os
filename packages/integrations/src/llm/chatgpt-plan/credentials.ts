import { randomBytes, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, mkdir, open, readFile, realpath, rename, stat, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { CHATGPT_DEFAULT_CREDENTIALS_FILE, CHATGPT_DYNAMIC_CLIENT_ID, CHATGPT_PLAN_SCOPE } from './constants.js';

// File delle credenziali di ChatGPT con l'abbonamento. Le credenziali ruotano ogni ora: non stanno nel `.env` né nel
// database, ma in un file JSON fuori dal repository (guida «Sign in», «Store credentials in a local file»: scrittura
// atomica, solo il proprietario può leggere, mai nel repository né nei log). Regole:
// - percorso da CHATGPT_CREDENTIALS_FILE, predefinito ~/.config/iconweave/chatgpt-credentials.json; mai dentro la
//   cartella del progetto (anche attraverso collegamenti simbolici);
// - cartella con permessi 700 (creata così; una cartella esistente più aperta fa rifiutare la scrittura e la lettura),
//   file con permessi 600, file regolare e non un collegamento simbolico, dello stesso utente del processo;
// - scrittura atomica: file temporaneo nella stessa cartella (aperto in esclusiva, 600), fsync, rename, fsync della
//   cartella;
// - un solo rinnovo alla volta anche tra processi (worker e `pnpm chatgpt:setup`): file di blocco accanto al file,
//   aperto in esclusiva, considerato abbandonato dopo `CREDENTIALS_LOCK_STALE_MS`.
// I messaggi d'errore non ripetono mai il contenuto del file.

/** Formati ammessi di `ext_agent_host_id` (pagina principale del flusso): JWK thumbprint, UUID, did:key. */
export const HOST_ID_PATTERN =
  /^(?:urn:ietf:params:oauth:jwk-thumbprint:[A-Za-z0-9:_-]{1,200}|urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|did:key:[A-Za-z0-9]{1,200})$/;

/** Identificativo stabile e opaco dell'host, generato una volta: UUIDv4 (RFC 9562), mai un dato dell'utente. */
export const newHostId = (): string => `urn:uuid:${randomUUID()}`;

/** Identificativo del client rilasciato (`oaiapp_…`): forma prudente, mai il client della registrazione dinamica. */
const clientIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9._:-]{1,200}$/)
  .refine((value) => value !== CHATGPT_DYNAMIC_CLIENT_ID);
const tokenSchema = z.string().min(1).max(20_000).regex(/^[\x21-\x7e]+$/);
const isoSchema = z.iso.datetime({ offset: true });
const scopeSchema = z.string().regex(/^[A-Za-z0-9._:/-]{1,200}$/);

/**
 * Contenuto del file (nomi della guida «Sign in» più `expires_at` assoluto e `reauthorization_required`). Tre forme:
 * - non ancora registrato: solo `ext_agent_host_id` (scritto prima del primo accesso), tutto il resto vuoto;
 * - da riautorizzare: client rilasciato conservato, token cancellati, `reauthorization_required: true`;
 * - utilizzabile: tutto presente, `reauthorization_required: false`.
 */
export const chatGptCredentialsSchema = z
  .strictObject({
    email: z.string().max(320).nullable(),
    issuer: z.string().max(200).nullable(),
    subject: z.string().min(1).max(200).nullable(),
    client_id: clientIdSchema.nullable(),
    ext_agent_host_id: z.string().regex(HOST_ID_PATTERN),
    id_token: tokenSchema.nullable(),
    access_token: tokenSchema.nullable(),
    refresh_token: tokenSchema.nullable(),
    token_type: z.literal('Bearer').nullable(),
    expires_at: isoSchema.nullable(),
    scopes: z.array(scopeSchema).max(50),
    saved_at: isoSchema.nullable(),
    reauthorization_required: z.boolean(),
  })
  .superRefine((value, ctx) => {
    const tokens = [value.id_token, value.access_token, value.refresh_token, value.token_type, value.expires_at];
    if (value.client_id === null) {
      if (tokens.some((t) => t !== null) || value.reauthorization_required) {
        ctx.addIssue({ code: 'custom', message: 'registrazione incompleta con token o stato' });
      }
      return;
    }
    if (value.reauthorization_required) {
      if (value.access_token !== null || value.refresh_token !== null || value.id_token !== null) {
        ctx.addIssue({ code: 'custom', message: 'da riautorizzare ma con token' });
      }
      return;
    }
    const complete = [...tokens, value.email, value.issuer, value.subject, value.saved_at];
    if (complete.some((t) => t === null)) ctx.addIssue({ code: 'custom', message: 'credenziali incomplete' });
  });

export type ChatGptCredentials = z.output<typeof chatGptCredentialsSchema>;

/** Record nuovo, solo con l'identificativo dell'host (prima del primo accesso). */
export const unregisteredCredentials = (hostId: string): ChatGptCredentials => ({
  email: null,
  issuer: null,
  subject: null,
  client_id: null,
  ext_agent_host_id: hostId,
  id_token: null,
  access_token: null,
  refresh_token: null,
  token_type: null,
  expires_at: null,
  scopes: [],
  saved_at: null,
  reauthorization_required: false,
});

/** Stesso record con i token cancellati e «da riautorizzare»: client, host, account e scope restano. */
export const reauthorizationRecord = (record: ChatGptCredentials): ChatGptCredentials => {
  if (record.client_id === null) return { ...unregisteredCredentials(record.ext_agent_host_id) };
  return {
    ...record,
    id_token: null,
    access_token: null,
    refresh_token: null,
    token_type: null,
    expires_at: null,
    reauthorization_required: true,
  };
};

/** Stato del record, senza guardare l'orologio: la scadenza la gestisce il rinnovo. */
export type CredentialsState = 'unregistered' | 'reauthorization_required' | 'plan_not_granted' | 'usable';

export function credentialsState(record: ChatGptCredentials): CredentialsState {
  if (record.client_id === null) return 'unregistered';
  if (record.reauthorization_required) return 'reauthorization_required';
  if (!record.scopes.includes(CHATGPT_PLAN_SCOPE)) return 'plan_not_granted';
  return 'usable';
}

// --- percorso -------------------------------------------------------------------------------------------------------

export type CredentialsPathCheck = { ok: true; path: string } | { ok: false; reason: string };

/** Espande `~` e `~/…` con la cartella dell'utente. */
export function expandHome(value: string, home: string = homedir()): string {
  if (value === '~') return home;
  if (value.startsWith('~/')) return join(home, value.slice(2));
  return value;
}

/** Percorso reale di un percorso che può non esistere ancora: il primo antenato esistente risolto, più il resto. */
async function realish(path: string): Promise<string> {
  let current = path;
  const rest: string[] = [];
  for (;;) {
    try {
      const real = await realpath(current);
      return rest.length === 0 ? real : join(real, ...rest.reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) return path;
      rest.push(basename(current));
      current = parent;
    }
  }
}

const inside = (child: string, parent: string): boolean => {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
};

/**
 * Percorso del file: dal valore della variabile (vuota ⇒ predefinito), espanso e assoluto, MAI dentro la cartella del
 * progetto (confronto anche sui percorsi reali, così un collegamento simbolico non lo aggira). Il motivo del rifiuto
 * non ripete il percorso.
 */
export async function checkCredentialsPath(
  value: string | null | undefined,
  projectRoot: string,
  home: string = homedir(),
): Promise<CredentialsPathCheck> {
  const raw = value?.trim() ? value.trim() : CHATGPT_DEFAULT_CREDENTIALS_FILE;
  const expanded = expandHome(raw, home);
  if (!isAbsolute(expanded)) return { ok: false, reason: 'il percorso deve essere assoluto (oppure iniziare con ~/)' };
  const path = resolve(expanded);
  if (path.endsWith(sep)) return { ok: false, reason: 'il percorso indica una cartella, non un file' };
  const root = resolve(projectRoot);
  if (inside(path, root) || inside(await realish(path), await realish(root))) {
    return { ok: false, reason: 'il file non può stare nella cartella del progetto' };
  }
  return { ok: true, path };
}

/** Percorso da mostrare: la cartella dell'utente diventa `~` (niente nome utente nei log). */
export function displayPath(path: string, home: string = homedir()): string {
  return inside(path, home) ? `~${sep}${relative(home, path)}` : path;
}

// --- lettura ---------------------------------------------------------------------------------------------------------

export type CredentialsReadFailure =
  | 'MISSING'
  | 'NOT_REGULAR_FILE'
  | 'FILE_PERMISSIONS'
  | 'DIRECTORY_PERMISSIONS'
  | 'WRONG_OWNER'
  | 'UNREADABLE'
  | 'INVALID';

export type CredentialsRead = { ok: true; record: ChatGptCredentials } | { ok: false; failure: CredentialsReadFailure };

/** Motivo in parole, senza il percorso né il contenuto. */
export const CREDENTIALS_FAILURE_TEXT: Readonly<Record<CredentialsReadFailure, string>> = {
  MISSING: 'il file delle credenziali non esiste (esegui pnpm chatgpt:setup nel tuo terminale)',
  NOT_REGULAR_FILE: 'il percorso non è un file regolare (collegamenti simbolici non ammessi)',
  FILE_PERMISSIONS: 'il file è leggibile o scrivibile da altri utenti: servono permessi 600',
  DIRECTORY_PERMISSIONS: 'la cartella del file è accessibile ad altri utenti: servono permessi 700',
  WRONG_OWNER: 'il file o la cartella appartengono a un altro utente',
  UNREADABLE: 'il file non si legge',
  INVALID: 'il contenuto del file non è valido',
};

const currentUid = (): number | null => (typeof process.getuid === 'function' ? process.getuid() : null);

/** Cartella del file: deve esistere, essere una cartella, dello stesso utente, senza permessi per gli altri. */
async function checkDirectory(dir: string): Promise<CredentialsReadFailure | null> {
  let info;
  try {
    info = await stat(dir);
  } catch {
    return 'MISSING';
  }
  if (!info.isDirectory()) return 'NOT_REGULAR_FILE';
  const uid = currentUid();
  if (uid !== null && info.uid !== uid) return 'WRONG_OWNER';
  if ((info.mode & 0o077) !== 0) return 'DIRECTORY_PERMISSIONS';
  return null;
}

/** Legge e controlla il file: permessi del file e della cartella, proprietario, contenuto. Non lancia mai. */
export async function readCredentialsFile(path: string): Promise<CredentialsRead> {
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    return { ok: false, failure: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'MISSING' : 'UNREADABLE' };
  }
  if (!info.isFile()) return { ok: false, failure: 'NOT_REGULAR_FILE' };
  const uid = currentUid();
  if (uid !== null && info.uid !== uid) return { ok: false, failure: 'WRONG_OWNER' };
  if ((info.mode & 0o077) !== 0) return { ok: false, failure: 'FILE_PERMISSIONS' };
  const dirProblem = await checkDirectory(dirname(path));
  if (dirProblem !== null) return { ok: false, failure: dirProblem === 'MISSING' ? 'UNREADABLE' : dirProblem };
  let text: string;
  try {
    text = await readFile(path, { encoding: 'utf8', flag: fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW });
  } catch {
    return { ok: false, failure: 'UNREADABLE' };
  }
  if (text.length > 200_000) return { ok: false, failure: 'INVALID' };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, failure: 'INVALID' };
  }
  const parsed = chatGptCredentialsSchema.safeParse(json);
  return parsed.success ? { ok: true, record: parsed.data } : { ok: false, failure: 'INVALID' };
}

// --- scrittura atomica -----------------------------------------------------------------------------------------------

export class CredentialsWriteError extends Error {
  constructor(
    readonly code: 'DIRECTORY_PERMISSIONS' | 'WRONG_OWNER' | 'INVALID' | 'WRITE_FAILED',
    message: string,
  ) {
    super(message);
    this.name = 'CredentialsWriteError';
  }
}

/** Crea la cartella con permessi 700 se manca; una cartella esistente più aperta o di un altro utente si rifiuta. */
async function ensureDirectory(dir: string): Promise<void> {
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
  } catch {
    throw new CredentialsWriteError('WRITE_FAILED', 'Cartella delle credenziali non creata.');
  }
  const problem = await checkDirectory(dir);
  if (problem === 'WRONG_OWNER') throw new CredentialsWriteError('WRONG_OWNER', 'La cartella delle credenziali appartiene a un altro utente.');
  if (problem !== null) {
    throw new CredentialsWriteError(
      'DIRECTORY_PERMISSIONS',
      'La cartella delle credenziali è accessibile ad altri utenti: usa una cartella dedicata con permessi 700 (chmod 700).',
    );
  }
}

/**
 * Scrive il record in modo atomico: controllo del contenuto, file temporaneo nella stessa cartella aperto in esclusiva
 * con permessi 600, fsync, rename sul file, fsync della cartella. In caso d'errore il file di prima resta com'era.
 */
export async function writeCredentialsFile(path: string, record: ChatGptCredentials): Promise<void> {
  const parsed = chatGptCredentialsSchema.safeParse(record);
  if (!parsed.success) throw new CredentialsWriteError('INVALID', 'Record delle credenziali non valido: non scritto.');
  const dir = dirname(path);
  await ensureDirectory(dir);
  const temp = join(dir, `.${basename(path)}.${randomBytes(6).toString('hex')}.tmp`);
  const text = `${JSON.stringify(parsed.data, null, 2)}\n`;
  let handle;
  try {
    handle = await open(temp, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW, 0o600);
    await handle.writeFile(text, 'utf8');
    await handle.chmod(0o600);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temp, path);
  } catch {
    await handle?.close().catch(() => undefined);
    await unlink(temp).catch(() => undefined);
    throw new CredentialsWriteError('WRITE_FAILED', 'Scrittura del file delle credenziali non riuscita: il file di prima non è cambiato.');
  }
  // fsync della cartella: rende durevole il rename (dove il sistema lo ammette).
  try {
    const dirHandle = await open(dir, fsConstants.O_RDONLY);
    await dirHandle.sync().catch(() => undefined);
    await dirHandle.close();
  } catch {
    // non tutti i sistemi aprono una cartella in lettura: il rename è comunque atomico
  }
}

// --- blocco tra processi ----------------------------------------------------------------------------------------------

/** Blocco abbandonato (processo terminato a metà): oltre questo tempo si toglie. Ben oltre il tetto di un rinnovo. */
export const CREDENTIALS_LOCK_STALE_MS = 2 * 60_000;
/** Attesa massima del blocco. */
export const CREDENTIALS_LOCK_WAIT_MS = 90_000;

export class CredentialsLockTimeout extends Error {
  constructor() {
    super('Blocco del file delle credenziali non ottenuto in tempo.');
    this.name = 'CredentialsLockTimeout';
  }
}

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/**
 * Esegue `fn` tenendo il blocco `<file>.lock` (aperto in esclusiva): un solo rinnovo o una sola scrittura alla volta
 * tra il worker e il comando di accesso. Un blocco più vecchio di `staleMs` si considera abbandonato e si toglie.
 */
export async function withCredentialsLock<T>(
  path: string,
  fn: () => Promise<T>,
  options: { staleMs?: number; waitMs?: number; pollMs?: number } = {},
): Promise<T> {
  const lockPath = `${path}.lock`;
  const staleMs = options.staleMs ?? CREDENTIALS_LOCK_STALE_MS;
  const deadline = Date.now() + (options.waitMs ?? CREDENTIALS_LOCK_WAIT_MS);
  await ensureDirectory(dirname(path));
  for (;;) {
    try {
      const handle = await open(lockPath, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW, 0o600);
      await handle.writeFile(`${process.pid} ${new Date().toISOString()}\n`, 'utf8');
      await handle.close();
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw new CredentialsWriteError('WRITE_FAILED', 'Blocco delle credenziali non creato.');
      try {
        const info = await lstat(lockPath);
        if (Date.now() - info.mtimeMs > staleMs) {
          await unlink(lockPath).catch(() => undefined);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() > deadline) throw new CredentialsLockTimeout();
      await sleep(options.pollMs ?? 100);
    }
  }
  try {
    return await fn();
  } finally {
    await unlink(lockPath).catch(() => undefined);
  }
}
