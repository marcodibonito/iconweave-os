import { randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TEST_TEMPLATE_DATABASE_NAME_PATTERN, testDatabaseKind } from '@iconweave/core';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestDatabase, ensureTestTemplate, migrationsFingerprint, testTemplateName, type TestDatabase } from '../src/testing.js';

// Database modello delle prove (puntata 90), su PostgreSQL reale. Il modello delle migrazioni vere si usa com'è (lo
// condividono tutte le prove); quelli di questa prova nascono da cartelle di migrazioni finte con un contenuto casuale,
// così hanno un nome proprio e si cancellano alla fine.

const adminUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://iconweave:iconweave@localhost:5432/iconweave';
const urlOf = (name: string) => {
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  return url.toString();
};

const folders: string[] = [];
const templates = new Set<string>();
const copies = new Set<string>();
const testDbs: TestDatabase[] = [];

/** Cartella di migrazioni finte nel formato di drizzle-kit: una tabella con una riga, e un commento casuale. */
function fakeMigrations(tag = randomBytes(4).toString('hex')): string {
  const dir = mkdtempSync(join(tmpdir(), 'iconweave-modello-'));
  folders.push(dir);
  mkdirSync(join(dir, 'meta'));
  writeFileSync(join(dir, '0000_prova.sql'), `-- ${tag}\ncreate table prova_modello (id int primary key);\n--> statement-breakpoint\ninsert into prova_modello values (1);\n`);
  writeJournal(dir, [{ tag: '0000_prova', when: 1_700_000_000_000 }]);
  return dir;
}

function writeJournal(dir: string, entries: Array<{ tag: string; when: number }>) {
  const journal = {
    version: '7',
    dialect: 'postgresql',
    entries: entries.map((entry, idx) => ({ idx, version: '7', when: entry.when, tag: entry.tag, breakpoints: true })),
  };
  writeFileSync(join(dir, 'meta', '_journal.json'), JSON.stringify(journal, null, 2));
}

async function withAdmin<T>(run: (admin: postgres.Sql) => Promise<T>): Promise<T> {
  const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  try {
    return await run(admin);
  } finally {
    await admin.end();
  }
}

async function withDatabase<T>(name: string, run: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(urlOf(name), { max: 1, onnotice: () => undefined });
  try {
    return await run(sql);
  } finally {
    await sql.end();
  }
}

const databasesNamed = (admin: postgres.Sql, name: string) =>
  admin<{ datname: string; datistemplate: boolean; datallowconn: boolean }[]>`
    select datname, datistemplate, datallowconn from pg_database where datname = ${name}`;

afterAll(async () => {
  for (const db of testDbs) await db.drop().catch(() => undefined);
  await withAdmin(async (admin) => {
    for (const name of copies) await admin.unsafe(`drop database if exists ${name} with (force)`).catch(() => undefined);
    for (const name of templates) {
      await admin.unsafe(`alter database ${name} with is_template false`).catch(() => undefined);
      await admin.unsafe(`drop database if exists ${name} with (force)`).catch(() => undefined);
    }
  });
  for (const dir of folders) rmSync(dir, { recursive: true, force: true });
});

describe('impronta delle migrazioni e nome del modello', () => {
  it('stessi file ⇒ stessa impronta; cambia un .sql, il registro o si aggiunge un file ⇒ nome nuovo', () => {
    const dir = fakeMigrations('fisso');
    const first = testTemplateName(dir);
    expect(first).toMatch(TEST_TEMPLATE_DATABASE_NAME_PATTERN);
    expect(testDatabaseKind(first)).toBe('test_template');
    expect(migrationsFingerprint(dir)).toMatch(/^[0-9a-f]{64}$/);
    expect(testTemplateName(dir)).toBe(first);
    // Una seconda cartella con gli stessi byte dà lo stesso nome: conta il contenuto, non il percorso.
    expect(testTemplateName(fakeMigrations('fisso'))).toBe(first);

    writeFileSync(join(dir, '0000_prova.sql'), '-- fisso\ncreate table prova_modello (id bigint primary key);\n');
    const changedSql = testTemplateName(dir);
    expect(changedSql).not.toBe(first);

    writeJournal(dir, [{ tag: '0000_prova', when: 1_700_000_000_001 }]);
    const changedJournal = testTemplateName(dir);
    expect(changedJournal).not.toBe(changedSql);

    writeFileSync(join(dir, '0001_altra.sql'), 'select 1;\n');
    expect(testTemplateName(dir)).not.toBe(changedJournal);

    // Le fotografie di drizzle-kit non contano: non si applicano.
    const before = testTemplateName(dir);
    writeFileSync(join(dir, 'meta', '0000_snapshot.json'), '{}');
    expect(testTemplateName(dir)).toBe(before);
  });

  it('le migrazioni vere danno un nome ammesso dalla pulizia', () => {
    const name = testTemplateName();
    expect(name).toMatch(TEST_TEMPLATE_DATABASE_NAME_PATTERN);
    expect(testDatabaseKind(name)).toBe('test_template');
  });
});

