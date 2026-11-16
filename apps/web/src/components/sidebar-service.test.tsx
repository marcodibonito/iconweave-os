import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SERVICE_ITEM, SidebarService } from './shell';

// Impostazioni in fondo alla fascia laterale (decisione del proprietario, 16/11/2026): fuori dal <nav> delle sezioni e
// dalle sue voci, con l'aspetto delle voci; sul telefono il collegamento resta nell'intestazione, uno solo per volta.
const shellSource = readFileSync(fileURLToPath(new URL('./shell.tsx', import.meta.url)), 'utf8');
const css = readFileSync(fileURLToPath(new URL('../app/globals.css', import.meta.url)), 'utf8');

describe('Impostazioni in fondo alla fascia laterale', () => {
  it('il guscio le mette nella fascia, dopo il <nav> delle sezioni e fuori da sidebar-list', () => {
    const sidebar = shellSource.indexOf('<div className="sidebar">');
    const nav = shellSource.indexOf('<nav className="sidebar-nav"');
    const list = shellSource.indexOf('<ul className="sidebar-list">');
    const listEnd = shellSource.indexOf('</ul>', list);
    const navEnd = shellSource.indexOf('</nav>', nav);
    const service = shellSource.indexOf('<SidebarService ');
    const main = shellSource.indexOf('<div className="shell-main">');
    expect(sidebar).toBeGreaterThan(-1);
    expect(navEnd).toBeGreaterThan(listEnd);
    expect(service).toBeGreaterThan(navEnd);
    expect(service).toBeLessThan(main);
    expect(shellSource.slice(nav, navEnd)).not.toContain('SidebarService');
    expect(shellSource.match(/<SidebarService /g)).toHaveLength(1);
    expect(shellSource).toContain("<SidebarService active={active === 'impostazioni'}");
  });

  it('collegamento con la forma delle voci e aria-current quando la pagina è attiva', () => {
    const html = renderToStaticMarkup(<SidebarService active count={0} />);
    expect(html.startsWith('<div class="sidebar-service"><a ')).toBe(true);
    expect(html).toContain('class="nav-link"');
    expect(html).toContain(`href="${SERVICE_ITEM.href}"`);
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('aria-label="Impostazioni"');
    expect(html).not.toContain('nav-badge');
    expect(renderToStaticMarkup(<SidebarService active={false} count={0} />)).not.toContain('aria-current');
  });

  it('conteggio delle azioni incerte come nell\'intestazione: indicatore nascosto, numero nel nome', () => {
    const html = renderToStaticMarkup(<SidebarService active={false} count={3} />);
    expect(html).toContain('aria-label="Impostazioni: 3 azioni con esito incerto"');
    expect(html).toContain('<span class="nav-badge" aria-hidden="true">3</span>');
    expect(renderToStaticMarkup(<SidebarService active={false} count={1} />)).toContain('Impostazioni: 1 azione con esito incerto');
    expect(renderToStaticMarkup(<SidebarService active={false} count={120} />)).toContain('>99+</span>');
  });

  it('una sola copia visibile: nell\'intestazione solo sotto 760px, nella fascia solo da 760px in su', () => {
    expect(shellSource).toContain('className="topbar-icon topbar-settings"');
    expect(css).toMatch(/\n\.topbar-settings \{ display: none; \}/);
    const phone = css.slice(css.indexOf('@media (max-width: 759px)'));
    expect(phone).toContain('.sidebar-logo, .sidebar-service { display: none; }');
    expect(phone).toContain('.topbar-settings { display: inline-grid; }');
  });

  it('tre zone: menu centrato con i margini automatici, non con justify-content', () => {
    const sidebar = /\n\.sidebar \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(sidebar).toContain('background: var(--base)');
    expect(sidebar).not.toContain('justify-content');
    expect(css).toContain('.sidebar-nav { margin-block: auto; }');
    expect(css).toContain('@media (min-width: 760px) and (max-height: 39em)');
  });

  it('voce attiva: barra --ink sul bordo sinistro della fascia, senza fondo bianco né ombra (16/11/2026)', () => {
    // .nav-link esiste solo nella fascia (voci del menu e Impostazioni): la regola vale per entrambe.
    expect(css).not.toMatch(/\.nav-link\[aria-current='page'\] \{/);
    const bar = /\n\.nav-link\[aria-current='page'\]::before \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(bar).toContain('background: var(--ink)');
    expect(bar).toContain('left: calc((var(--sidebar-width) - 3.25rem) / -2)');
    expect(bar).toContain('border-radius: 0 var(--radius-pill) var(--radius-pill) 0');
    expect(bar).toContain('pointer-events: none');
    const phone = css.slice(css.indexOf('@media (max-width: 759px)'));
    const phoneBar = /\.nav-link\[aria-current='page'\]::before \{([^}]*)\}/.exec(phone)?.[1] ?? '';
    // sul telefono barretta orizzontale in cima alla voce, dentro il suo riquadro, senza uscire verso il bordo della
    // barra in basso; la barra non ha overflow, che la nascondeva, e non taglia conteggi né fuoco
    expect(phoneBar).toContain('top: 0');
    expect(phoneBar).toContain('left: calc(50% - 0.75rem)');
    expect(phoneBar).toContain('width: 1.5rem');
    expect(phoneBar).toContain('transform: none');
    expect(phoneBar).toContain('border-radius: 0 0 var(--radius-pill) var(--radius-pill)');
    const phoneSidebar = /\n {2}\.sidebar \{([^}]*)\}/.exec(phone)?.[1] ?? '';
    expect(phoneSidebar).toContain('position: fixed');
    expect(phoneSidebar).not.toContain('overflow');
  });
});
