import { readFileSync } from 'node:fs';
import { THEME_COLOR_KEYS } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';

// Inventario dei colori del tema: i nomi che l'API accetta per i colori personalizzati (`THEME_COLOR_KEYS` di
// `@iconweave/contracts`) sono esattamente le variabili di `:root` in globals.css con un valore `#rrggbb`, nello stesso
// ordine; ombre `rgba`, alias `var(...)` e misure restano fuori. La prova sta qui perché un pacchetto non legge i file
// di un'applicazione: se una variabile di colore nasce, sparisce o cambia nome, una delle due parti va aggiornata.

const css = readFileSync(new URL('./globals.css', import.meta.url), 'utf8');
const root = /:root\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
const declared = [...root.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((match) => ({ name: match[1] ?? '', value: (match[2] ?? '').trim() }));

describe('colori del tema', () => {
  it('THEME_COLOR_KEYS coincide con le variabili #rrggbb di :root, nello stesso ordine', () => {
    expect(declared.length).toBeGreaterThan(0);
    const hex = declared.filter((entry) => entry.value.startsWith('#')).map((entry) => entry.name);
    expect([...THEME_COLOR_KEYS]).toEqual(hex);
  });

  it('ogni variabile esadecimale di :root è nella forma #rrggbb minuscola', () => {
    for (const entry of declared.filter((item) => item.value.startsWith('#'))) {
      expect(entry.value, entry.name).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});
