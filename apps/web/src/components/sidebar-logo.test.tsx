import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LOGO_ALT, LOGO_SRC, SidebarLogo } from './sidebar-logo';

// Logo in cima alla fascia laterale (decisione del proprietario, 16/11/2026): collegamento alla Home con una sola
// etichetta, il testo alternativo; fuori dalla navigazione delle sezioni e dalle sue voci.
const html = renderToStaticMarkup(<SidebarLogo />);
const shellSource = readFileSync(fileURLToPath(new URL('./shell.tsx', import.meta.url)), 'utf8');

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
    expect(html).toContain('width="60"');
    expect(html).toContain('height="54"');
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
