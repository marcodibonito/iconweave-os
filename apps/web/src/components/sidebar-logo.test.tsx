import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LOGO_ALT, LOGO_HEIGHT, LOGO_SRC, LOGO_WIDTH, SidebarLogo } from './sidebar-logo';

// Logo in cima alla fascia laterale (decisione del proprietario, 16/11/2026): collegamento alla Home con una sola
// etichetta, il testo alternativo; fuori dalla navigazione delle sezioni e dalle sue voci.
const html = renderToStaticMarkup(<SidebarLogo />);
const shellSource = readFileSync(fileURLToPath(new URL('./shell.tsx', import.meta.url)), 'utf8');
const css = readFileSync(fileURLToPath(new URL('../app/globals.css', import.meta.url)), 'utf8');

describe('logo della fascia laterale', () => {
  it('porta alla Home e mostra il logo con il testo alternativo', () => {
    // React aggiunge da sé il preload dell'immagine (nella pagina va nell'intestazione): conta il collegamento.
    expect(html).toContain('<a class="sidebar-logo" href="/"><img ');
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain(`src="${LOGO_SRC}"`);
    expect(LOGO_SRC).toBe('/logo.png');
    expect(html).toContain('alt="Iconweave OS"');
    expect(LOGO_ALT).toBe('Iconweave OS');
  });

  it('una sola etichetta: nessun aria-label né title che ripeta il nome', () => {
    expect(html).not.toContain('aria-label');
    expect(html).not.toContain('title=');
  });

  it('misure naturali dichiarate, proporzioni del file', () => {
    expect(LOGO_WIDTH).toBe(41);
    expect(LOGO_HEIGHT).toBe(31);
    expect(html).toContain(`width="${LOGO_WIDTH}"`);
    expect(html).toContain(`height="${LOGO_HEIGHT}"`);
  });

  it('le misure dichiarate coincidono con quelle scritte nel file PNG', () => {
    // Intestazione PNG: 8 byte di firma, poi il blocco IHDR (lunghezza, tipo «IHDR»), larghezza nei byte 16–19 e
    // altezza nei byte 20–23, interi a 32 bit big-endian.
    const png = readFileSync(fileURLToPath(new URL('../../public/logo.png', import.meta.url)));
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(png.toString('ascii', 12, 16)).toBe('IHDR');
    expect(png.readUInt32BE(16)).toBe(LOGO_WIDTH);
    expect(png.readUInt32BE(20)).toBe(LOGO_HEIGHT);
  });

  it('il foglio di stile non lo mostra mai più grande della misura naturale e lo centra in un bersaglio comodo', () => {
    const logoRule = css.match(/\.sidebar-logo \{[^}]*\}/)?.[0] ?? '';
    const imgRule = css.match(/\.sidebar-logo img \{[^}]*\}/)?.[0] ?? '';
    expect(imgRule).toContain(`width: ${LOGO_WIDTH}px;`);
    expect(imgRule).toContain('max-width: 100%;');
    expect(imgRule).toContain('height: auto;');
    expect(logoRule).toContain('place-items: center;');
    expect(logoRule).toContain('width: 3.25rem;');
    expect(logoRule).toContain('height: 3.25rem;');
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
