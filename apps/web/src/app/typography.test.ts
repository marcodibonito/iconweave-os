import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Tipografia (decisione del proprietario, 17/11/2026): titoli e intestazioni in Barlow Condensed 500, testo in
// Quicksand. Prova sul sorgente: layout.tsx carica i due caratteri con next/font/google, globals.css ha un solo elenco
// dei titoli in fondo al file, nessun peso oltre il 700 (Quicksand non ne ha) e body usa il carattere del testo.

const layout = readFileSync(new URL('./layout.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('./globals.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Corpo della regola che comincia esattamente con `selector {`, con le graffe annidate comprese. */
function ruleBody(selectorStart: RegExp): { selector: string; body: string } {
  const match = selectorStart.exec(css);
  if (!match) throw new Error(`Regola non trovata: ${selectorStart}`);
  const open = css.indexOf('{', match.index);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) {
      return { selector: css.slice(match.index, open).trim(), body: css.slice(open + 1, i) };
    }
  }
  throw new Error(`Regola non chiusa: ${selectorStart}`);
}

const headingRule = ruleBody(/\n:is\(\s*h1, h2, h3, h4, legend,/);
const headingSelectors = (/^:is\(([\s\S]*)\)$/.exec(headingRule.selector)?.[1] ?? '')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean);

describe('caratteri (layout.tsx)', () => {
  it('carica Barlow Condensed e Quicksand con next/font/google, con le due variabili', () => {
    expect(layout).toMatch(/import \{ Barlow_Condensed, Quicksand \} from 'next\/font\/google';/);
    expect(layout).toMatch(/Barlow_Condensed\(\{[\s\S]*?weight: '500'[\s\S]*?variable: '--font-heading'[\s\S]*?\}\)/);
    expect(layout).toMatch(/Quicksand\(\{[\s\S]*?variable: '--font-body'[\s\S]*?\}\)/);
    expect(layout).toContain('className={`${heading.variable} ${body.variable}`}');
  });

  it('non usa più Plus Jakarta Sans né la variabile vecchia', () => {
    for (const source of [layout, css]) {
      expect(source).not.toMatch(/Jakarta/i);
      expect(source).not.toContain('--font-sans');
    }
  });
});

