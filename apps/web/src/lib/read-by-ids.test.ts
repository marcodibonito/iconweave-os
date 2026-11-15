import { MAX_LIMIT } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import type { ApiRead } from './api-data';
import { BY_ID_READS_MAX, readByIds, type Reader } from './read-by-ids';

// Nomi accanto alle righe: con pochi identificativi una lettura ciascuno, con molti l'elenco intero (le richieste non
// crescono con le righe di una pagina da 1000).

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** API finta: `count` clienti; registra i percorsi chiesti. */
function fakeApi(count: number) {
  const records = Array.from({ length: count }, (_, i) => ({ id: id(i), name: `Cliente ${i}` }));
  const paths: string[] = [];
  const get: Reader = async <T,>(path: string): Promise<ApiRead<T>> => {
    paths.push(path);
    const list = /^\/clients\?limit=(\d+)&offset=(\d+)$/.exec(path);
    if (list) {
      const [limit, offset] = [Number(list[1]), Number(list[2])];
      return { kind: 'ok', data: { items: records.slice(offset, offset + limit), total: count, limit, offset } as T };
    }
    const record = records.find((item) => path === `/clients/${item.id}`);
    return record ? { kind: 'ok', data: record as T } : { kind: 'not-found' };
  };
  return { get, paths };
}

const read = (get: Reader, ids: string[]) => readByIds<{ id: string; name: string }>(get, ids, '/clients', (value) => `/clients/${value}`);

describe('readByIds', () => {
  it('pochi identificativi: una lettura per identificativo distinto, come sempre', async () => {
    const api = fakeApi(10);
    const found = await read(api.get, [id(1), id(2), id(1), id(99)]);
    expect([...found.keys()]).toEqual([id(1), id(2)]);
    expect(api.paths.sort()).toEqual([`/clients/${id(1)}`, `/clients/${id(2)}`, `/clients/${id(99)}`].sort());
  });

  it('molti identificativi: l\'elenco a pagine del tetto, nessuna lettura per riga', async () => {
    const api = fakeApi(2500);
    const wanted = Array.from({ length: MAX_LIMIT }, (_, i) => id(i * 2));
    const found = await read(api.get, wanted);
    expect(found.size).toBe(MAX_LIMIT);
    expect(found.get(id(1998))?.name).toBe('Cliente 1998');
    expect(api.paths).toEqual([`/clients?limit=${MAX_LIMIT}&offset=0`, `/clients?limit=${MAX_LIMIT}&offset=${MAX_LIMIT}`]);
  });

  it('elenco letto tutto: chi manca non esiste, nessuna lettura in più', async () => {
    const api = fakeApi(80);
    const wanted = [...Array.from({ length: BY_ID_READS_MAX }, (_, i) => id(i)), id(500), id(501)];
    const found = await read(api.get, wanted);
    expect(found.size).toBe(BY_ID_READS_MAX);
    expect(api.paths).toEqual([`/clients?limit=${MAX_LIMIT}&offset=0`]);
  });

  it('elenco non leggibile: si torna alle letture una per una', async () => {
    const api = fakeApi(60);
    const failing: Reader = async <T,>(path: string): Promise<ApiRead<T>> =>
      path.includes('limit=') ? ({ kind: 'error', message: 'x' }) as ApiRead<T> : api.get<T>(path);
    const found = await read(failing, Array.from({ length: 60 }, (_, i) => id(i)));
    expect(found.size).toBe(60);
  });
});