describe('creazione del modello su PostgreSQL reale', () => {
  it('due creazioni in corsa (connessioni distinte, senza memoria condivisa) producono un solo modello pronto', async () => {
    const dir = fakeMigrations();
    const name = testTemplateName(dir);
    templates.add(name);
    const results = await Promise.all([
      ensureTestTemplate(adminUrl, dir, { reuse: false }),
      ensureTestTemplate(adminUrl, dir, { reuse: false }),
      ensureTestTemplate(adminUrl, dir, { reuse: false }),
    ]);
    expect(results).toEqual([name, name, name]);
    await withAdmin(async (admin) => {
      expect(await databasesNamed(admin, name)).toEqual([{ datname: name, datistemplate: true, datallowconn: false }]);
      // Due copie insieme dallo stesso modello: entrambe valide, con la riga della migrazione.
      const a = `iconweave_test_${randomBytes(6).toString('hex')}`;
      const b = `iconweave_test_${randomBytes(6).toString('hex')}`;
      copies.add(a);
      copies.add(b);
      await Promise.all([
        withAdmin((one) => one.unsafe(`create database ${a} template ${name}`)),
        withAdmin((two) => two.unsafe(`create database ${b} template ${name}`)),
      ]);
      for (const copy of [a, b]) {
        await withDatabase(copy, async (sql) => {
          expect(await sql`select id from prova_modello`).toEqual([{ id: 1 }]);
          const [row] = await sql<{ n: number }[]>`select count(*)::int as n from drizzle.__drizzle_migrations`;
          expect(row?.n).toBe(1);
        });
      }
    });
  });

  it('un modello rimasto a metà (senza il segno di pronto) non si usa: si rifà', async () => {
    const dir = fakeMigrations();
    const name = testTemplateName(dir);
    templates.add(name);
    // Come un processo interrotto dopo la creazione: database vuoto, non segnato come modello, nessuna connessione.
    await withAdmin((admin) => admin.unsafe(`create database ${name}`));
    expect(await ensureTestTemplate(adminUrl, dir, { reuse: false })).toBe(name);
    await withAdmin(async (admin) => {
      expect(await databasesNamed(admin, name)).toEqual([{ datname: name, datistemplate: true, datallowconn: false }]);
      const copy = `iconweave_test_${randomBytes(6).toString('hex')}`;
      copies.add(copy);
      await admin.unsafe(`create database ${copy} template ${name}`);
    });
    const [copy] = [...copies].slice(-1);
    await withDatabase(copy as string, async (sql) => {
      expect(await sql`select id from prova_modello`).toEqual([{ id: 1 }]);
    });
  });

  it('una migrazione che fallisce non lascia un modello sul server', async () => {
    const dir = fakeMigrations();
    writeFileSync(join(dir, '0000_prova.sql'), `-- ${randomBytes(4).toString('hex')}\nselect * from tabella_che_non_esiste;\n`);
    const name = testTemplateName(dir);
    templates.add(name);
    await expect(ensureTestTemplate(adminUrl, dir, { reuse: false })).rejects.toThrow();
    await withAdmin(async (admin) => expect(await databasesNamed(admin, name)).toEqual([]));
  });

  it('il nome del modello non si può usare per un database delle prove', async () => {
    await expect(createTestDatabase(adminUrl, { name: testTemplateName() })).rejects.toThrow('riservato');
  });
});

