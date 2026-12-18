import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_CONNECTIONS } from '../app/anteprima-stile/connections-preview-data';
import { ConnectionBanner, ConnectionList } from './connections';
import { HonestStatus } from './governance';

// Collegamenti da rinnovare (puntata 97): elenco di Impostazioni e fascia delle pagine, senza pulsanti né campi.

describe('collegamenti da rinnovare', () => {
  it('elenco: quelli da rinnovare in cima, con comando, codice e passi; gli altri su una riga', () => {
    const html = renderToStaticMarkup(<ConnectionList connections={DEMO_CONNECTIONS} />);
    const order = ['Calendario delle scadenze', 'Scrittura su Fatture in Cloud', 'Posta in lettura', 'Fatture in Cloud in lettura', 'Invio di email'].map((name) => html.indexOf(`>${name}<`));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(0);
    expect(html.match(/<ol class="conn-steps"/g)).toHaveLength(2);
    expect(html).toContain('<code class="gov-code">pnpm calendar:setup</code>');
    expect(html).toContain('<code class="gov-code">UNAUTHORIZED</code>');
    expect(html).not.toMatch(/<(form|button|input)/);
  });

  it('non leggibile ⇒ detto; dentro «Collegamenti e ciò che manca» solo se c’è il dato', () => {
    expect(renderToStaticMarkup(<ConnectionList connections={null} />)).toContain('non disponibile adesso');
    expect(renderToStaticMarkup(<HonestStatus connections={DEMO_CONNECTIONS} />)).toContain('conn-row-broken');
    expect(renderToStaticMarkup(<HonestStatus />)).not.toContain('conn-list');
  });

  it('fascia: solo i collegamenti della pagina, niente se funzionano o se non si legge', () => {
    const html = renderToStaticMarkup(<ConnectionBanner connections={DEMO_CONNECTIONS} only={['fatture_in_cloud', 'fic_write']} />);
    expect(html).toContain('Scrittura su Fatture in Cloud');
    expect(html).not.toContain('Calendario delle scadenze');
    expect(renderToStaticMarkup(<ConnectionBanner connections={DEMO_CONNECTIONS} only={['mail']} />)).toBe('');
    expect(renderToStaticMarkup(<ConnectionBanner connections={null} only={['calendar']} />)).toBe('');
  });

  it('la fascia è in ogni pagina del servizio e l’ancora degli avvisi in Impostazioni', () => {
    const page = (path: string) => readFileSync(new URL(`../app/${path}/page.tsx`, import.meta.url), 'utf8');
    for (const [path, only] of [
      ['calendario', "['calendar']"],
      ['calendario/sincronizzazioni', "['calendar']"],
      ['posta/letture', "['mail']"],
      ['posta/inviate', "['mail_send']"],
      ['fatture/importazioni', "['fatture_in_cloud', 'fic_write']"],
    ] as const) {
      expect(page(path), path).toContain(`<ConnectionBanner connections={connections} only={${only}} />`);
    }
    expect(page('impostazioni')).toContain('id={CONNECTIONS_ANCHOR}');
  });
});
