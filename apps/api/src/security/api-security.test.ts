import { describe, expect, it } from 'vitest';
import { parseSecurityApiEnv } from '../cli/security-api.js';
import { csvSafety, expectedCellText, hostileCategoryNames, parseCsv } from './management-csv.js';
import type { ApiRoute } from './route-inventory.js';
import { compareCoverage, TENANT_TARGETS, type TenantTarget } from './tenant-isolation-targets.js';

// Regole pure della parte API della batteria ostile (puntata 81), senza database.

const route = (method: string, path: string): ApiRoute => ({ method, path, params: [...path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => m[1] ?? '') });

describe('copertura del catalogo T09', () => {
  const targets: Record<string, TenantTarget> = {
    'GET /clients/:id': { kind: 'tested', params: { id: { kind: 'row', table: 'clients' } } },
    'GET /gates/:gateKey': { kind: 'exempt', reason: 'Solo una chiave' },
  };

  it('tutto combacia: nessun difetto; le rotte senza parametri non contano', () => {
    expect(compareCoverage([route('GET', '/clients/:id'), route('GET', '/gates/:gateKey'), route('GET', '/clients')], targets)).toEqual({
      missing: [],
      stale: [],
      mismatched: [],
    });
  });

  it('una rotta finta con parametri fuori dal catalogo fa fallire la copertura', () => {
    const result = compareCoverage([route('GET', '/clients/:id'), route('GET', '/gates/:gateKey'), route('DELETE', '/finta/:id')], targets);
    expect(result.missing).toEqual(['DELETE /finta/:id']);
  });

  it('una voce senza rotta, o con parametri diversi, è segnalata', () => {
    const result = compareCoverage([route('GET', '/clients/:clientId')], targets);
    expect(result.missing).toEqual(['GET /clients/:clientId']);
    expect(result.stale).toEqual(['GET /clients/:id', 'GET /gates/:gateKey']);
    const mismatch = compareCoverage([route('GET', '/clients/:id'), route('GET', '/gates/:gateKey')], {
      ...targets,
      'GET /clients/:id': { kind: 'tested', params: { other: { kind: 'row', table: 'clients' } } },
    });
    expect(mismatch.mismatched).toEqual(['GET /clients/:id']);
  });

  it('il catalogo vero: ogni voce provata dichiara tutti i parametri del suo percorso, le esenti hanno il motivo', () => {
    for (const [key, target] of Object.entries(TENANT_TARGETS)) {
      const path = key.slice(key.indexOf(' ') + 1);
      const params = [...path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => m[1]);
      expect(params.length, key).toBeGreaterThan(0);
      if (target.kind === 'exempt') expect(target.reason.length, key).toBeGreaterThan(10);
      else expect(Object.keys(target.params).sort(), key).toEqual([...params].sort());
    }
  });
});

describe('CSV', () => {
  it('lettore stretto: virgolette doppie, punto e virgola dentro, CRLF', () => {
    const parsed = parseCsv('﻿"a;b";"c""d";1,5\r\n"x";-2\r\n');
    expect(parsed.rows.map((row) => row.map((cell) => cell.value))).toEqual([
      ['a;b', 'c"d', '1,5'],
      ['x', '-2'],
    ]);
    expect(parsed).toMatchObject({ newlinesInCells: 0, bareNewlines: 0, malformed: 0 });
  });

  it('cella con formula, testo senza virgolette, a capo dentro una cella, LF solo, virgolette aperte ⇒ contati', () => {
    expect(csvSafety('"=1+1";testo\r\n"a\nb"\n"aperta')).toEqual({ formulaCells: 1, unquotedText: 1, newlinesInCells: 1, bareNewlines: 1, malformed: 1 });
    expect(csvSafety('"\'=1+1";"\'@x";-12,50\r\n')).toEqual({ formulaCells: 0, unquotedText: 0, newlinesInCells: 0, bareNewlines: 0, malformed: 0 });
  });

  it('nomi ostili unici, tetto di 200 caratteri; testo atteso con apostrofo e a capo spianati', () => {
    const names = hostileCategoryNames('piccolo', 'abc');
    expect(new Set(names).size).toBe(names.length);
    expect(names.every((name) => name.length <= 200)).toBe(true);
    expect(names.some((name) => name.startsWith('='))).toBe(true);
    expect(expectedCellText('=1')).toBe("'=1");
    expect(expectedCellText('\tx')).toBe("'\tx");
    expect(expectedCellText('a\r\nb')).toBe('a b');
  });
});

describe('ambiente della CLI', () => {
  const ok = { SECURITY_API_DATABASE_URL: 'postgres://u:p@localhost:5432/iw_sec_0123456789abcdef', SECURITY_API_PROFILE: 'piccolo', SECURITY_API_SEED: 'deadbeef' };

  it('ammesso solo un database usa e getta iw_sec_, un profilo noto e un seme esadecimale', () => {
    expect(parseSecurityApiEnv(ok)).toMatchObject({ ok: true, config: { profile: 'piccolo', sentinelSeed: 'deadbeef' } });
    expect(parseSecurityApiEnv({ ...ok, SECURITY_API_DATABASE_URL: 'postgres://u:p@localhost:5432/iconweave' })).toEqual({ ok: false, code: 'DATABASE_NOT_DISPOSABLE' });
    expect(parseSecurityApiEnv({ ...ok, SECURITY_API_DATABASE_URL: undefined })).toEqual({ ok: false, code: 'DATABASE_URL_MISSING' });
    expect(parseSecurityApiEnv({ ...ok, SECURITY_API_DATABASE_URL: 'http://x/iw_sec_0123456789abcdef' })).toEqual({ ok: false, code: 'DATABASE_URL_INVALID' });
    expect(parseSecurityApiEnv({ ...ok, SECURITY_API_PROFILE: 'enorme' })).toEqual({ ok: false, code: 'PROFILE_INVALID' });
    expect(parseSecurityApiEnv({ ...ok, SECURITY_API_SEED: 'XYZ' })).toEqual({ ok: false, code: 'SEED_INVALID' });
  });
});
