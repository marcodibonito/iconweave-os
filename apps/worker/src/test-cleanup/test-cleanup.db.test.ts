import { randomBytes } from 'node:crypto';
import { createDatabase, openTestDatabaseServer, sql, type TestDatabaseServer } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runTestCleanup } from './run.js';

// Pulizia dei database di prova su PostgreSQL reale (puntata 77). La prova crea da sé i database che usa, con nomi
// candidati e uno non candidato, e alla fine cancella i suoi. Il comando vede il server vero, ma l'elenco passato al
// flusso è ristretto ai nomi di questa prova: i database rimasti da altre prove (o in uso da quelle che girano insieme)
// non si toccano mai. La conferma è una risposta finta, mai un terminale vero.

const serviceUrl = (() => {
  const url = new URL(process.env.TEST_DATABASE_URL ?? 'postgres://iconweave:iconweave@localhost:5432/postgres');
  url.pathname = '/postgres';
  url.search = '';
  return url.toString();
})();
const urlOf = (name: string) => {
  const url = new URL(serviceUrl);
  url.pathname = `/${name}`;
  return url.toString();
};

const admin = createDatabase(serviceUrl, { max: 1 });
const created = new Set<string>();
const hex = (bytes: number) => randomBytes(bytes).toString('hex');

async function createEmpty(name: string): Promise<string> {
  await admin.db.execute(sql`create database ${sql.identifier(name)}`);
  created.add(name);
  return name;
}

async function exists(name: string): Promise<boolean> {
  const rows = await admin.db.execute<{ found: number }>(sql`select 1 as found from pg_database where datname = ${name}`);
  return rows.length > 0;
}

/** Il server vero, con l'elenco ristretto ai database di questa prova. */
function scoped(names: readonly string[]): (url: string) => TestDatabaseServer {
  return (url) => {
    const server = openTestDatabaseServer(url);
    return {
      list: async () => {
        const listing = await server.list();
        return { ...listing, databases: listing.databases.filter((info) => names.includes(info.name)) };
      },
      drop: (name) => server.drop(name),
      close: () => server.close(),
    };
  };
}

const lines: string[] = [];
const base = (names: readonly string[], answer: string, args: string[] = []) => {
  lines.length = 0;
  const asked: string[] = [];
  return {
    asked,
    input: {
      rawUrl: serviceUrl,
      args,
      interactive: true,
      ask: async (prompt: string) => {
        asked.push(prompt);
        return answer;
      },
      print: (line: string) => lines.push(line),
      open: scoped(names),
    },
  };
};

beforeAll(async () => {
  await admin.db.execute(sql`select 1`);
});

afterAll(async () => {
  for (const name of created) {
    if (name.startsWith('iw_tpl_')) {
      await admin.db.execute(sql`alter database ${sql.identifier(name)} with is_template false`).catch(() => undefined);
    }
    await admin.db.execute(sql`drop database if exists ${sql.identifier(name)} with (force)`).catch(() => undefined);
  }
  await admin.close();
});

