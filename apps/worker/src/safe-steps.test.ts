import { describe, expect, it } from 'vitest';
import { guardedHandler, runStartupStep, WorkerStepError } from './safe-steps.js';

// Difetto del 18/11/2026: un passo di pulizia dell'avvio su una tabella mancante faceva terminare il worker e scriveva
// nel registro query e parametri. Qui: un passo che lancia ⇒ un avviso col nome e il solo codice, gli altri eseguiti.

const EMAIL = 'proprietario.finto@example.test';

/** Come lo costruisce Drizzle 0.45: messaggio con query e parametri, causa di PostgreSQL col SQLSTATE. */
function missingTable(): Error {
  const cause = Object.assign(new Error('relation "model_comparison_items" does not exist'), { code: '42P01' });
  return Object.assign(new Error(`Failed query: select * from model_comparison_items where x = $1\nparams: ${EMAIL}`), {
    name: 'DrizzleQueryError',
    query: 'select * from model_comparison_items where x = $1',
    params: [EMAIL],
    cause,
  });
}

function recorder() {
  const warnings: string[] = [];
  return { warnings, logger: { warn: (message: string) => warnings.push(message) } };
}

describe('runStartupStep', () => {
  it('un passo che lancia scrive un avviso col nome e il SQLSTATE, e i passi dopo vengono eseguiti', async () => {
    const { warnings, logger } = recorder();
    const done: string[] = [];
    const results = [
      await runStartupStep(logger, 'primo', async () => {
        done.push('primo');
      }),
      await runStartupStep(logger, 'confronti tra modelli rimasti a metà', async () => {
        throw missingTable();
      }),
      await runStartupStep(logger, 'terzo', async () => {
        done.push('terzo');
      }),
    ];
    expect(results).toEqual([true, false, true]);
    expect(done).toEqual(['primo', 'terzo']);
    expect(warnings).toEqual(['Avvio: passo «confronti tra modelli rimasti a metà» non riuscito (SQLSTATE 42P01); gli altri passi proseguono']);
    expect(warnings.join()).not.toContain(EMAIL);
    expect(warnings.join()).not.toContain('select');
  });

  it('database non raggiungibile: il codice di rete, mai l’indirizzo', async () => {
    const { warnings, logger } = recorder();
    const refused = Object.assign(new Error('connect ECONNREFUSED 10.0.0.7:5432'), { code: 'ECONNREFUSED' });
    expect(await runStartupStep(logger, 'passo', () => Promise.reject(refused))).toBe(false);
    expect(warnings).toEqual(['Avvio: passo «passo» non riuscito (codice ECONNREFUSED); gli altri passi proseguono']);
  });

  it('errore qualunque: solo il nome della classe', async () => {
    const { warnings, logger } = recorder();
    await runStartupStep(logger, 'passo', () => Promise.reject(new TypeError(`valore ${EMAIL}`)));
    expect(warnings).toEqual(['Avvio: passo «passo» non riuscito (TypeError); gli altri passi proseguono']);
  });

  it('un passo che riesce non scrive nulla', async () => {
    const { warnings, logger } = recorder();
    expect(await runStartupStep(logger, 'passo', async () => 42)).toBe(true);
    expect(warnings).toEqual([]);
  });
});

describe('guardedHandler', () => {
  it('se il gestore lancia: avviso col codice e un errore senza dati, così pg-boss segna il lavoro non riuscito', async () => {
    const { warnings, logger } = recorder();
    const handler = guardedHandler(logger, 'model-comparison-expiry', async () => {
      throw missingTable();
    });
    const failure = await handler().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(WorkerStepError);
    expect(failure).toMatchObject({ name: 'WorkerStepError', step: 'model-comparison-expiry', codeLabel: 'SQLSTATE 42P01' });
    expect(JSON.stringify(failure)).not.toContain(EMAIL);
    expect(String((failure as Error).message)).not.toContain(EMAIL);
    expect((failure as Error).cause).toBeUndefined();
    expect(warnings).toEqual(['Coda: lavoro «model-comparison-expiry» non riuscito (SQLSTATE 42P01)']);
  });

  it('se il gestore riesce: stesso risultato e stessi argomenti, nessun avviso', async () => {
    const { warnings, logger } = recorder();
    const handler = guardedHandler(logger, 'coda', async (jobs: Array<{ id: string }>) => jobs.map((job) => job.id));
    expect(await handler([{ id: 'a' }, { id: 'b' }])).toEqual(['a', 'b']);
    expect(warnings).toEqual([]);
  });
});
