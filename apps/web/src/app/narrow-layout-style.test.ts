import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Nessuno scorrimento orizzontale a 320 px (17/11/2026): la colonna dei moduli cede, i pulsanti delle file di comandi
// vanno a capo e le griglie automatiche non impongono un minimo fisso più largo dello schermo.
const css = readFileSync(fileURLToPath(new URL('./globals.css', import.meta.url)), 'utf8');
// Senza commenti, così il testo che spiega una regola non viene letto come regola
const code = css.replace(/\/\*[\s\S]*?\*\//g, '');

const rule = (selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(code)?.[1] ?? '';
};

/** Selettore della regola che contiene la posizione `at` del foglio. */
function selectorAt(at: number): string {
  const open = code.lastIndexOf('{', at);
  const before = Math.max(code.lastIndexOf('}', open), code.lastIndexOf(';', open));
  return code.slice(before + 1, open).trim();
}

describe('moduli a 320 px', () => {
  it('la colonna del modulo cede: minmax(0, 1fr), non la colonna implicita che prende il minimo del contenuto', () => {
    expect(rule('.ui-form')).toContain('grid-template-columns: minmax(0, 1fr)');
  });

  it('la fila dei comandi va a capo tra un pulsante e l\'altro', () => {
    expect(rule('.ui-form-actions')).toContain('flex-wrap: wrap');
  });

  it('un pulsante della fila non supera la fila e la sua etichetta può andare a capo', () => {
    const button = rule(':is(.ui-form-actions, .ui-dialog-actions, .ui-button-row) > .ui-button');
    expect(button).toContain('max-width: 100%');
    expect(button).toContain('white-space: normal');
    expect(button).toContain('text-align: center');
  });
});

// Griglie automatiche con un minimo fisso: ammesse solo se il minimo sta comunque nello spazio del telefono (320 px
// meno margini e imbottitura della scheda, circa 250 px, con il carattere di base di 13,6 px). Ogni altra va scritta
// minmax(min(100%, X), 1fr), che cede sotto X e non cambia nulla sopra.
const FIXED_MINIMUM_ALLOWED: Record<string, string> = {
  '.gov-filters': '11rem (circa 150 px) entra sempre nella scheda a 320 px',
  '.inv-counts': '9.5rem (circa 130 px) entra sempre nella scheda a 320 px',
};

describe('griglie automatiche (auto-fit, auto-fill)', () => {
  const found = [...code.matchAll(/repeat\(\s*auto-(?:fit|fill)\s*,\s*minmax\(\s*([^,]+?)\s*,/g)];

  it('le trova nel foglio (la ricerca non è rotta)', () => {
    expect(found.length).toBeGreaterThan(0);
  });

  it('il minimo è 0, min(100%, …) oppure un\'eccezione motivata', () => {
    const offending = found
      .filter((match) => {
        const minimum = match[1] ?? '';
        return minimum !== '0' && !minimum.startsWith('min(100%');
      })
      .map((match) => selectorAt(match.index))
      .filter((selector) => !(selector in FIXED_MINIMUM_ALLOWED));
    expect(offending).toEqual([]);
  });

  it('ogni eccezione esiste ancora nel foglio con un minimo fisso', () => {
    const fixed = new Set(
      found
        .filter((match) => (match[1] ?? '') !== '0' && !(match[1] ?? '').startsWith('min(100%'))
        .map((match) => selectorAt(match.index)),
    );
    for (const selector of Object.keys(FIXED_MINIMUM_ALLOWED)) expect(fixed).toContain(selector);
  });
});