describe('pnpm db:test-cleanup su PostgreSQL reale', () => {
  it('cancella i candidati dopo «sì» e dice quanto ha liberato', async () => {
    const names = [await createEmpty(`iconweave_test_${hex(6)}`), await createEmpty(`iw_tmp_${hex(8)}`)];
    const { input, asked } = base(names, 'sì');
    const result = await runTestCleanup(input);
    expect(result.outcome).toBe('DROPPED');
    expect(result.exitCode).toBe(0);
    expect(asked).toHaveLength(1);
    expect(result.databases.map((info) => info.name).sort()).toEqual([...names].sort());
    for (const info of result.databases) {
      expect(info.connections).toBe(0);
      expect(info.sizeBytes).toBeGreaterThan(0);
    }
    expect(result.results.every((item) => item.outcome.status === 'dropped')).toBe(true);
    for (const name of names) expect(await exists(name)).toBe(false);
    expect(lines.join('\n')).toContain('Cancellati: 2 di 2');
    expect(lines.join('\n')).not.toContain('iconweave:iconweave@');
  });

  it('elenca e cancella anche un modello delle prove (iw_tpl_…), togliendo prima il segno di modello', async () => {
    // Un modello finto con un nome proprio: mai quello vero, che le prove in corso stanno copiando.
    const name = await createEmpty(`iw_tpl_${hex(8)}`);
    await admin.db.execute(sql`alter database ${sql.identifier(name)} with is_template true allow_connections false`);
    const { input } = base([name], 'sì');
    const result = await runTestCleanup(input);
    expect(result.outcome).toBe('DROPPED');
    expect(result.databases.map((info) => [info.name, info.kind])).toEqual([[name, 'test_template']]);
    expect(lines.join('\n')).toContain('modello delle prove su PostgreSQL');
    expect(result.results.map((item) => item.outcome.status)).toEqual(['dropped']);
    expect(await exists(name)).toBe(false);
  });

  it('con un\'altra risposta non cancella nulla', async () => {
    const name = await createEmpty(`iw_load_${hex(8)}`);
    for (const answer of ['no', 's', 'si cancella', '', 'yes']) {
      const { input } = base([name], answer);
      const result = await runTestCleanup(input);
      expect(result.outcome).toBe('CANCELLED');
      expect(result.results).toEqual([]);
      expect(await exists(name)).toBe(true);
    }
  });

  it('salta un database con una connessione aperta e lo dice; esce con 1', async () => {
    const busy = await createEmpty(`iw_restore_${hex(8)}`);
    const free = await createEmpty(`iconweave_test_${hex(6)}`);
    const holder = createDatabase(urlOf(busy), { max: 1 });
    try {
      await holder.db.execute(sql`select 1`);
      const { input } = base([busy, free], 'sì');
      const result = await runTestCleanup(input);
      expect(result.outcome).toBe('PARTIAL');
      expect(result.exitCode).toBe(1);
      expect(result.databases.find((info) => info.name === busy)?.connections).toBe(1);
      expect(result.results.map((item) => item.name)).toEqual([free]);
      expect(await exists(busy)).toBe(true);
      expect(await exists(free)).toBe(false);
      expect(lines.join('\n')).toMatch(new RegExp(`${busy} .*in uso, saltato`));
      expect(lines.join('\n')).toContain('Restano sul server: 1');

      // Una connessione arrivata dopo l'elenco: `drop database` senza `force` non passa, il database resta.
      const server = openTestDatabaseServer(serviceUrl);
      try {
        expect(await server.drop(busy)).toEqual({ status: 'in_use', connections: 1 });
      } finally {
        await server.close();
      }
      expect(await exists(busy)).toBe(true);
    } finally {
      await holder.close();
    }
  });

  it('un nome non candidato non compare mai e non si cancella mai', async () => {
    const keep = await createEmpty(`iw_keep_${hex(8)}`);
    const server = openTestDatabaseServer(serviceUrl);
    try {
      const listing = await server.list();
      expect(listing.connectedDatabase).toBe('postgres');
      expect(listing.databases.map((info) => info.name)).not.toContain(keep);
      expect(listing.databases.map((info) => info.name)).not.toContain('iconweave');
      expect(listing.databases.map((info) => info.name)).not.toContain('postgres');
      expect(await server.drop(keep)).toEqual({ status: 'refused' });
      expect(await server.drop('iconweave')).toEqual({ status: 'refused' });
      expect(await server.drop('postgres')).toEqual({ status: 'refused' });
    } finally {
      await server.close();
    }
    expect(await exists(keep)).toBe(true);
    // La prova pulisce da sé il suo database non candidato.
    await admin.db.execute(sql`drop database ${sql.identifier(keep)}`);
    created.delete(keep);
    expect(await exists(keep)).toBe(false);
  });

  it('--elenca stampa e non cancella, anche senza terminale; senza terminale la cancellazione esce con 1', async () => {
    const name = await createEmpty(`iconweave_test_${hex(6)}`);
    const listed = base([name], 'sì', ['--elenca']);
    const result = await runTestCleanup({ ...listed.input, interactive: false });
    expect(result.outcome).toBe('LISTED');
    expect(result.exitCode).toBe(0);
    expect(listed.asked).toEqual([]);
    expect(result.databases.map((info) => info.name)).toEqual([name]);
    expect(lines.join('\n')).toContain(name);
    expect(await exists(name)).toBe(true);

    const refused = base([name], 'sì');
    const denied = await runTestCleanup({ ...refused.input, interactive: false });
    expect(denied.outcome).toBe('NOT_INTERACTIVE');
    expect(denied.exitCode).toBe(1);
    expect(refused.asked).toEqual([]);
    expect(await exists(name)).toBe(true);
  });
});
