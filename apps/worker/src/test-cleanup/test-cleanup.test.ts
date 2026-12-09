import type { TestDatabaseDropOutcome, TestDatabaseInfo, TestDatabaseServer } from '@iconweave/database';
import { describe, expect, it } from 'vitest';
import { parseTestCleanupArgs, runTestCleanup } from './run.js';

// Flusso di `pnpm db:test-cleanup` senza database (puntata 77): argomenti, indirizzo, terminale, conferma, esiti.

const URL_OK = 'postgres://utente:segreto@localhost:5432/postgres';

function fakeServer(databases: TestDatabaseInfo[], outcomes: Record<string, TestDatabaseDropOutcome> = {}) {
  const dropped: string[] = [];
  let opened = 0;
  let closed = 0;
  const open = (): TestDatabaseServer => {
    opened += 1;
    return {
      list: async () => ({ connectedDatabase: 'postgres', databases }),
      drop: async (name) => {
        dropped.push(name);
        return outcomes[name] ?? { status: 'dropped' };
      },
      close: async () => {
        closed += 1;
      },
    };
  };
  return { open, dropped, counts: () => ({ opened, closed }) };
}

const run = (overrides: Partial<Parameters<typeof runTestCleanup>[0]> & { open: (url: string) => TestDatabaseServer }) => {
  const lines: string[] = [];
  const asked: string[] = [];
  const promise = runTestCleanup({
    rawUrl: URL_OK,
    args: [],
    interactive: true,
    ask: async (prompt) => {
      asked.push(prompt);
      return 'sì';
    },
    print: (line) => lines.push(line),
    ...overrides,
  });
  return { promise, lines, asked };
};

const info = (name: string, connections = 0, sizeBytes: number | null = 8 * 1024 * 1024): TestDatabaseInfo => ({
  name,
  kind: 'tests',
  sizeBytes,
  connections,
});

describe('argomenti', () => {
  it('ammette solo --elenca', () => {
    expect(parseTestCleanupArgs([])).toEqual({ ok: true, listOnly: false });
    expect(parseTestCleanupArgs(['--elenca'])).toEqual({ ok: true, listOnly: true });
    expect(parseTestCleanupArgs(['--', '--elenca'])).toEqual({ ok: true, listOnly: true });
    expect(parseTestCleanupArgs(['--force']).ok).toBe(false);
    expect(parseTestCleanupArgs(['iconweave']).ok).toBe(false);
  });
});

describe('runTestCleanup', () => {
  it('rifiuta argomenti e indirizzi non ammessi senza collegarsi, senza mostrare la password', async () => {
    for (const overrides of [
      { args: ['--tutti'] },
      { rawUrl: undefined },
      { rawUrl: 'postgres://utente:segreto@db.example.com/postgres' },
      { rawUrl: 'postgres://utente:segreto@localhost/iconweave' },
    ]) {
      const fake = fakeServer([info('iconweave_test_0123456789ab')]);
      const { promise, lines } = run({ ...overrides, open: fake.open });
      const result = await promise;
      expect(result.exitCode).toBe(1);
      expect(fake.counts().opened).toBe(0);
      expect(lines.join('\n')).not.toContain('segreto');
    }
  });

  it('senza terminale interattivo la cancellazione esce con 1 senza chiedere né collegarsi', async () => {
    const fake = fakeServer([info('iconweave_test_0123456789ab')]);
    const { promise, asked } = run({ interactive: false, open: fake.open });
    const result = await promise;
    expect(result).toMatchObject({ outcome: 'NOT_INTERACTIVE', exitCode: 1 });
    expect(asked).toEqual([]);
    expect(fake.counts().opened).toBe(0);
    expect(fake.dropped).toEqual([]);
  });

  it('--elenca stampa nome, origine, dimensione e connessioni, maschera la password e non cancella', async () => {
    const fake = fakeServer([info('iconweave_test_0123456789ab'), info('iw_load_0123456789abcdef', 2, null)]);
    const { promise, lines, asked } = run({ args: ['--elenca'], interactive: false, open: fake.open });
    const result = await promise;
    expect(result).toMatchObject({ outcome: 'LISTED', exitCode: 0 });
    expect(asked).toEqual([]);
    expect(fake.dropped).toEqual([]);
    const text = lines.join('\n');
    expect(text).toContain('postgres://utente:***@localhost:5432/postgres');
    expect(text).not.toContain('segreto');
    expect(text).toContain('iconweave_test_0123456789ab — prove su PostgreSQL, 8,0 MB, 0 connessioni aperte');
    expect(text).toContain('iw_load_0123456789abcdef — prove su PostgreSQL, dimensione non nota, 2 connessioni aperte: in uso, saltato');
    expect(fake.counts().closed).toBe(1);
  });

  it('nessun candidato: esce con 0 senza chiedere', async () => {
    const fake = fakeServer([]);
    const { promise, asked } = run({ open: fake.open });
    expect(await promise).toMatchObject({ outcome: 'NOTHING_TO_DO', exitCode: 0 });
    expect(asked).toEqual([]);
  });

  it('tutti in uso: non chiede, non cancella ed esce con 1', async () => {
    const fake = fakeServer([info('iconweave_test_0123456789ab', 1)]);
    const { promise, asked } = run({ open: fake.open });
    expect(await promise).toMatchObject({ outcome: 'ALL_IN_USE', exitCode: 1 });
    expect(asked).toEqual([]);
    expect(fake.dropped).toEqual([]);
  });

  it('senza «sì» non cancella nulla', async () => {
    const fake = fakeServer([info('iconweave_test_0123456789ab')]);
    const { promise } = run({ open: fake.open, ask: async () => 'no' });
    expect(await promise).toMatchObject({ outcome: 'CANCELLED', exitCode: 0 });
    expect(fake.dropped).toEqual([]);
  });

  it('cancella solo i database liberi, uno per uno, e dice gli esiti; qualcosa rimasto ⇒ 1', async () => {
    const fake = fakeServer(
      [info('iconweave_test_000000000001'), info('iconweave_test_000000000002'), info('iconweave_test_000000000003', 1), info('iconweave_test_000000000004')],
      {
        iconweave_test_000000000002: { status: 'in_use', connections: null },
        iconweave_test_000000000004: { status: 'failed', code: '42501' },
      },
    );
    const { promise, lines } = run({ open: fake.open });
    const result = await promise;
    expect(result).toMatchObject({ outcome: 'PARTIAL', exitCode: 1 });
    expect(fake.dropped).toEqual(['iconweave_test_000000000001', 'iconweave_test_000000000002', 'iconweave_test_000000000004']);
    const text = lines.join('\n');
    expect(text).toContain('iconweave_test_000000000001: cancellato (8,0 MB liberati)');
    expect(text).toContain('iconweave_test_000000000002: NON cancellato, in uso');
    expect(text).toContain('iconweave_test_000000000004: NON cancellato (codice 42501)');
    expect(text).toContain('Cancellati: 1 di 4; spazio liberato: 8,0 MB.');
    expect(text).toContain('Restano sul server: 3 database di prova.');
  });

  it('tutto cancellato (o già sparito): esce con 0', async () => {
    const fake = fakeServer([info('iconweave_test_000000000001'), info('iconweave_test_000000000002')], {
      iconweave_test_000000000002: { status: 'missing' },
    });
    const { promise } = run({ open: fake.open });
    expect(await promise).toMatchObject({ outcome: 'DROPPED', exitCode: 0 });
  });
});
