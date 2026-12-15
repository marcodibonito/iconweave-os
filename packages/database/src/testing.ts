import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { migrationsFolder } from './migrations.js';

/** Cartella delle migrazioni SQL, fonte autorevole dello schema (definita in `migrations.ts`). */
export { migrationsFolder };

// Database usa e getta delle prove su PostgreSQL (puntata 90: prove più veloci).
//
// Le migrazioni si applicano UNA volta, su un database modello `iw_tpl_<16 hex>` il cui nome viene dall'impronta SHA-256
// dei file delle migrazioni (ogni `.sql` della cartella, nome e contenuto, più `meta/_journal.json`): cambia una
// migrazione ⇒ cambia il nome ⇒ nasce un modello nuovo. Ogni database delle prove ne è una copia
// (`create database … template …`), con le stesse righe del registro delle migrazioni, le stesse tabelle, funzioni e
// trigger di uno migrato da zero (provato in `test/modello-prove.db.test.ts`).
//
// Il modello vive sullo stesso server del database di amministrazione indicato, mai dentro un database esistente; non si
// tocca mai il database di sviluppo. Il modello è pronto solo quando è segnato `datistemplate`: il segno si mette dopo
// l'ultima migrazione, quindi un modello rimasto a metà (processo interrotto) non si copia mai e viene rifatto. La
// creazione avviene sotto un lock consultivo di sessione, così più processi di Vitest e più pacchetti in parallelo ne
// creano uno solo. Un modello vecchio resta sul server finché non lo toglie `pnpm db:test-cleanup`.

export interface TestDatabase {
  /** Indirizzo del database usa e getta, già migrato. */
  url: string;
  /** Elimina il database. Va chiamato alla fine delle prove. */
  drop: () => Promise<void>;
}

export interface CreateTestDatabaseOptions {
  /**
   * Nome del database (predefinito `iconweave_test_<12 hex>`). Solo lettere minuscole, cifre e trattini bassi: la prova
   * sotto carico passa `iw_load_<16 hex>`.
   */
  name?: string;
  /**
   * Applica tutte le migrazioni da zero sul database nuovo invece di copiarlo dal modello. Per chi prova proprio il
   * migratore o promette di non lasciare nulla sul server (prova sotto carico, prove con testi ostili).
   */
  fromScratch?: boolean;
}

/** Prefisso del database modello; il nome intero è `iw_tpl_<16 hex>` (`TEST_TEMPLATE_DATABASE_NAME_PATTERN` di core). */
export const TEST_TEMPLATE_PREFIX = 'iw_tpl_';

/** Impronta SHA-256 (esadecimale) dei file delle migrazioni: ogni `.sql` in ordine di nome, più il registro. */
export function migrationsFingerprint(folder: string = migrationsFolder): string {
  const hash = createHash('sha256');
  const files = readdirSync(folder)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const content = readFileSync(join(folder, file));
    // Nome e lunghezza prima del contenuto: due cartelle diverse non danno mai la stessa sequenza di byte.
    hash.update(`file:${file}:${content.length}\n`);
    hash.update(content);
  }
  const journal = readFileSync(join(folder, 'meta', '_journal.json'));
  hash.update(`journal:${journal.length}\n`);
  hash.update(journal);
  return hash.digest('hex');
}

/** Nome del database modello per una cartella di migrazioni. */
export function testTemplateName(folder: string = migrationsFolder): string {
  return `${TEST_TEMPLATE_PREFIX}${migrationsFingerprint(folder).slice(0, 16)}`;
}

const DEFAULT_ADMIN_URL = 'postgres://iconweave:iconweave@localhost:5432/iconweave';
const NAME_PATTERN = /^[a-z][a-z0-9_]{0,62}$/;
const TEMPLATE_PATTERN = /^iw_tpl_[0-9a-f]{16}$/;

/** Attesa massima per un modello che un altro processo sta creando, e per una copia bloccata da una connessione. */
const TEMPLATE_WAIT_MS = 180_000;
const COPY_ATTEMPTS = 40;

const urlFor = (adminUrl: string, name: string): string => {
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  return url.toString();
};

const sqlstateOf = (error: unknown): string | null => {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : null;
};

type TemplateState = 'missing' | 'ready' | 'building' | 'abandoned';

async function templateState(admin: postgres.Sql, name: string): Promise<TemplateState> {
  const [row] = await admin<{ ready: boolean; connections: number }[]>`
    select d.datistemplate as ready,
           (select count(*)::int from pg_stat_activity a where a.datid = d.oid and a.pid <> pg_backend_pid()) as connections
    from pg_database d where d.datname = ${name}`;
  if (!row) return 'missing';
  if (row.ready) return 'ready';
  // Senza il segno: se qualcuno è collegato lo sta ancora migrando; altrimenti è rimasto a metà.
  return row.connections > 0 ? 'building' : 'abandoned';
}

/** Applica le migrazioni al modello appena creato e lo segna come pronto (`is_template`, nessuna connessione nuova). */
async function buildTemplate(admin: postgres.Sql, adminUrl: string, name: string, folder: string): Promise<void> {
  await admin.unsafe(`create database ${name}`);
  const client = postgres(urlFor(adminUrl, name), { max: 1, onnotice: () => undefined });
  try {
    await migrate(drizzle(client), { migrationsFolder: folder });
  } catch (error) {
    await client.end();
    await admin.unsafe(`drop database if exists ${name} with (force)`).catch(() => undefined);
    throw error;
  }
  await client.end();
  // Il segno di «pronto», per ultimo. `allow_connections false`: nessuno si collega al modello per sbaglio, così le
  // copie non trovano mai connessioni aperte.
  await admin.unsafe(`alter database ${name} with is_template true allow_connections false`);
}

