import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ServiceUnavailableCard } from '../app/service-unavailable';
import { decodeThemeCookie, encodeThemeCookie } from '../lib/theme-cookie';
import { themeOverrides, themeStyleText } from '../lib/theme-style';
import { AuthCard } from './auth-card';
import { LOGO_HEIGHT, LOGO_SRC, LOGO_WIDTH } from './sidebar-logo';

// Scheda delle pagine senza sessione (accesso, «Servizio non raggiungibile», pagina non trovata): tema dal cookie
// `iw_theme` con la stessa funzione della struttura riservata, logo vero su un riquadro che segue il tema.

const css = readFileSync(fileURLToPath(new URL('../app/globals.css', import.meta.url)), 'utf8');
const source = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const card = (theme: Parameters<typeof AuthCard>[0]['theme']) =>
  renderToStaticMarkup(
    <AuthCard subtitle="Accesso" theme={theme}>
      <p>contenuto</p>
    </AuthCard>,
  );

describe('tema della scheda', () => {
  it('senza cookie: nessuno <style>, vale il verde di :root', () => {
    expect(card(null)).not.toContain('<style');
    expect(card(undefined)).not.toContain('<style');
    expect(card({ theme: 'green', customColors: {} })).not.toContain('<style');
  });

  it('Blue dal cookie: lo stesso testo che scriverebbe DashboardShell', () => {
    const theme = decodeThemeCookie(encodeThemeCookie({ theme: 'blue', customColors: {} }));
    const expected = themeStyleText(themeOverrides(theme));
    expect(expected).toContain('--base:#0082e4;');
    expect(expected).toContain('--bg:#cfdeed;');
    expect(card(theme)).toContain(`<style>${expected}</style>`);
  });

  it('personalizzato: solo i colori validi, mai il markup ostile', () => {
    const html = card({ theme: 'custom', customColors: { base: '#123456', text: 'red;}</style><script>alert(1)</script>' } as never });
    expect(html).toContain('<style>html:root{--base:#123456;}</style>');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('alert');
  });

  it('pagina di accesso, «Servizio non raggiungibile» e pagina non trovata leggono il cookie', () => {
    expect(source('../app/login/page.tsx')).toContain('theme={await readThemeCookie()}');
    expect(source('../app/not-found.tsx')).toContain('theme={await readThemeCookie()}');
    expect(source('../app/service-unavailable.tsx')).toContain('theme={await readThemeCookie()}');
    expect(renderToStaticMarkup(<ServiceUnavailableCard retryHref="/" cause="api" theme={{ theme: 'blue', customColors: {} }} />)).toContain('--base:#0082e4;');
  });
});

describe('logo della scheda', () => {
  const html = card(null);

  it('il logo vero, stesso file e stesse misure della fascia; niente più puntini', () => {
    expect(html).toContain(`<span class="auth-logo logo-backdrop"><img src="${LOGO_SRC}" alt="" width="${LOGO_WIDTH}" height="${LOGO_HEIGHT}"`);
    expect(html).not.toContain('<i>');
    expect(html).not.toContain('<i></i>');
    expect(css).not.toMatch(/\.auth-logo i\b/);
  });

  it('decorativo (alt vuoto): il nome «Iconweave OS» è già scritto nel titolo accanto', () => {
    expect(html).toContain('<h1 class="auth-title">Iconweave OS</h1>');
    expect(html.match(/Iconweave OS/g)).toHaveLength(1);
  });

  it('riquadro arrotondato --base-strong (segue il tema, regola comune con la fascia), immagine centrata e proporzionata', () => {
    const shared = css.match(/\n\.logo-backdrop \{[^}]*\}/)?.[0] ?? '';
    const box = css.match(/\.auth-logo \{[^}]*\}/)?.[0] ?? '';
    const img = css.match(/\.auth-logo img \{[^}]*\}/)?.[0] ?? '';
    expect(shared).toContain('background: var(--base-strong);');
    expect(shared).toContain('border-radius: var(--radius-md);');
    expect(shared).toContain('place-items: center;');
    expect(box).toContain('width: 3.25rem;');
    expect(box).toContain('height: 3.25rem;');
    expect(img).toContain('width: 2.25rem;');
    expect(img).toContain('height: auto;');
  });
});

describe('sfondo e colori delle regole .auth-*', () => {
  it('la pagina usa --bg come fondo (body) e le regole .auth-* solo variabili', () => {
    const body = /\nbody \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(body).toContain('background: var(--bg);');
    const auth = [...css.matchAll(/\n\s*\.auth[a-z-]*[^{]*\{[^}]*\}/g)].map((match) => match[0]).join('\n');
    expect(auth).toContain('.auth-card');
    expect(auth.match(/#[0-9a-f]{3,8}\b|rgba?\(/gi) ?? []).toEqual([]);
  });
});