describe('titoli (globals.css)', () => {
  it('una sola regola, in fondo al file, con la variabile dei titoli e il peso 500', () => {
    expect(headingRule.body).toMatch(/font-family: var\(--font-heading-stack\);/);
    expect(headingRule.body).toMatch(/font-weight: 500;/);
    expect(headingRule.body).toMatch(/& :is\(strong, b, \.inv-negative\) \{ font-weight: inherit; \}/);
    expect(css.trimEnd().endsWith('}')).toBe(true);
    expect(css.slice(css.indexOf(headingRule.selector) + headingRule.selector.length).match(/\{/g)).toHaveLength(2);
    expect(css).toMatch(/--font-heading-stack: var\(--font-heading, 'Barlow Condensed'\)/);
  });

  it('elenca le intestazioni, i titoli delle schede e i numeri grandi, non le etichette', () => {
    for (const selector of ['h1', 'h2', 'h3', 'h4', 'legend', '.ui-page-title', '.ui-card-title', '.ui-dialog-title', '.ui-legend', '.home-greeting', '.auth-title', '.ui-tile-value', '.ui-ring-label']) {
      expect(headingSelectors).toContain(selector);
    }
    for (const selector of ['th', '.ui-label', '.ui-button', '.ui-tab', '.topbar-tab', '.ui-pill', '.ui-eyebrow', '.ui-tile-label']) {
      expect(headingSelectors).not.toContain(selector);
    }
  });

  it('nessun titolo riceve peso o famiglia da un’altra regola', () => {
    const titleClasses = headingSelectors.filter((item) => /^\.[a-z0-9-]+$/.test(item));
    const outside = css.replace(headingRule.selector, '').replace(headingRule.body, '');
    const offenders: string[] = [];
    for (const [, selectors = '', body = ''] of outside.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/font-(weight|family)\s*:/.test(body)) continue;
      for (const selector of selectors.split(',')) {
        const subject = selector.trim().split(/\s+|>/).pop() ?? '';
        if (titleClasses.some((cls) => new RegExp(`${cls.replace('.', '\\.')}(?![a-z0-9-])`).test(subject))) {
          offenders.push(selector.trim());
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('testo (globals.css)', () => {
  it('body usa la variabile del testo, senza grassetti simulati', () => {
    const body = /\nbody \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(body).toContain('font-family: var(--font-body-stack);');
    expect(body).toContain('font-synthesis-weight: none;');
    expect(css).toMatch(/--font-body-stack: var\(--font-body, 'Quicksand'\)/);
  });

  it('nessuna regola dichiara un peso 800 o 900: Quicksand arriva a 700', () => {
    expect(css).not.toMatch(/font-weight:\s*(800|900|bolder)/);
    const weights = new Set([...css.matchAll(/font-weight:\s*([^;}\s]+)/g)].map((match) => match[1]));
    expect([...weights].sort()).toEqual(['400', '500', '600', '700', 'inherit']);
  });

  it('il codice resta in monospace di sistema', () => {
    expect(css.match(/font-family: ui-monospace, SFMono-Regular, Menlo, monospace;/g)?.length).toBeGreaterThanOrEqual(3);
  });
});

// Caratteri più grandi del 10% (decisione del proprietario, 17/11/2026): un solo moltiplicatore, --font-scale, in
// :root. Ogni font-size passa da lì, direttamente o tramite una variabile --text-* che lo incorpora; html resta il rem
// (--scale) e i valori relativi ereditano già un carattere scalato. Inventario sul foglio senza commenti.

/** Valore di ogni dichiarazione `font-size:` (fino a `;` o `}` fuori dalle parentesi) con il selettore. */
function fontSizes(): { selector: string; value: string }[] {
  const found: { selector: string; value: string }[] = [];
  let from = 0;
  for (;;) {
    const at = css.indexOf('font-size:', from);
    if (at < 0) return found;
    let end = at + 'font-size:'.length;
    let depth = 0;
    for (; end < css.length; end++) {
      const char = css[end];
      if (char === '(') depth++;
      else if (char === ')') depth--;
      else if ((char === ';' || char === '}') && depth === 0) break;
    }
    const open = css.lastIndexOf('{', at);
    const before = Math.max(css.lastIndexOf('}', open), css.lastIndexOf(';', open));
    found.push({ selector: css.slice(before + 1, open).trim(), value: css.slice(at + 'font-size:'.length, end).trim() });
    from = end;
  }
}

const TEXT_VARIABLE = /^var\(--text-(xs|sm|note|md|lg)\)$/;
/** Valori relativi ammessi: ereditano dal genitore, che è già scalato (nessuno oggi oltre al rem di html). */
const RELATIVE_ALLOWED = /^(inherit|smaller|larger|[0-9.]+(em|%))$/;
/** Eccezioni motivate: selettore → perché non passa da --font-scale. */
const FONT_SIZE_EXCEPTIONS: Record<string, string> = {
  html: 'è il rem (--scale × 100%): moltiplicarlo ingrandirebbe tutta l’interfaccia, non solo i caratteri',
};
const occurrences = (text: string, needle: string) => text.split(needle).length - 1;
/** Rem del foglio con il carattere predefinito del browser (16 px) e --scale 0.85. */
const REM_PX = 16 * 0.85;

describe('moltiplicatore dei caratteri (globals.css)', () => {
  const root = /\n:root \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
  const declarations = fontSizes();

  it('--font-scale vale 1.1 e --scale vale ancora 0.85, una volta sola', () => {
    expect(root).toMatch(/\n\s*--font-scale: 1\.1;/);
    expect(root).toMatch(/\n\s*--scale: 0\.85;/);
    expect(occurrences(css, '--font-scale:')).toBe(1);
    expect(occurrences(css, '--scale:')).toBe(1);
  });

  it('le variabili --text-* incorporano --font-scale una volta e la soglia è 13 px (decisione del 17/11/2026)', () => {
    expect(root).toContain('--text-min: 13px;');
    expect(occurrences(css, '--text-min:')).toBe(1);
    for (const [name, rem] of [['xs', '0.75'], ['sm', '0.8125'], ['note', '0.875'], ['md', '0.9375']]) {
      expect(root).toContain(`--text-${name}: max(var(--text-min), calc(${rem}rem * var(--font-scale)));`);
    }
    expect(root).toContain('--text-lg: calc(1.25rem * var(--font-scale));');
    for (const [, value = ''] of root.matchAll(/--text-(?:xs|sm|note|md|lg):\s*([^;]+);/g)) {
      expect(occurrences(value, 'var(--font-scale)')).toBe(1);
    }
  });

  it('con il carattere predefinito la soglia alza --text-xs e --text-sm a 13 px, non --text-note né --text-md', () => {
    const resolved = (rem: number) => Math.max(13, rem * REM_PX * 1.1);
    expect(resolved(0.75)).toBe(13);
    expect(resolved(0.8125)).toBe(13);
    expect(resolved(0.875)).toBeCloseTo(13.09, 2);
    expect(resolved(0.9375)).toBeCloseTo(14.03, 2);
  });

  it('html non cambia: il rem resta --scale × 100%', () => {
    expect(css).toMatch(/\nhtml \{ font-size: calc\(var\(--scale\) \* 100%\);/);
  });

  it('trova le dichiarazioni (la ricerca non è rotta)', () => {
    expect(declarations.length).toBeGreaterThan(200);
  });

  it('ogni font-size passa da --font-scale, da una variabile --text-*, è relativo o è un’eccezione motivata', () => {
    const offenders = declarations.filter(({ selector, value }) => {
      if (FONT_SIZE_EXCEPTIONS[selector] !== undefined) return false;
      if (TEXT_VARIABLE.test(value) || RELATIVE_ALLOWED.test(value)) return false;
      return occurrences(value, 'var(--font-scale)') !== 1;
    });
    expect(offenders).toEqual([]);
    for (const selector of Object.keys(FONT_SIZE_EXCEPTIONS)) {
      expect(declarations.some((item) => item.selector === selector)).toBe(true);
    }
  });

  it('nessun doppio moltiplicatore: una variabile --text-* non è moltiplicata di nuovo', () => {
    for (const { value } of declarations) {
      expect(occurrences(value, 'var(--font-scale)')).toBeLessThanOrEqual(1);
      if (value.includes('var(--text-') && value.includes('var(--font-scale)')) {
        expect(value).toMatch(/^max\(var\(--text-min\), calc\([0-9.]+rem \* var\(--font-scale\)\)\)$/);
      }
    }
  });

  it('il moltiplicatore avvolge il valore intero, clamp compreso', () => {
    for (const { value } of declarations.filter((item) => item.value.includes('var(--font-scale)'))) {
      expect(value).toMatch(
        /^(calc\(([0-9.]+rem|clamp\(.+\)) \* var\(--font-scale\)\)|max\((var\(--text-min\)|16px), calc\([0-9.]+rem \* var\(--font-scale\)\)\))$/,
      );
    }
  });

  it('nessun carattere scende sotto la soglia di 13 px con il carattere predefinito del browser', () => {
    const tooSmall = declarations.filter(({ value }) => {
      if (/^max\((var\(--text-min\)|16px),/.test(value)) return false;
      const first = /([0-9.]+)rem/.exec(value);
      return first !== null && Number(first[1]) * REM_PX * 1.1 < 13;
    });
    expect(tooSmall).toEqual([]);
  });

  it('font abbreviato solo come inherit, nessun font-size in linea nei componenti', () => {
    expect([...css.matchAll(/(?:^|[\s;{])font:\s*([^;}]+)/g)].map((match) => match[1]?.trim())).toEqual(['inherit']);
    const sources = readdirSync(new URL('..', import.meta.url), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx') && !file.includes('.test.'));
    expect(sources.length).toBeGreaterThan(20);
    for (const file of sources) {
      const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
      expect(source, file).not.toMatch(/fontSize|font-size/);
    }
  });
});

// Soglia a 13 px (decisione del proprietario, 17/11/2026): i contenitori stretti misurati con i caratteri veri e
// adattati perché il pixel in più non tagliasse né sovrapponesse nulla (docs/design/stile-dashboard.md).
describe('contenitori adattati alla soglia di 13 px (globals.css)', () => {
  /** Corpo della prima regola il cui selettore è esattamente `selector`, nel blocco dato. */
  const bodyOf = (source: string, selector: string) =>
    new RegExp(`(?:^|[}\\n])\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(source)?.[1] ?? '';
  const phone = css.slice(css.indexOf('@media (max-width: 759px)'));

  it('conteggio della fascia: margini interni di 0.25rem, così «99+» resta dentro la fascia', () => {
    expect(bodyOf(css, '.nav-badge')).toMatch(/padding: 0 0\.25rem;/);
  });

  it('riquadri in alto della Home: margini laterali di 0.375rem alla larghezza minima, il dato del CRM sta in due righe', () => {
    expect(bodyOf(css, '.home-tile')).toContain('padding: var(--space-3) clamp(0.375rem, calc(50% - 5rem), var(--space-3)) calc(var(--space-5) * 0.75);');
  });

  it('anelli: il titolo chiede 4.875rem accanto all’anello, altrimenti va sotto', () => {
    expect(bodyOf(css, '.ring-top')).toContain('flex-wrap: wrap;');
    expect(bodyOf(css, '.ring-heading')).toContain('flex: 1 1 4.875rem;');
  });

  it('schede dell’intestazione sul telefono: anche il conteggio può andare a capo', () => {
    expect(bodyOf(phone, '.topbar-tab')).toMatch(/flex-wrap: wrap;[\s\S]*justify-content: center;/);
  });
});
