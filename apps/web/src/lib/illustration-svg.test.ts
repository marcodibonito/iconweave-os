import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readFileSync as readCss } from 'node:fs';
import { ILLUSTRATION_ROLE_PROPERTY, ILLUSTRATION_SOURCE_COLORS } from './illustration-colors';
import { ILLUSTRATION_NAMES } from './illustration-names';
import { parseIllustrationSvg } from './illustration-svg';

// Analizzatore delle illustrazioni del proprietario (public/SVG): il contenuto del file è un dato. Accetta solo il
// formato esatto dei quattro file (svg 512×512, titolo, rettangolo bianco di fondo, tracciati pieni) e rifiuta per
// intero qualsiasi altra cosa.

const SVG_DIR = fileURLToPath(new URL('../../public/SVG/', import.meta.url));
const real = (name: string) => readFileSync(`${SVG_DIR}${name}.svg`, 'utf8');

const OPEN = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" role="img" aria-label="Prova">';
const RECT = '<rect width="512" height="512" fill="#ffffff"/>';
const PATH = '<path fill="#264827" fill-rule="evenodd" d="M10 10 L20 20 C1.5 2e3 -3 4 5,6 Z"/>';
const doc = (body: string, open = OPEN) => `${open}<title>prova</title>${body}</svg>`;

describe('parseIllustrationSvg: file buoni', () => {
  it('accetta il formato minimo e scarta titolo e rettangolo di fondo', () => {
    const result = parseIllustrationSvg(doc(RECT + PATH));
    expect(result).toEqual({ ok: true, shapes: [{ role: 'dark', fillRule: 'evenodd', d: 'M10 10 L20 20 C1.5 2e3 -3 4 5,6 Z' }] });
  });

  it('accetta fill-rule nonzero, assente (vale nonzero), spazi e a capo tra gli elementi e la dichiarazione XML', () => {
    const text = `<?xml version="1.0" encoding="UTF-8"?>\n${OPEN}\n  <path fill="#9CB50F" d="M0 0 L1 1 Z"/>\n  <path fill="#cee192" fill-rule="nonzero" d="M0 0\n L1 1 Z"/>\n</svg>\n`;
    const result = parseIllustrationSvg(text);
    expect(result).toEqual({
      ok: true,
      shapes: [
        { role: 'mid', fillRule: 'nonzero', d: 'M0 0 L1 1 Z' },
        { role: 'light', fillRule: 'nonzero', d: 'M0 0\n L1 1 Z' },
      ],
    });
  });

  it.each(ILLUSTRATION_NAMES)('il file vero %s.svg passa l’analisi', (name) => {
    const result = parseIllustrationSvg(real(name));
    expect(result.ok, JSON.stringify(result.ok ? null : result.reason)).toBe(true);
    if (result.ok) expect(result.shapes.length).toBeGreaterThan(0);
  });

  it('ogni colore dei file veri è nella tabella (salvo il bianco del rettangolo di fondo)', () => {
    const files = readdirSync(SVG_DIR).filter((file) => ILLUSTRATION_NAMES.some((name) => file === `${name}.svg`));
    expect(files).toHaveLength(ILLUSTRATION_NAMES.length);
    for (const file of files) {
      const text = readFileSync(`${SVG_DIR}${file}`, 'utf8');
      const fills = [...text.matchAll(/<path[^>]*?\sfill="([^"]*)"/g)].map((match) => (match[1] ?? '').toLowerCase());
      expect(fills.length, file).toBeGreaterThan(0);
      for (const fill of fills) expect(Object.keys(ILLUSTRATION_SOURCE_COLORS), `${file}: ${fill}`).toContain(fill);
    }
  });
});

