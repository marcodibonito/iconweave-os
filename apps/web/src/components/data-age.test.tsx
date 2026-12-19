import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_CONNECTIONS } from '../app/anteprima-stile/connections-preview-data';
import { DataAgeBanner } from './data-age';

// Fascia dei dati letti da tempo (puntata 101): avviso non bloccante, nelle pagine che mostrano dati importati.

describe('fascia dei dati letti da tempo', () => {
  it('testo e rimando, senza pulsanti né ruolo d’allarme', () => {
    const html = renderToStaticMarkup(<DataAgeBanner connections={DEMO_CONNECTIONS} area="reminders" />);
    expect(html).toContain('<strong>Fatture lette l’ultima volta il 9 dic 2026, 6 giorni fa</strong>: alcuni clienti potrebbero aver già pagato.');
    expect(html).toContain('<a href="/fatture/importazioni">Apri le importazioni</a>');
    expect(html).not.toMatch(/<(form|button|input)|role="alert"/);
  });

  it('età non leggibile ⇒ la pagina resta senza fascia', () => {
    expect(renderToStaticMarkup(<DataAgeBanner connections={null} area="invoices" />)).toBe('');
  });

  it('calendario da rinnovare ⇒ resta la sola fascia del collegamento', () => {
    expect(renderToStaticMarkup(<DataAgeBanner connections={DEMO_CONNECTIONS} area="calendar" renewalShown />)).toBe('');
  });

  it('è nelle pagine che dipendono da una lettura; le pagine delle letture spiegano il recupero', () => {
    const page = (path: string) => readFileSync(new URL(`../app/${path}/page.tsx`, import.meta.url), 'utf8');
    for (const [path, props] of [
      ['fatture', 'area="invoices"'],
      ['amministrazione', 'area="dashboard"'],
      ['bilancio', 'area="accounts"'],
      ['posta/solleciti', 'area="reminders"'],
      ['posta', 'area="mail"'],
      ['calendario', 'area="calendar" renewalShown'],
    ] as const) {
      expect(page(path), path).toContain(`<DataAgeBanner connections={connections} ${props} />`);
    }
    for (const path of ['fatture/importazioni', 'posta/letture', 'calendario/sincronizzazioni']) expect(page(path), path).toContain('{MISSED_READ_NOTE}');
    expect(page('posta/solleciti')).toContain('dataWarning={reminderAgeWarning(connections)}');
  });
});