/** Promesse per processo: una sola verifica del modello per server e impronta. */
const ensured = new Map<string, Promise<string>>();

/**
 * Garantisce che sul server dell'indirizzo esista il modello pronto per la cartella di migrazioni e ne restituisce il
 * nome. Sicura con più processi in parallelo: lock consultivo di sessione sul database di amministrazione, ricontrollo
 * dentro il lock; se un altro processo lo sta creando da un altro database di amministrazione (lock diverso), si aspetta
 * il segno di pronto.
 */
export async function ensureTestTemplate(
  adminUrl: string,
  folder: string = migrationsFolder,
  options: {
    /** Riusa la verifica già fatta in questo processo (predefinito). Le prove della concorrenza la spengono. */
    reuse?: boolean;
  } = {},
): Promise<string> {
  const name = testTemplateName(folder);
  const reuse = options.reuse ?? true;
  const key = `${new URL(adminUrl).host}|${name}`;
  const known = reuse ? ensured.get(key) : undefined;
  if (known) return known;
  const promise = (async () => {
    const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
    try {
      if ((await templateState(admin, name)) === 'ready') return name;
      const deadline = Date.now() + TEMPLATE_WAIT_MS;
      const lockKey = `iconweave:test-template:${name}`;
      await admin`select pg_advisory_lock(hashtextextended(${lockKey}, 0))`;
      try {
        for (;;) {
          const state = await templateState(admin, name);
          if (state === 'ready') return name;
          if (state === 'abandoned') {
            await admin.unsafe(`drop database if exists ${name} with (force)`);
            continue;
          }
          if (state === 'missing') {
            try {
              await buildTemplate(admin, adminUrl, name, folder);
              return name;
            } catch (error) {
              // Creato nel frattempo da un processo con un altro lock: si aspetta il segno.
              if (sqlstateOf(error) !== '42P04') throw error;
            }
          }
          if (Date.now() > deadline) throw new Error(`Modello ${name} non pronto entro ${TEMPLATE_WAIT_MS / 1000} s`);
          await sleep(250);
        }
      } finally {
        await admin`select pg_advisory_unlock(hashtextextended(${lockKey}, 0))`.catch(() => undefined);
      }
    } finally {
      await admin.end();
    }
  })();
  if (!reuse) return promise;
  ensured.set(key, promise);
  // Un errore non resta in memoria: la chiamata dopo riprova.
  promise.catch(() => ensured.delete(key));
  return promise;
}

/** Copia il modello; se una connessione lo tiene occupato (SQLSTATE 55006) riprova dopo un attimo. */
async function copyTemplate(admin: postgres.Sql, name: string, template: string): Promise<void> {
  if (!TEMPLATE_PATTERN.test(template)) throw new Error('Nome del database modello non valido');
  for (let attempt = 1; ; attempt += 1) {
    try {
      await admin.unsafe(`create database ${name} template ${template}`);
      return;
    } catch (error) {
      if (sqlstateOf(error) !== '55006' || attempt >= COPY_ATTEMPTS) throw error;
      await sleep(Math.min(100 * attempt, 1000));
    }
  }
}

/**
 * Crea un database usa e getta con tutte le migrazioni applicate. Mai quello di sviluppo: il nome è casuale e il
 * database si elimina con `drop()`. Predefinito: copia del modello (`ensureTestTemplate`); con `fromScratch` applica
 * le migrazioni da zero, come prima della puntata 90.
 */
export async function createTestDatabase(
  adminUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? DEFAULT_ADMIN_URL,
  options: CreateTestDatabaseOptions = {},
): Promise<TestDatabase> {
  const name = options.name ?? `iconweave_test_${randomBytes(6).toString('hex')}`;
  if (!NAME_PATTERN.test(name)) throw new Error('Nome del database usa e getta non valido');
  if (TEMPLATE_PATTERN.test(name)) throw new Error('Il nome è riservato al database modello');
  const url = urlFor(adminUrl, name);

  if (!options.fromScratch) {
    const template = await ensureTestTemplate(adminUrl);
    const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
    try {
      await copyTemplate(admin, name, template);
    } catch (error) {
      await admin.end();
      throw error;
    }
    return {
      url,
      drop: async () => {
        await admin.unsafe(`drop database if exists ${name} with (force)`);
        await admin.end();
      },
    };
  }

  const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  try {
    await admin.unsafe(`create database ${name}`);
  } catch (error) {
    await admin.end();
    throw error;
  }
  const client = postgres(url, { max: 1, onnotice: () => undefined });
  try {
    await migrate(drizzle(client), { migrationsFolder });
  } catch (error) {
    // Migrazioni non applicate: il database appena creato non resta in giro.
    await client.end();
    await admin.unsafe(`drop database if exists ${name} with (force)`).catch(() => undefined);
    await admin.end();
    throw error;
  }
  await client.end();
  return {
    url,
    drop: async () => {
      await admin.unsafe(`drop database if exists ${name} with (force)`);
      await admin.end();
    },
  };
}
