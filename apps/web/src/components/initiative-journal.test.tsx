import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_INITIATIVE_COMPLETED,
  DEMO_INITIATIVES,
  DEMO_JOURNAL,
  DEMO_SPENDING_OVER,
} from '../app/anteprima-stile/initiatives-preview-data';
import type { FormState } from '../lib/form-state';
import { InitiativeJournalTable, InitiativeSpendingSummary } from './initiative-journal';
import { JournalEntryForm, ReportCostField } from './initiative-journal-form';
import { InitiativeReport, InitiativeTable } from './initiatives';

// Diario delle iniziative: speso oltre il costo massimo in rosso con la regola di stop come testo, voci a schede con le
// etichette, storni in rosso col meno, spesa stornata segnata col rimando allo storno, «Storna» solo con il diario
// aperto e solo sulle spese non stornate, testi come testo semplice (provati con markup e indirizzi web).

const render = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node).replace(/[  ]/g, ' ');
const noop = async (): Promise<FormState> => ({ status: 'idle', fieldErrors: {} });

describe('diario delle iniziative', () => {
  it('oltre il costo massimo: rosso, quanto oltre e la regola di stop come testo semplice', () => {
    const html = render(<InitiativeSpendingSummary spending={DEMO_SPENDING_OVER} stopRule={DEMO_INITIATIVES[0]?.stopRule ?? null} />);
    expect(html).toContain('1.530,00 €');
    expect(html).toContain('ini-over');
    expect(html).toContain('30,00 € oltre il costo massimo di 1.500,00 €');
    expect(html).toContain('2 spese, 1 stornata');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('href="https://esempio.it');
  });

  it('entro il costo massimo: nessun avviso', () => {
    const html = render(<InitiativeSpendingSummary spending={{ ...DEMO_SPENDING_OVER, spentEur: '100.00', remainingEur: '1400.00', overMaxCost: false }} stopRule="Fermarsi" />);
    expect(html).not.toContain('Oltre il costo massimo');
    expect(html).not.toContain('ini-over');
    expect(html).toContain('1.400,00 €');
  });

  it('voci: etichette, tipi in parole, certezza, storno in rosso col meno, spesa stornata col rimando', () => {
    const html = render(<InitiativeJournalTable items={DEMO_JOURNAL} reverseAction={() => noop} />);
    expect(html).toContain('ui-card-table');
    for (const label of ['Quando', 'Tipo', 'Voce', 'Importo', 'Comandi']) expect(html).toContain(`data-label="${label}"`);
    for (const word of ['Nota', 'Risultato', 'Spesa', 'Storno', 'Inferenza']) expect(html).toContain(word);
    expect(html).toContain('<span class="inv-negative"><span aria-hidden="true">−</span><span class="sr-only">meno </span>120,00 €</span>');
    expect(html).toContain('Stornata');
    const reversal = DEMO_JOURNAL[0];
    expect(html).toContain(`href="#voce-${reversal?.id}"`);
    expect(html).toContain(`id="voce-${reversal?.reversesId}"`);
    // «Storna» solo sulla spesa non stornata
    expect(html.match(/>Storna</g)?.length).toBe(1);
  });

  it('testi, fonti e motivi come testo semplice', () => {
    const html = render(<InitiativeJournalTable items={DEMO_JOURNAL} />);
    expect(html).toContain('&lt;b&gt;non è markup&lt;/b&gt;');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(html).toContain('Fonte: Prova del 13/11 https://esempio.it/misure');
    expect(html).not.toContain('href="https://esempio.it');
    expect(html).not.toMatch(/<(b|script)>/);
  });

  it('diario chiuso: nessun comando', () => {
    const html = render(<InitiativeJournalTable items={DEMO_JOURNAL} />);
    expect(html).not.toContain('data-label="Comandi"');
    expect(html).not.toContain('>Storna<');
  });

  it('diario vuoto: la frase', () => {
    expect(render(<InitiativeJournalTable items={[]} />)).toContain('Nessuna voce nel diario.');
  });

  it('modulo: tipo con nota predefinita, giorno di oggi proposto solo per la spesa', () => {
    const html = render(<JournalEntryForm action={noop} today="2026-11-22" />);
    expect(html).toContain('name="kind"');
    expect(html).toContain('Nota di avanzamento');
    expect(html).toContain('Spesa già sostenuta');
    expect(html).not.toContain('Storno');
    expect(html).toContain('name="text"');
    // la spesa non è scelta all'apertura: i suoi campi non ci sono
    expect(html).not.toContain('name="amountEur"');
    expect(html).not.toContain('name="source"');
  });

  it('costo effettivo del consuntivo: dal diario, avviso solo se diverso', () => {
    const html = render(<ReportCostField spentEur="1530.00" />);
    expect(html).toContain('value="1530.00"');
    expect(html).toContain('Dal diario: 1.530,00 €');
    expect(html).not.toContain('ini-cost-warning');
  });

  it('consuntivo con un costo diverso dal diario: la riga c’è; uguale: no', () => {
    const html = render(<InitiativeReport initiative={DEMO_INITIATIVE_COMPLETED} />);
    expect(html).toContain('Dal diario');
    expect(html).toContain('150,00 € più del totale del diario (1.650,00 €).');
    const same = render(<InitiativeReport initiative={{ ...DEMO_INITIATIVE_COMPLETED, costDifference: { differenceEur: '0.00', matches: true } }} />);
    expect(same).not.toContain('Diverso dal diario');
  });

  it('elenco: colonna «Speso» con «oltre il massimo»', () => {
    const html = render(<InitiativeTable items={DEMO_INITIATIVES} />);
    expect(html).toContain('data-label="Speso"');
    expect(html).toContain('1.530,00 €');
    expect(html).toContain('Oltre il massimo');
  });
});
