import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../app/posta/invio-actions', () => ({ prepareReminders: async () => ({ status: 'idle' }), previewReminder: async () => ({ ok: false, message: '' }) }));

import { BankCoveragePreview, DEMO_CANDIDATES, DEMO_COVERAGE } from '../app/anteprima-stile/bank-coverage-preview';
import { BankCoverageBanner } from './bank-coverage';
import { ReminderPicker } from './payment-reminders';

// Estratti conto vecchi (puntata 104): fascia non bloccante e righe dei solleciti.

describe('fascia degli estratti conto', () => {
  it('nomi, giorni e rimando, senza pulsanti né ruolo d’allarme; un nome con markup resta testo', () => {
    const html = renderToStaticMarkup(<BankCoverageBanner coverage={DEMO_COVERAGE} area="reminders" />);
    expect(html).toContain('Conto principale: movimenti fino al 5 nov 2026, 46 giorni fa; Conto secondario: nessun estratto caricato');
    expect(html).toContain('<a href="/banca/carica">Carica un estratto</a>. Fai partire il file nuovo dall’ultimo giorno già caricato, compreso');
    expect(html).not.toMatch(/PayPal|<(form|button|input)|role="alert"/);
    const hostile = { ...DEMO_COVERAGE, accounts: DEMO_COVERAGE.accounts.map((account) => ({ ...account, name: '<script>x</script>' })) };
    expect(renderToStaticMarkup(<BankCoverageBanner coverage={hostile} area="bank" />)).not.toContain('<script>');
  });

  it('copertura non leggibile ⇒ la pagina resta senza fascia', () => {
    expect(renderToStaticMarkup(<BankCoverageBanner coverage={null} area="bank" />)).toBe('');
  });

  it('è nelle quattro pagine che dipendono dalla banca e nella Home', () => {
    const page = (path: string) => readFileSync(new URL(`../app/${path}`, import.meta.url), 'utf8');
    for (const [path, area] of [['posta/solleciti', 'reminders'], ['bilancio', 'accounts'], ['banca', 'bank'], ['banca/riconciliazione', 'matches']] as const) {
      expect(page(`${path}/page.tsx`), path).toContain(`<BankCoverageBanner coverage={coverage} area="${area}" />`);
    }
    expect(page('banca/carica/page.tsx')).toContain('<BankUploadCoverage coverage={coverage} />');
    expect(page('home-cards.tsx')).toContain('bankCoverageWatch(bankCoverage)');
    expect(page('posta/solleciti/page.tsx')).toContain('data.excluded.matchedAtBankInstallments');
  });
});

describe('elenco dei solleciti', () => {
  it('ogni cliente dice fin dove si vede la banca; l’entrata possibile rimanda alla riconciliazione', () => {
    const html = renderToStaticMarkup(<ReminderPicker candidates={DEMO_CANDIDATES} selectable allowSelectAll />);
    expect(html.match(/La banca si vede fino al/g)).toHaveLength(2);
    expect(html).toContain('non coprono la scadenza del 20 nov 2026');
    expect(html.match(/href="\/banca\/riconciliazione"/g)).toHaveLength(1);
    expect(html).not.toContain('sono troppi');
    expect(renderToStaticMarkup(<BankCoveragePreview />)).toContain('sono troppi');
  });
});
