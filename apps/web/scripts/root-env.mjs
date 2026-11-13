// Il .env della radice del repository, come per API e worker (che usano `node --env-file-if-exists`).
// Qui non si può usare quell'opzione: Next.js la copierebbe in NODE_OPTIONS per i suoi worker, dove non è ammessa.
// Minimo privilegio: l'interfaccia riceve dal file solo i nomi in ALLOWED, mai i segreti
// (token del proprietario, segreto TOTP, DATABASE_URL).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

/** Percorso del .env della radice, ricavato da questo file e non dalla cartella corrente. */
export const ROOT_ENV = fileURLToPath(new URL('../../../.env', import.meta.url));

/** Le sole variabili che l'interfaccia prende dal file. Per aggiungerne una, aggiungi qui il nome. */
export const ALLOWED = ['PORT', 'API_URL'];

/**
 * Imposta in process.env le variabili ammesse presenti nel file, se il file esiste.
 * Le variabili già impostate (riga di comando) prevalgono. Non stampa né restituisce i valori.
 * @param {string} [file]
 * @returns {boolean} true se il file è stato letto
 */
export function loadRootEnv(file = ROOT_ENV) {
  let content;
  try {
    content = readFileSync(file, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false;
    throw error;
  }
  const values = parseEnv(content);
  for (const name of ALLOWED) {
    const value = values[name];
    if (value !== undefined && process.env[name] === undefined) process.env[name] = value;
  }
  return true;
}
