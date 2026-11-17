import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { config as proxyConfig } from '../proxy';
import { LOGO_ALT, LOGO_HEIGHT, LOGO_SRC, LOGO_WIDTH, SidebarLogo } from './sidebar-logo';

// Logo in cima alla fascia laterale (decisione del proprietario, 16/11/2026): collegamento alla Home con una sola
// etichetta, il testo alternativo; fuori dalla navigazione delle sezioni e dalle sue voci. Sta direttamente sul verde
// della fascia, senza riquadro né fondo, e al passaggio del puntatore cambia solo il puntatore (decisione del
// proprietario, 17/11/2026, dopo aver visto il riquadro --base-strong, che resta solo nella scheda di accesso).
const html = renderToStaticMarkup(<SidebarLogo />);
const shellSource = readFileSync(fileURLToPath(new URL('./shell.tsx', import.meta.url)), 'utf8');
const css = readFileSync(fileURLToPath(new URL('../app/globals.css', import.meta.url)), 'utf8');
const PUBLIC = fileURLToPath(new URL('../../public/', import.meta.url));
const svg = readFileSync(`${PUBLIC}${LOGO_SRC.slice(1)}`, 'utf8');

describe('logo della fascia laterale', () => {
  it('porta alla Home e mostra il logo con il testo alternativo', () => {
    // React aggiunge da sé il preload dell'immagine (nella pagina va nell'intestazione): conta il collegamento.
    expect(html).toContain('<a class="sidebar-logo" href="/"><img ');
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain(`src="${LOGO_SRC}"`);
    expect(LOGO_SRC).toBe('/SVG/logo.svg');
    expect(html).toContain('alt="Iconweave OS"');
    expect(LOGO_ALT).toBe('Iconweave OS');
  });

  it('una sola etichetta: nessun aria-label né title che ripeta il nome', () => {
    expect(html).not.toContain('aria-label');
    expect(html).not.toContain('title=');
  });

  it('proporzioni dichiarate negli attributi', () => {
    expect(LOGO_WIDTH).toBe(40);
    expect(LOGO_HEIGHT).toBe(30);
    expect(html).toContain(`width="${LOGO_WIDTH}"`);
    expect(html).toContain(`height="${LOGO_HEIGHT}"`);
  });

  it('il rapporto dichiarato si scosta da quello del viewBox del file al più dell’1%', () => {
    const viewBox = /<svg\b[^>]*\sviewBox="([^"]+)"/.exec(svg)?.[1] ?? '';
    const [minX, minY, width, height] = viewBox.trim().split(/[\s,]+/).map(Number);
    expect([minX, minY]).toEqual([0, 0]);
    expect(width).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(0);
    const fileRatio = (width ?? 0) / (height ?? 1);
    expect(Math.abs(LOGO_WIDTH / LOGO_HEIGHT / fileRatio - 1)).toBeLessThanOrEqual(0.01);
  });

  it('il file del logo contiene solo grafica: niente script, gestori di eventi, riferimenti esterni o contenuti incorporati', () => {
    expect(svg).toMatch(/^(<\?xml[^>]*\?>\s*)?<svg\b/);
    expect(svg).not.toMatch(/<script/i);
    expect(svg).not.toMatch(/\son[a-z]+\s*=/i);
    expect(svg).not.toMatch(/<foreignObject/i);
    expect(svg).not.toMatch(/<image\b/i);
    expect(svg).not.toMatch(/<!ENTITY|<!DOCTYPE/i);
    expect(svg).not.toMatch(/@import|url\(\s*['"]?(?!#)/i);
    // Gli unici riferimenti ammessi sono interni al file (#…): nessun href o xlink:href verso altri indirizzi.
    const hrefs = [...svg.matchAll(/\b(?:xlink:)?href\s*=\s*["']([^"']*)["']/gi)].map((match) => match[1] ?? '');
    expect(hrefs.filter((value) => !value.startsWith('#'))).toEqual([]);
  });

  it('il percorso usato esiste su disco con la stessa grafia, maiuscole comprese', () => {
    // readdirSync e non existsSync: sul disco di macOS «svg/Logo.SVG» esisterebbe comunque, su Linux no.
    let dir = PUBLIC;
    for (const segment of LOGO_SRC.slice(1).split('/')) {
      expect(readdirSync(dir), `${segment} in ${dir}`).toContain(segment);
      dir = `${dir}${segment}/`;
    }
  });

  it('il logo si vede anche senza sessione: il proxy esclude il suo file e nient’altro di nuovo', () => {
    const [matcher] = proxyConfig.matcher;
    const runs = (path: string) => new RegExp(`^${matcher}$`).test(path);
    expect(runs(LOGO_SRC)).toBe(false);
    // I vecchi PNG di public/illustrazioni sono stati tolti: quella cartella passa dall'accesso come ogni altro indirizzo.
    expect(runs('/illustrazioni/scadenze.png')).toBe(true);
    expect(runs('/illustrazioni-tema/scadenze.0123abcd.svg')).toBe(false);
    expect(runs('/')).toBe(true);
    expect(runs('/clienti')).toBe(true);
    expect(runs('/impostazioni/tema')).toBe(true);
    expect(matcher).not.toContain('logo.png');
  });

  it('il foglio di stile lo mostra largo quanto le voci e lo centra in un bersaglio comodo', () => {
    const logoRule = css.match(/\n\.sidebar-logo \{[^}]*\}/)?.[0] ?? '';
    const imgRule = css.match(/\n\.sidebar-logo img \{[^}]*\}/)?.[0] ?? '';
    expect(imgRule).toContain('width: 3.25rem;');
    expect(imgRule).toContain('max-width: 100%;');
    expect(imgRule).toContain('height: auto;');
    expect(logoRule).toContain('place-items: center;');
    expect(logoRule).toContain('width: 3.25rem;');
    expect(logoRule).toContain('height: 3.25rem;');
  });

  it('nessun riquadro nella fascia: né classe di riquadro né fondo', () => {
    expect(html).not.toContain('logo-backdrop');
    expect(html).not.toContain('auth-logo');
    expect(css).not.toContain('.logo-backdrop');
    const rules = css.match(/\n\.sidebar-logo[^{]*\{[^}]*\}/g) ?? [];
    expect(rules.length).toBeGreaterThanOrEqual(3);
    for (const rule of rules) expect(rule).not.toMatch(/background/);
  });

  it('al passaggio del puntatore cambia solo il puntatore', () => {
    const hover = css.match(/\n\.sidebar-logo:hover \{[^}]*\}/g) ?? [];
    expect(hover).toHaveLength(1);
    const declarations = (hover[0] ?? '').replace(/^[^{]*\{|\}$/g, '').split(';').map((item) => item.trim()).filter(Boolean);
    expect(declarations).toEqual(['cursor: pointer']);
    for (const property of ['background', 'opacity', 'box-shadow', 'transform', 'filter']) expect(hover[0]).not.toContain(property);
    // nessun'altra regola per il logo al passaggio (anche dentro selettori composti o media query)
    expect(css.match(/\.sidebar-logo:hover/g)).toHaveLength(1);
    expect(css).not.toMatch(/\.sidebar-logo[^{,]*:hover\s+img/);
  });

  it('fuoco da tastiera: il contorno comune :focus-visible, nessuna regola propria', () => {
    expect(css).not.toContain('.sidebar-logo:focus');
    expect(css.match(/\n:focus-visible \{[^}]*\}/)?.[0]).toContain('outline: 2px solid var(--focus);');
  });

  it('il guscio lo usa in cima alla fascia, prima del <nav> e fuori da sidebar-list', () => {
    const sidebar = shellSource.indexOf('<div className="sidebar">');
    const logo = shellSource.indexOf('<SidebarLogo />');
    const nav = shellSource.indexOf('<nav className="sidebar-nav"');
    const list = shellSource.indexOf('<ul className="sidebar-list">');
    const listEnd = shellSource.indexOf('</ul>', list);
    expect(sidebar).toBeGreaterThan(-1);
    expect(logo).toBeGreaterThan(sidebar);
    expect(nav).toBeGreaterThan(logo);
    expect(list).toBeGreaterThan(nav);
    expect(shellSource.slice(list, listEnd)).not.toContain('SidebarLogo');
    expect(shellSource.match(/<SidebarLogo \/>/g)).toHaveLength(1);
  });
});
