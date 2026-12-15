import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrationWarning, pendingMigrations, readMigrationJournal } from '../src/migrations.js';
import { createTestDatabase, migrationsFolder, type TestDatabase } from '../src/testing.js';

// Controllo delle migrazioni all'avvio su PostgreSQL reale: il criterio deve dire esattamente ciò che il migratore di
// Drizzle applicherebbe. Database usa e getta: uno migrato del tutto, uno vuoto, uno con l'ultima migrazione in meno.

let testDb: TestDatabase;
const extra: string[] = [];

/** Database vuoto accanto a quello delle prove; si elimina in `afterAll`. */
async function emptyDatabase(): Promise<{ url: string; client: postgres.Sql }> {
  const name = `iconweave_test_mig${Date.now().toString(36)}${extra.length}`;
  const admin = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  try {
    await admin.unsafe(`create database ${name}`);
  } finally {
    await admin.end();
  }
  extra.push(name);
  const url = new URL(testDb.url);
  url.pathname = `/${name}`;
  return { url: url.toString(), client: postgres(url.toString(), { max: 1, onnotice: () => undefined }) };
}

beforeAll(async () => {
  // Migrato da zero, non copiato dal modello (puntata 90): qui si prova proprio ciò che il migratore lascia nel registro.
  testDb = await createTestDatabase(undefined, { fromScratch: true });
});

afterAll(async () => {
  const admin = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  try {
    for (const name of extra) await admin.unsafe(`drop database if exists ${name} with (force)`);
  } finally {
    await admin.end();
  }
  await testDb.drop();
});

describe('pendingMigrations su PostgreSQL reale', () => {
  it('database migrato del tutto: nessuna migrazione da applicare', async () => {
    const client = postgres(testDb.url, { max: 1, onnotice: () => undefined });
    try {
      const status = await pendingMigrations(drizzle(client));
      const journal = readMigrationJournal();
      expect(status.pending).toEqual([]);
      expect(status.tableMissing).toBe(false);
      expect(status.lastAppliedAt).toBe(journal.at(-1)?.when);
      expect(migrationWarning(status)).toBeNull();
    } finally {
      await client.end();
    }
  });

  it('database mai migrato: tabella assente, tutte da applicare, nessuna scrittura', async () => {
    const { client } = await emptyDatabase();
    try {
      const status = await pendingMigrations(drizzle(client));
      expect(status.tableMissing).toBe(true);
      expect(status.pending).toHaveLength(readMigrationJournal().length);
      // Il controllo non crea lo schema né la tabella del migratore.
      const [row] = await client`select to_regnamespace('drizzle') is null as missing`;
      expect(row?.missing).toBe(true);
    } finally {
      await client.end();
    }
  });

  it('ultima migrazione non applicata: una da applicare, col suo nome; poi db:migrate la applica e il controllo tace', async () => {
    const journal = readMigrationJournal();
    const last = journal.at(-1);
    expect(last).toBeDefined();
    // Cartella con tutte le migrazioni tranne l'ultima.
    const partial = await mkdtemp(join(tmpdir(), 'iconweave-migrazioni-'));
    try {
      await mkdir(join(partial, 'meta'));
      const original = JSON.parse(await readFile(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as {
        entries: Array<{ tag: string }>;
      };
      const earlier = original.entries.slice(0, -1);
      await writeFile(join(partial, 'meta', '_journal.json'), JSON.stringify({ ...original, entries: earlier }));
      for (const entry of earlier) await copyFile(join(migrationsFolder, `${entry.tag}.sql`), join(partial, `${entry.tag}.sql`));

      const { client } = await emptyDatabase();
      try {
        await migrate(drizzle(client), { migrationsFolder: partial });
        const before = await pendingMigrations(drizzle(client));
        expect(before.pending.map((entry) => entry.tag)).toEqual([last?.tag]);
        expect(migrationWarning(before)).toBe(
          `Database non aggiornato: 1 migrazione da applicare (ultima: ${last?.tag}). Esegui pnpm db:migrate e riavvia.`,
        );
        // Il controllo non ha applicato nulla: è ancora mancante.
        expect((await pendingMigrations(drizzle(client))).pending).toHaveLength(1);

        await migrate(drizzle(client), { migrationsFolder });
        const after = await pendingMigrations(drizzle(client));
        expect(after.pending).toEqual([]);
        expect(migrationWarning(after)).toBeNull();
      } finally {
        await client.end();
      }
    } finally {
      await rm(partial, { recursive: true, force: true });
    }
  });
});
