import { readFileSync } from 'node:fs';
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
