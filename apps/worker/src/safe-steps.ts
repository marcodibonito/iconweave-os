import { safeErrorLabel } from '@iconweave/database';
import type { QueueLogger } from './fic/queue.js';

// Passi del worker che non devono far cadere il processo né scrivere dati nel registro (18/11/2026, difetto osservato:
// una tabella mancante in un passo di pulizia dell'avvio faceva terminare il worker e stampava query e parametri).
// Nel registro solo il nome del passo e il codice (SQLSTATE o codice di rete), mai il messaggio né l'oggetto d'errore.

/**
 * Esegue un passo dell'avvio (pulizia, dichiarazioni): se lancia, scrive un avviso col nome del passo e il solo codice
 * e restituisce `false`; gli altri passi e la registrazione delle code proseguono. Se riesce, nulla cambia.
 */
export async function runStartupStep(logger: Pick<QueueLogger, 'warn'>, name: string, step: () => Promise<unknown>): Promise<boolean> {
  try {
    await step();
    return true;
  } catch (error) {
    logger.warn(`Avvio: passo «${name}» non riuscito (${safeErrorLabel(error)}); gli altri passi proseguono`);
    return false;
  }
}

/** Errore senza dati con cui pg-boss segna non riuscito un lavoro: nell'esito del lavoro restano solo passo e codice. */
export class WorkerStepError extends Error {
  override readonly name = 'WorkerStepError';
  constructor(
    readonly step: string,
    readonly codeLabel: string,
  ) {
    super(`Passo «${step}» non riuscito (${codeLabel})`);
  }
}

/**
 * Avvolge il gestore di un lavoro pg-boss: se lancia, un avviso col nome e il solo codice, poi un `WorkerStepError`
 * senza dati, così pg-boss segna il lavoro non riuscito e applica i suoi ritentativi come prima, ma nell'esito salvato
 * non finiscono query né parametri. Un gestore che riesce non cambia.
 */
export function guardedHandler<T extends unknown[], R>(
  logger: Pick<QueueLogger, 'warn'>,
  name: string,
  handler: (...args: T) => Promise<R>,
): (...args: T) => Promise<R> {
  return async (...args: T) => {
    try {
      return await handler(...args);
    } catch (error) {
      const label = safeErrorLabel(error);
      logger.warn(`Coda: lavoro «${name}» non riuscito (${label})`);
      throw new WorkerStepError(name, label);
    }
  };
}
