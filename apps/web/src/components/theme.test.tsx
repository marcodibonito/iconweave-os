import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GOVERNANCE_TABS } from './governance';
import { ThemePreview, ThemeSwatches } from './theme';
import { BLUE_THEME, GREEN_THEME } from '../lib/themes';

const HOSTILE = { ...GREEN_THEME, base: 'red;}</style><script>alert(1)</script>', text: 'url(x)', altro: '#123456' };

describe('campioni e anteprima del tema', () => {
  it('campioni con i nomi in parole e le variabili del tema sul contenitore', () => {
    const html = renderToStaticMarkup(<ThemeSwatches colors={BLUE_THEME} />);
    for (const label of ['Colore principale', 'Tinta', 'Pulsante scuro', 'Testo su fondo']) expect(html).toContain(label);
    expect(html).toContain('--base:#0082e4');
    expect(html).toContain('--link:#0062ad');
  });

  it('valori ostili non arrivano nella pagina', () => {
    for (const html of [renderToStaticMarkup(<ThemeSwatches colors={HOSTILE} />), renderToStaticMarkup(<ThemePreview colors={HOSTILE} />)]) {
      expect(html).not.toContain('script');
      expect(html).not.toContain('url(');
      expect(html).not.toContain('--altro');
      expect(html).not.toMatch(/--base:/);
      expect(html).toContain(`--divider:${GREEN_THEME.divider}`);
    }
  });

  it('anteprima: pulsanti, pillole, scheda, collegamento, campo e fascia', () => {
    const html = renderToStaticMarkup(<ThemePreview colors={GREEN_THEME} />);
    for (const text of ['Primario', 'Secondario', 'Scuro', 'Pagata', 'Scaduta', 'Scheda di esempio', 'collegamento', 'Campo di un modulo']) expect(html).toContain(text);
    expect(html).toContain('theme-preview-band');
  });
});

describe('schede di Impostazioni', () => {
  it('quindici schede: azioni dopo il registro, modelli, tema, gate, deleghe, battito, backup, ripresa e conservazione in fondo', () => {
    expect(GOVERNANCE_TABS).toHaveLength(15);
    expect(GOVERNANCE_TABS[5]).toEqual({ key: 'azioni', href: '/impostazioni/azioni', label: 'Azioni' });
    expect(GOVERNANCE_TABS.at(-8)).toEqual({ key: 'modelli', href: '/impostazioni/modelli', label: 'Modelli' });
    expect(GOVERNANCE_TABS.at(-7)).toEqual({ key: 'tema', href: '/impostazioni/tema', label: 'Tema' });
    expect(GOVERNANCE_TABS.at(-6)).toEqual({ key: 'gate', href: '/impostazioni/gate', label: 'Gate' });
    expect(GOVERNANCE_TABS.at(-5)).toEqual({ key: 'deleghe', href: '/impostazioni/deleghe', label: 'Deleghe' });
    expect(GOVERNANCE_TABS.at(-4)).toEqual({ key: 'battito', href: '/impostazioni/battito', label: 'Battito' });
    expect(GOVERNANCE_TABS.at(-3)).toEqual({ key: 'backup', href: '/impostazioni/backup', label: 'Backup' });
    expect(GOVERNANCE_TABS.at(-2)).toEqual({ key: 'ripresa', href: '/impostazioni/ripresa', label: 'Ripresa' });
    expect(GOVERNANCE_TABS.at(-1)).toEqual({ key: 'conservazione', href: '/impostazioni/conservazione', label: 'Conservazione' });
  });
});