describe('tabella colore → ruolo → variabile', () => {
  const css = readCss(new URL('../app/globals.css', import.meta.url), 'utf8');
  const rule = (selector: string) => new RegExp(`\\n${selector.replace('.', '\\.')} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';

  it('ogni colore ha un ruolo e ogni ruolo una proprietà --ill-*', () => {
    for (const role of Object.values(ILLUSTRATION_SOURCE_COLORS)) expect(ILLUSTRATION_ROLE_PROPERTY[role]).toMatch(/^--ill-[a-z]+$/);
    expect(ILLUSTRATION_ROLE_PROPERTY).toEqual({ dark: '--ill-dark', mid: '--ill-mid', light: '--ill-light', cream: '--ill-cream' });
  });

  it('scuri, medi, chiari e crema: i colori sorgente di ciascun ruolo', () => {
    const byRole = (role: string) =>
      Object.entries(ILLUSTRATION_SOURCE_COLORS)
        .filter(([, value]) => value === role)
        .map(([hex]) => hex)
        .sort();
    expect(byRole('dark')).toEqual(['#123518', '#14361a', '#16371d', '#264827']);
    expect(byRole('mid')).toEqual(['#9cb50f', '#a4bb22', '#abbe33']);
    expect(byRole('light')).toEqual(['#cee192', '#e3f0bf', '#e4f2bd']);
    expect(byRole('cream')).toEqual(['#e4d59f']);
  });

  it('il CSS lega i ruoli ai colori del tema: testo, base, tinta forte, ambra tenue; sul riquadro pieno --on-base', () => {
    const base = rule('.illustration');
    expect(base).toContain('--ill-dark: var(--text);');
    expect(base).toContain('--ill-mid: var(--base);');
    expect(base).toContain('--ill-light: var(--tint-strong);');
    expect(base).toContain('--ill-cream: var(--amber-bg);');
    expect(rule('.illustration-on-base')).toContain('--ill-dark: var(--on-base);');
  });

  it('il bianco non è in tabella: vale solo come rettangolo di fondo, scartato', () => {
    expect(Object.keys(ILLUSTRATION_SOURCE_COLORS)).not.toContain('#ffffff');
  });
});

describe('parseIllustrationSvg: file ostili o diversi, rifiutati per intero', () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ['script', doc(`${PATH}<script>alert(1)</script>`)],
    ['style', doc(`<style>path{fill:red}</style>${PATH}`)],
    ['image', doc(`${PATH}<image href="https://esempio.it/x.png" width="10" height="10"/>`)],
    ['use', doc(`${PATH}<use href="#a"/>`)],
    ['foreignObject', doc(`${PATH}<foreignObject width="10" height="10"><p>ciao</p></foreignObject>`)],
    ['a', doc(`<a href="https://esempio.it">${PATH}</a>`)],
    ['g', doc(`<g>${PATH}</g>`)],
    ['onload sul path', doc('<path fill="#264827" d="M0 0 Z" onload="alert(1)"/>')],
    ['onload sullo svg', doc(PATH, OPEN.replace('<svg ', '<svg onload="alert(1)" '))],
    ['href sul path', doc('<path fill="#264827" d="M0 0 Z" href="#x"/>')],
    ['xlink', doc(PATH, OPEN.replace('<svg ', '<svg xmlns:xlink="http://www.w3.org/1999/xlink" '))],
    ['style come attributo', doc('<path fill="#264827" d="M0 0 Z" style="fill:red"/>')],
    ['fill con url()', doc('<path fill="url(#g)" d="M0 0 Z"/>')],
    ['fill a tre cifre', doc('<path fill="#264" d="M0 0 Z"/>')],
    ['colore fuori tabella', doc('<path fill="#ff0000" d="M0 0 Z"/>')],
    ['bianco su un tracciato', doc('<path fill="#ffffff" d="M0 0 Z"/>')],
    ['fill-rule sconosciuto', doc('<path fill="#264827" fill-rule="inherit" d="M0 0 Z"/>')],
    ['d con caratteri non ammessi', doc('<path fill="#264827" d="M0 0 url(x) Z"/>')],
    ['d vuoto', doc('<path fill="#264827" d=""/>')],
    ['d mancante', doc('<path fill="#264827"/>')],
    ['attributo ripetuto', doc('<path fill="#264827" fill="#9cb50f" d="M0 0 Z"/>')],
    ['entità', doc('<path fill="#264827" d="M0 0 &amp; Z"/>')],
    ['entità nel titolo', `${OPEN}<title>&xxe;</title>${PATH}</svg>`],
    ['DOCTYPE', `<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>${doc(PATH)}`],
    ['commento', doc(`<!-- <script>alert(1)</script> -->${PATH}`)],
    ['CDATA', doc(`<![CDATA[x]]>${PATH}`)],
    ['istruzione di elaborazione', doc(`<?xml-stylesheet href="x.css"?>${PATH}`)],
    ['viewBox diverso', doc(PATH, OPEN.replace('0 0 512 512', '0 0 100 100'))],
    ['viewBox mancante', doc(PATH, OPEN.replace(' viewBox="0 0 512 512"', ''))],
    ['namespace diverso', doc(PATH, OPEN.replace('http://www.w3.org/2000/svg', 'http://esempio.it/svg'))],
    ['rettangolo non di fondo', doc(`<rect width="100" height="100" fill="#ffffff"/>${PATH}`)],
    ['rettangolo colorato', doc(`<rect width="512" height="512" fill="#264827"/>${PATH}`)],
    ['rettangolo dopo i tracciati', doc(PATH + RECT)],
    ['due rettangoli', doc(RECT + RECT + PATH)],
    ['nessun tracciato', doc(RECT)],
    ['path con contenuto', doc('<path fill="#264827" d="M0 0 Z"><animate attributeName="d"/></path>')],
    ['testo fuori dagli elementi', doc(`ciao${PATH}`)],
    ['contenuto dopo </svg>', `${doc(PATH)}<script>alert(1)</script>`],
    ['svg non chiuso', `${OPEN}${PATH}`],
    ['secondo svg annidato', doc(`<svg viewBox="0 0 512 512">${PATH}</svg>`)],
    ['virgolette semplici', doc("<path fill='#264827' d='M0 0 Z'/>")],
    ['non è un svg', '<html><body>ciao</body></html>'],
    ['vuoto', ''],
  ];

  it.each(cases)('%s', (_label, text) => {
    expect(parseIllustrationSvg(text).ok).toBe(false);
  });

  it('il motivo è un codice, mai un pezzo del file', () => {
    const result = parseIllustrationSvg(doc('<path fill="#264827" d="M0 0 Z" onload="SEGRETO"/>'));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toMatch(/^[a-z-]+$/);
      expect(JSON.stringify(result)).not.toContain('SEGRETO');
    }
  });

  it('rifiuta un file troppo grande senza analizzarlo', () => {
    const big = doc(`<path fill="#264827" d="M0 0 ${'L1 1 '.repeat(500_000)}Z"/>`);
    expect(parseIllustrationSvg(big)).toEqual({ ok: false, reason: 'too-large' });
  });
});