describe('copia del modello e migrazione da zero', () => {
  /** Fotografia dello schema: registro delle migrazioni, oggetti, righe per tabella. */
  async function snapshot(url: string) {
    const sql = postgres(url, { max: 1, onnotice: () => undefined });
    try {
      const migrations = await sql`select hash, created_at::text as created_at from drizzle.__drizzle_migrations order by id`;
      const relations = await sql`
        select n.nspname as schema, c.relname as name, c.relkind as kind
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('public', 'drizzle') and c.relkind in ('r', 'v', 'm', 'p', 'S', 'i')
        order by n.nspname, c.relname collate "C", c.relkind`;
      const functions = await sql`
        select n.nspname as schema, p.proname as name, pg_get_function_identity_arguments(p.oid) as args, md5(p.prosrc) as body
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('public', 'drizzle')
          and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
        order by n.nspname, p.proname collate "C", pg_get_function_identity_arguments(p.oid) collate "C"`;
      const triggers = await sql`
        select c.relname as relation, t.tgname as name, pg_get_triggerdef(t.oid) as definition
        from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
        where not t.tgisinternal and n.nspname = 'public'
        order by c.relname collate "C", t.tgname collate "C"`;
      const constraints = await sql`
        select conrelid::regclass::text as relation, conname as name, pg_get_constraintdef(oid) as definition
        from pg_constraint where connamespace = 'public'::regnamespace
        order by conrelid::regclass::text collate "C", conname collate "C"`;
      const extensions = await sql`select extname from pg_extension order by 1`;
      const tables = relations.filter((row) => row.schema === 'public' && row.kind === 'r').map((row) => row.name as string);
      const counts: Record<string, number> = {};
      for (const table of tables) {
        const [row] = await sql<{ n: number }[]>`select count(*)::int as n from ${sql(table)}`;
        counts[table] = row?.n ?? -1;
      }
      return { migrations, relations, functions, triggers, constraints, extensions, counts };
    } finally {
      await sql.end();
    }
  }

  it('un database copiato ha le stesse migrazioni, tabelle, viste, funzioni, trigger e righe di uno migrato da zero', async () => {
    const copied = await createTestDatabase(adminUrl);
    testDbs.push(copied);
    const scratch = await createTestDatabase(adminUrl, { fromScratch: true });
    testDbs.push(scratch);
    const [a, b] = await Promise.all([snapshot(copied.url), snapshot(scratch.url)]);
    expect(a.migrations.length).toBeGreaterThan(70);
    expect(a.relations.some((row) => row.kind === 'v')).toBe(true);
    expect(a.triggers.length).toBeGreaterThan(50);
    expect(a.migrations).toEqual(b.migrations);
    expect(a.relations).toEqual(b.relations);
    expect(a.functions).toEqual(b.functions);
    expect(a.triggers).toEqual(b.triggers);
    expect(a.constraints).toEqual(b.constraints);
    expect(a.extensions).toEqual(b.extensions);
    expect(a.counts).toEqual(b.counts);
  });

  it('il database copiato è indipendente: ciò che scrive una prova non arriva al modello né alle altre copie', async () => {
    const one = await createTestDatabase(adminUrl);
    testDbs.push(one);
    await withDatabase(new URL(one.url).pathname.slice(1), (sql) => sql`insert into organizations (name) values ('Solo qui')`);
    const two = await createTestDatabase(adminUrl);
    testDbs.push(two);
    await withDatabase(new URL(two.url).pathname.slice(1), async (sql) => {
      const [row] = await sql<{ n: number }[]>`select count(*)::int as n from organizations where name = 'Solo qui'`;
      expect(row?.n).toBe(0);
    });
    await withAdmin(async (admin) => {
      expect(await databasesNamed(admin, testTemplateName())).toEqual([
        { datname: testTemplateName(), datistemplate: true, datallowconn: false },
      ]);
    });
  });
});
