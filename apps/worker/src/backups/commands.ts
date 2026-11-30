import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';

// Comandi di PostgreSQL (`pg_dump`, `pg_restore`), eseguiti SENZA shell: argomenti come array, nessuna espansione,
// nessuna sostituzione. La password arriva solo nell'ambiente del processo figlio (`PGPASSWORD`); gli argomenti portano
// solo utente e nome del database. L'uscita d'errore del comando non si salva né si scrive nel log: se ne tengono al più
// pochi byte in memoria, solo per le prove, e l'esito è un codice d'uscita.

/** Parti del collegamento al database utili ai comandi (mai salvate, mai scritte nel log). */
export interface DatabaseTarget {
  host: string;
  port: string;
  user: string;
  password: string;
  database: string;
}

export function databaseTarget(url: string): DatabaseTarget {
  const parsed = new URL(url);
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') throw new Error('Collegamento al database non valido');
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!database) throw new Error('Collegamento al database senza nome');
  return {
    host: parsed.hostname || 'localhost',
    port: parsed.port || '5432',
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database,
  };
}

/** Lo stesso collegamento su un altro database dello stesso server. */
export function urlForDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${encodeURIComponent(database)}`;
  return parsed.toString();
}

/** Ambiente del processo figlio: il minimo indispensabile, più le variabili di PostgreSQL. */
export function commandEnv(target: DatabaseTarget, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR', 'DOCKER_HOST', 'DOCKER_CONFIG', 'DOCKER_CONTEXT']) {
    if (base[name] !== undefined) env[name] = base[name];
  }
  env.PGHOST = target.host;
  env.PGPORT = target.port;
  env.PGPASSWORD = target.password;
  env.PGCONNECT_TIMEOUT = '10';
  return env;
}

export const STDERR_KEEP_BYTES = 2048;

export interface RunningCommand {
  /** Uscita standard del comando (per `pg_dump`). */
  stdout: Readable;
  /** Ingresso standard del comando (per `pg_restore`). */
  stdin: Writable;
  /** Esito: codice d'uscita (null se terminato da un segnale) e i primi byte dell'uscita d'errore. */
  done: Promise<{ code: number | null; stderrHead: string }>;
}

/** Avvia il comando senza shell. Un errore d'avvio (comando inesistente) chiude `done` con codice null. */
export function startCommand(argv: readonly string[], env: NodeJS.ProcessEnv): RunningCommand {
  const [file, ...args] = argv;
  if (!file) throw new Error('Comando vuoto');
  const child: ChildProcessByStdio<Writable, Readable, Readable> = spawn(file, args, { shell: false, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let stderrHead = '';
  child.stderr.on('data', (chunk: Buffer) => {
    if (stderrHead.length < STDERR_KEEP_BYTES) stderrHead += chunk.toString('utf8').slice(0, STDERR_KEEP_BYTES - stderrHead.length);
  });
  // un ingresso chiuso dal figlio non deve far cadere il worker
  child.stdin.on('error', () => undefined);
  const done = new Promise<{ code: number | null; stderrHead: string }>((resolve) => {
    let settled = false;
    child.once('error', () => {
      if (!settled) {
        settled = true;
        resolve({ code: null, stderrHead });
      }
    });
    child.once('close', (code) => {
      if (!settled) {
        settled = true;
        resolve({ code, stderrHead });
      }
    });
  });
  return { stdout: child.stdout, stdin: child.stdin, done };
}

/** Argomenti di `pg_dump`: formato personalizzato, nessun proprietario né permesso, utente e database. */
export function pgDumpArgs(command: readonly string[], target: DatabaseTarget): string[] {
  return [...command, '--format=custom', '--no-owner', '--no-privileges', `--username=${target.user}`, `--dbname=${target.database}`];
}

/** Argomenti di `pg_restore`: la copia arriva dall'ingresso standard, nel database usa e getta indicato. */
export function pgRestoreArgs(command: readonly string[], target: DatabaseTarget, restoreDatabase: string): string[] {
  return [...command, '--no-owner', '--no-privileges', '--exit-on-error', `--username=${target.user}`, `--dbname=${restoreDatabase}`];
}
