import { describe, expect, it } from 'vitest';
import * as gateGuide from './gate-guide-preview-data';
import * as gates from './gates-preview-data';
import * as goNoGo from './go-no-go-preview-data';

// Le righe delle evidenze hanno come chiave React il codice (con il gate): in un elenco della demo un codice compare una
// volta sola, altrimenti React avvisa di chiavi ripetute (segnalazione del 12/12/2026 su CROSS_DEPARTMENT_COORDINATED).
type Found = { path: string; duplicates: string[] };

function walk(value: unknown, path: string, found: Found[], seen: Set<unknown>): void {
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    const keys = value
      .filter((item): item is { code: string; gateKey?: unknown } => typeof item === 'object' && item !== null && typeof (item as { code?: unknown }).code === 'string')
      .map((item) => `${typeof item.gateKey === 'string' ? item.gateKey : ''}:${item.code}`);
    const duplicates = keys.filter((key, index) => keys.indexOf(key) !== index);
    if (duplicates.length > 0) found.push({ path, duplicates });
    value.forEach((item, index) => walk(item, `${path}[${index}]`, found, seen));
    return;
  }
  for (const [key, child] of Object.entries(value)) walk(child, `${path}.${key}`, found, seen);
}

describe('demo dei gate: un codice per elenco', () => {
  it('nessun elenco di evidenze ripete lo stesso codice dello stesso gate', () => {
    const found: Found[] = [];
    for (const [name, module] of Object.entries({ gates, goNoGo, gateGuide })) {
      for (const [exported, value] of Object.entries(module)) walk(value, `${name}.${exported}`, found, new Set());
    }
    expect(found).toEqual([]);
  });
});
