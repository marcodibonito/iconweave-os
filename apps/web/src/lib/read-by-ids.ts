// Record dell'API per identificativo, per i nomi da mostrare accanto alle righe di un elenco (cliente di un contratto,
// fattura di una provvigione…). Con pochi identificativi una richiesta per ciascuno, come sempre; con molti (una pagina
// da 100 o «tutti», fino al tetto di 1000) l'elenco intero a pagine del tetto, così le richieste non crescono con le
// righe. Logica senza dipendenze dall'ambiente (la lettura si passa da fuori), provata in read-by-ids.test.ts.
import { type ListResponse, MAX_LIMIT } from '@iconweave/contracts';
import type { ApiRead } from './api-data';

/** Oltre questo numero di identificativi distinti si legge l'elenco intero invece che uno per uno. */
export const BY_ID_READS_MAX = 50;

/** Pagine dell'elenco intero lette al massimo (20 × 1000 righe); oltre, quelli rimasti si leggono uno per uno. */
export const LIST_PAGES_MAX = 20;

export type Reader = <T>(path: string) => Promise<ApiRead<T>>;

/**
 * Record trovati per identificativo. Un identificativo che l'API non trova (altra azienda compresa) resta fuori, come
 * prima. `listPath` è l'elenco (senza `limit`/`offset`), `detailPath` la scheda di un identificativo già codificato.
 */
export async function readByIds<T extends { id: string }>(
  get: Reader,
  ids: readonly (string | null | undefined)[],
  listPath: string,
  detailPath: (id: string) => string,
): Promise<Map<string, T>> {
  const unique = [...new Set(ids.filter((id): id is string => typeof id === 'string' && id !== ''))];
  const found = new Map<string, T>();
  if (unique.length === 0) return found;
  if (unique.length > BY_ID_READS_MAX) {
    const wanted = new Set(unique);
    const separator = listPath.includes('?') ? '&' : '?';
    for (let page = 0; page < LIST_PAGES_MAX; page += 1) {
      const result = await get<ListResponse<T>>(`${listPath}${separator}limit=${MAX_LIMIT}&offset=${page * MAX_LIMIT}`);
      if (result.kind !== 'ok') break;
      for (const item of result.data.items) if (wanted.has(item.id)) found.set(item.id, item);
      const listEnded = result.data.items.length === 0 || (page + 1) * MAX_LIMIT >= result.data.total;
      // Elenco letto tutto: chi manca non esiste in questa azienda, come un 404 della scheda.
      if (found.size === wanted.size || listEnded) return found;
    }
  }
  const rest = unique.filter((id) => !found.has(id));
  const results = await Promise.all(rest.map(async (id) => [id, await get<T>(detailPath(encodeURIComponent(id)))] as const));
  for (const [id, result] of results) if (result.kind === 'ok') found.set(id, result.data);
  return found;
}
