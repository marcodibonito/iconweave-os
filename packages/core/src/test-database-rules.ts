import { RESTORE_DATABASE_PATTERN } from './backup-rules.js';
import { LOAD_TEST_DATABASE_NAME_PATTERN } from './load-test-rules.js';
import { SECURITY_TEST_DATABASE_NAME_PATTERN } from './security-test-rules.js';

// Regole pure della pulizia dei database usa e getta rimasti sul server dopo prove interrotte (puntata 77,
// `pnpm db:test-cleanup`). Nessun framework, database né rete.
//
// - Riconoscimento stretto: solo le forme esatte, ancorate e tutte minuscole che il codice crea. Ogni altro nome, il
//   database vero `iconweave` compreso, non è mai candidato; nemmeno il database dell'indirizzo usato.
// - Indirizzo: solo `TEST_DATABASE_URL` verso il database di servizio `postgres` di un server locale. La password non
//   compare mai nei messaggi.

/**
 * Database modello delle prove su PostgreSQL (puntata 90): `iw_tpl_` più i primi 16 caratteri esadecimali dell'impronta
 * SHA-256 delle migrazioni. Lo crea `createTestDatabase` una volta per impronta; i database delle prove ne sono copie.
 */
export const TEST_TEMPLATE_DATABASE_NAME_PATTERN = /^iw_tpl_[0-9a-f]{16}$/;

/** Origine di un database usa e getta, dal suo nome. */
export const TEST_DATABASE_KINDS = ['tests', 'test_template', 'load_test', 'security_test', 'restore_test', 'schema_pull'] as const;
export type TestDatabaseKind = (typeof TEST_DATABASE_KINDS)[number];

/**
 * Le sole forme ammesse. `iconweave_test_<12 hex>` delle prove su PostgreSQL (`createTestDatabase`), `iw_tpl_<16 hex>` del
 * database modello da cui quelle nascono (puntata 90, nome dall'impronta delle migrazioni), `iw_load_<16 hex>`
 * della prova sotto carico, `iw_sec_<16 hex>` delle prove con testi ostili (puntata 81), `iw_restore_<16 hex>` della prova di ripristino, `iw_tmp_<8–32 hex>` per rigenerare lo
 * schema. Esadecimali sempre minuscoli; le espressioni sono ancorate e senza flag (`$` non ammette un a capo finale).
 */
export const TEST_DATABASE_NAME_PATTERNS: Readonly<Record<TestDatabaseKind, RegExp>> = Object.freeze({
  tests: /^iconweave_test_[0-9a-f]{12}$/,
  test_template: TEST_TEMPLATE_DATABASE_NAME_PATTERN,
  load_test: LOAD_TEST_DATABASE_NAME_PATTERN,
  security_test: SECURITY_TEST_DATABASE_NAME_PATTERN,
  restore_test: RESTORE_DATABASE_PATTERN,
  schema_pull: /^iw_tmp_[0-9a-f]{8,32}$/,
});

/** Descrizione in parole dell'origine, per l'elenco del comando. */
export const TEST_DATABASE_KIND_TEXT: Readonly<Record<TestDatabaseKind, string>> = Object.freeze({
  tests: 'prove su PostgreSQL',
  test_template: 'modello delle prove su PostgreSQL',
  load_test: 'prova sotto carico',
  security_test: 'prove con testi ostili',
  restore_test: 'prova di ripristino',
  schema_pull: 'schema rigenerato',
});

/** Origine del database dal nome, oppure null se il nome non è uno dei nostri. */
export function testDatabaseKind(name: string): TestDatabaseKind | null {
  for (const kind of TEST_DATABASE_KINDS) {
    if (TEST_DATABASE_NAME_PATTERNS[kind].test(name)) return kind;
  }
  return null;
}

/**
 * Il database `name` si può proporre per la cancellazione? Solo un nome usa e getta e mai il database a cui il comando
 * è collegato (`connectedDatabase`), nemmeno con maiuscole diverse.
 */
export function isTestCleanupCandidate(name: string, connectedDatabase: string): boolean {
  return testDatabaseKind(name) !== null && name.toLowerCase() !== connectedDatabase.toLowerCase();
}

/** Variabile d'ambiente letta dal comando: l'unica. */
export const TEST_CLEANUP_DATABASE_ENV = 'TEST_DATABASE_URL';
/** L'unico database a cui l'indirizzo può puntare: quello di servizio, come per `pnpm test:db`. */
export const TEST_CLEANUP_SERVICE_DATABASE = 'postgres';
/** Server ammessi: solo locali. */
export const LOCAL_DATABASE_HOSTS = ['localhost', '127.0.0.1', '::1'] as const;

/** L'host è locale? `localhost`, `127.0.0.1` o `::1` (anche tra parentesi quadre, come lo dà `URL`). */
export function isLocalDatabaseHost(hostname: string): boolean {
  const bare = hostname.toLowerCase().replace(/^\[(.*)\]$/, '$1');
  return (LOCAL_DATABASE_HOSTS as readonly string[]).includes(bare);
}

/** Indirizzo con la password sostituita da `***`, senza parametri né frammento. Mai l'originale nei messaggi. */
export function maskDatabaseUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.password !== '') url.password = '***';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return 'indirizzo non leggibile';
  }
}

export type TestCleanupUrlCheck =
  | { ok: true; url: string; masked: string; database: string }
  | { ok: false; message: string };

/**
 * Controlla l'indirizzo del comando: `postgres:` o `postgresql:`, host locale, database di servizio `postgres`, nessun
 * parametro `host` (che porterebbe la connessione altrove). Altrimenti il comando si rifiuta.
 */
export function checkTestCleanupUrl(raw: string | undefined): TestCleanupUrlCheck {
  const env = TEST_CLEANUP_DATABASE_ENV;
  if (raw === undefined || raw.trim() === '') {
    return {
      ok: false,
      message: `Manca ${env}: indica il server PostgreSQL locale con il database di servizio «${TEST_CLEANUP_SERVICE_DATABASE}» nell'indirizzo (come per pnpm test:db). Il .env non si legge.`,
    };
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, message: `${env} non è un indirizzo leggibile.` };
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    return { ok: false, message: `${env} deve iniziare con postgres:// o postgresql://.` };
  }
  const masked = maskDatabaseUrl(url.toString());
  if (url.hostname === '' || !isLocalDatabaseHost(url.hostname)) {
    return {
      ok: false,
      message: `Rifiutato: ${masked} non è un server locale (ammessi ${LOCAL_DATABASE_HOSTS.join(', ')}). La pulizia si fa solo sul server di sviluppo.`,
    };
  }
  for (const key of url.searchParams.keys()) {
    if (key.toLowerCase() === 'host' || key.toLowerCase() === 'hostaddr') {
      return { ok: false, message: `Rifiutato: ${env} contiene il parametro «${key}», che porterebbe la connessione su un altro server.` };
    }
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (database !== TEST_CLEANUP_SERVICE_DATABASE) {
    return {
      ok: false,
      message: `Rifiutato: ${masked} punta al database «${database || '(nessuno)'}», non a quello di servizio «${TEST_CLEANUP_SERVICE_DATABASE}».`,
    };
  }
  return { ok: true, url: url.toString(), masked, database };
}

/** Dimensione in parole (unità di 1024 byte, una cifra decimale, formato italiano); null ⇒ «dimensione non nota». */
export function formatDatabaseSize(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return 'dimensione non nota';
  const units = ['byte', 'kB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 ? 0 : 1;
  return `${new Intl.NumberFormat('it-IT', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value)} ${units[unit]}`;
}
