// Il .env della radice del repository, come per API e worker (che usano `node --env-file-if-exists`).
// Qui non si può usare quell'opzione: Next.js la copierebbe in NODE_OPTIONS per i suoi worker, dove non è ammessa.
import { fileURLToPath } from 'node:url';

/** Percorso del .env della radice, ricavato da questo file e non dalla cartella corrente. */
export const ROOT_ENV = fileURLToPath(new URL('../../../.env', import.meta.url));

/**
 * Carica il file in process.env, se esiste. Le variabili già impostate (riga di comando) prevalgono.
 * Non stampa né restituisce i valori.
 * @param {string} [file]
 * @returns {boolean} true se il file è stato letto
 */
export function loadRootEnv(file = ROOT_ENV) {
  try {
    process.loadEnvFile(file);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false;
    throw error;
  }
}
