import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Nessuno scorrimento orizzontale a 320 px (17/11/2026): la colonna dei moduli cede, i pulsanti delle file di comandi
// vanno a capo e le griglie automatiche non impongono un minimo fisso più largo dello schermo.
const css = readFileSync(fileURLToPath(new URL('./globals.css', import.meta.url)), 'utf8');
// Senza commenti, così il testo che spiega una regola non viene letto come regola
const code = css.replace(/\/\*[\s\S]*?\*\//g, '');

const rule = (selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(code)?.[1] ?? '';
};

/** Selettore della regola che contiene la posizione `at` del foglio. */
function selectorAt(at: number): string {
  const open = code.lastIndexOf('{', at);
  const before = Math.max(code.lastIndexOf('}', open), code.lastIndexOf(';', open));
  return code.slice(before + 1, open).trim();
}

describe('moduli a 320 px', () => {
  it('la colonna del modulo cede: minmax(0, 1fr), non la colonna implicita che prende il minimo del contenuto', () => {
    expect(rule('.ui-form')).toContain('grid-template-columns: minmax(0, 1fr)');
  });

  it('la fila dei comandi va a capo tra un pulsante e l\'altro', () => {
    expect(rule('.ui-form-actions')).toContain('flex-wrap: wrap');
  });

  it('un pulsante della fila non supera la fila e la sua etichetta può andare a capo', () => {
    const button = rule(':is(.ui-form-actions, .ui-dialog-actions, .ui-button-row) > .ui-button');
    expect(button).toContain('max-width: 100%');
    expect(button).toContain('white-space: normal');
    expect(button).toContain('text-align: center');
  });
});

// Griglie automatiche con un minimo fisso: ammesse solo se il minimo sta comunque nello spazio del telefono (320 px
// meno margini e imbottitura della scheda, circa 250 px, con il carattere di base di 13,6 px). Ogni altra va scritta
// minmax(min(100%, X), 1fr), che cede sotto X e non cambia nulla sopra.
const FIXED_MINIMUM_ALLOWED: Record<string, string> = {
  '.gov-filters': '11rem (circa 150 px) entra sempre nella scheda a 320 px',
  '.inv-counts': '9.5rem (circa 130 px) entra sempre nella scheda a 320 px',
};

describe('griglie automatiche (auto-fit, auto-fill)', () => {
  const found = [...code.matchAll(/repeat\(\s*auto-(?:fit|fill)\s*,\s*minmax\(\s*([^,]+?)\s*,/g)];

  it('le trova nel foglio (la ricerca non è rotta)', () => {
    expect(found.length).toBeGreaterThan(0);
  });

  it('il minimo è 0, min(100%, …) oppure un\'eccezione motivata', () => {
    const offending = found
      .filter((match) => {
        const minimum = match[1] ?? '';
        return minimum !== '0' && !minimum.startsWith('min(100%');
      })
      .map((match) => selectorAt(match.index))
      .filter((selector) => !(selector in FIXED_MINIMUM_ALLOWED));
    expect(offending).toEqual([]);
  });

  it('ogni eccezione esiste ancora nel foglio con un minimo fisso', () => {
    const fixed = new Set(
      found
        .filter((match) => (match[1] ?? '') !== '0' && !(match[1] ?? '').startsWith('min(100%'))
        .map((match) => selectorAt(match.index)),
    );
    for (const selector of Object.keys(FIXED_MINIMUM_ALLOWED)) expect(fixed).toContain(selector);
  });
});

// Giorni dei calendari a griglia a 320 px (17/11/2026): vista del mese di /calendario (.calv-day), mese (.cal-day) e
// settimana (.week-num) della Home. Il cerchio non supera mai la cella: nessun minimo o larghezza fissa che non cede,
// cerchio largo min(…, 100%) e alto quanto largo; il giorno collegato copre la cella ed è alto almeno 40 px.
describe('calendari a griglia a 320 px', () => {
  const rules = [...code.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selectors: (match[1] ?? '').split(',').map((selector) => selector.trim()),
    body: match[2] ?? '',
  }));
  /** Regole che si applicano al giorno stesso (non ai suoi ::before e ::after). */
  const dayRules = (day: RegExp) => rules.filter((rule) => rule.selectors.some((selector) => day.test(selector) && !selector.includes('::')));
  const sizeOf = (body: string, property: string) => new RegExp(`(?:^|;|\\s)${property}:\\s*([^;]+);`).exec(body)?.[1]?.trim();

  it('.calv-day non ha un min-width fisso: 0 o min(…, 100%)', () => {
    const found = dayRules(/\.calv-day$/).map((rule) => sizeOf(rule.body, 'min-width')).filter((value) => value !== undefined);
    expect(found.length).toBeGreaterThan(0);
    for (const value of found) expect(value === '0' || /^min\(.+,\s*100%\)$/.test(value ?? '')).toBe(true);
  });

  it('nessuna larghezza fissa sui giorni collegati della Home (prima 40 px, più della cella a 320 px)', () => {
    for (const rule of dayRules(/^a\.(?:cal-day|week-num)$/)) {
      const width = sizeOf(rule.body, 'width');
      if (width !== undefined) expect(width).toBe('100%');
    }
  });

  it('sul telefono il giorno è largo quanto la cella e alto almeno 40 px; il cerchio è min(…, 100%) e rotondo', () => {
    const day = rules.find((rule) => ['.calv-day', 'a.cal-day', 'a.week-num'].every((selector) => rule.selectors.includes(selector)) && !rule.selectors.some((selector) => selector.includes('::')));
    expect(day?.body).toContain('width: 100%');
    expect(day?.body).toContain('min-width: 0');
    expect(day?.body).toContain('height: max(2.5rem, 40px)');
    const circle = rules.find((rule) => ['.calv-day::before', 'a.cal-day::before', 'a.week-num::before'].every((selector) => rule.selectors.includes(selector)));
    expect(circle?.body).toMatch(/width:\s*min\(var\(--day-circle\),\s*100%\)/);
    expect(circle?.body).toContain('aspect-ratio: 1');
    expect(circle?.body).toContain('border-radius: 50%');
  });

  it('l\'eccezione ai bersagli di 40 px è scritta nel foglio di stile e nella guida dello stile', () => {
    expect(css).toContain('Eccezione dichiarata alla regola dei bersagli di almeno 40 px');
    const guide = readFileSync(fileURLToPath(new URL('../../../../docs/design/stile-dashboard.md', import.meta.url)), 'utf8');
    expect(guide).toContain('Eccezione dichiarata: giorni dei calendari a griglia');
  });
});

// Etichette dei rapporti con testo lungo e variabile («Errori gravi: …», 21/11/2026): a 375 px la pagina diventava
// larga 634 px. Vanno a capo solo dentro i rapporti; le altre etichette restano su una riga.
describe('etichette lunghe dei rapporti', () => {
  it('dentro .report-level vanno a capo tra le parole e non superano la riga', () => {
    const pill = rule('.report-level .ui-pill');
    expect(pill).toContain('white-space: normal');
    expect(pill).toContain('max-width: 100%');
    expect(pill).toContain('min-width: 0');
    expect(pill).not.toMatch(/word-break|overflow-wrap: anywhere/);
  });

  it('la regola comune delle etichette resta su una riga', () => {
    expect(rule('.ui-pill')).toContain('white-space: nowrap');
  });

  it('nessun\'altra regola cambia il nowrap delle etichette in generale', () => {
    const offending = [...code.matchAll(/white-space:\s*normal/g)]
      .map((match) => selectorAt(match.index ?? 0))
      .filter((selector) => /\.ui-pill\b/.test(selector) && selector !== '.report-level .ui-pill' && selector !== '.ui-collapsible-status .ui-pill' && selector !== '.interrupted-table .ui-pill' && selector !== '.go-no-go-table .ui-pill' && selector !== '.calls-table .ui-pill' && selector !== '.gate-guide .ui-pill' && selector !== '.team-chart .ui-pill' && selector !== '.expense-signal .ui-pill' && !selector.startsWith('.delegation-table .ui-pill, '));
    expect(offending).toEqual([]);
  });

  it('dossier del Go/No-Go: le etichette delle tabelle vanno a capo tra le parole (a 375 px non escono)', () => {
    expect(rule('.go-no-go-table .ui-pill')).toContain('white-space: normal');
  });

  it('squadra (puntata 89): le etichette delle schede degli agenti vanno a capo e le griglie cedono (a 375 px nulla scorre di lato)', () => {
    expect(rule('.team-chart .ui-pill')).toContain('white-space: normal');
    expect(rule('.team-agent')).toContain('min-width: 0');
    expect(code).toContain('minmax(min(100%, 17rem), 1fr)');
    expect(code).toMatch(/@container team \(min-width: 70rem\)/);
  });

  it('guida al verbale (puntata 83): etichette, nomi dei file e comandi vanno a capo (a 375 px nulla scorre di lato)', () => {
    expect(rule('.gate-guide .ui-pill')).toContain('white-space: normal');
    expect(rule('.gate-guide-code')).toContain('overflow-wrap: anywhere');
    expect(rule('.gate-guide-item')).toContain('min-width: 0');
    expect(rule('.gate-guide-decisions')).toContain('minmax(min(100%, 18rem), 1fr)');
  });
});

// Schede comprimibili di `/rapporti` (22/11/2026): a 375 px la riga chiusa con titolo ed etichette non supera lo schermo.
describe('scheda comprimibile a 375 px', () => {
  it('la riga chiusa va a capo: titolo che cede e si spezza, etichette su più righe', () => {
    const summary = rule('.ui-collapsible-sum');
    expect(summary).toContain('flex-wrap: wrap');
    expect(summary).toContain('min-width: 0');
    expect(summary).toContain('list-style: none');
    expect(summary).toContain('cursor: pointer');
    const title = rule('.ui-collapsible-title');
    expect(title).toContain('min-width: 0');
    expect(title).toContain('overflow-wrap: anywhere');
    const status = rule('.ui-collapsible-status');
    expect(status).toContain('flex-wrap: wrap');
    expect(status).toContain('max-width: 100%');
    expect(status).toContain('min-width: 0');
  });

  it('le etichette dello stato vanno a capo tra le parole e non superano la riga', () => {
    const pill = rule('.ui-collapsible-status .ui-pill');
    expect(pill).toContain('white-space: normal');
    expect(pill).toContain('max-width: 100%');
    expect(pill).toContain('min-width: 0');
  });

  it('resta una scheda bianca: il riquadro è .ui-card, il contenuto ha la sua imbottitura', () => {
    expect(rule('.ui-collapsible-card')).toContain('padding: 0');
    expect(rule('.ui-collapsible-body')).toContain('padding: var(--card-padding)');
    expect(rule('.ui-collapsible-body')).toContain('min-width: 0');
    expect(rule('.ui-collapsible-card[open] > .ui-collapsible-sum .ui-collapsible-arrow')).toContain('rotate(90deg)');
  });
});

// Pallino delle versioni (21/11/2026): non più un `top` fisso sulla scheda, ma un elemento della riga di testa centrato
// sulla prima riga, che porta l'importo grande.
describe('pallino delle versioni', () => {
  it('la scheda non ha più un pallino posizionato con top fisso', () => {
    expect(rule('.ui-version::before')).toBe('');
    expect(rule('.ui-version')).not.toContain('position: relative');
  });

  it('il pallino è nella riga di testa, centrato sulla prima riga e senza testo', () => {
    const dot = rule('.ui-version-head::before');
    expect(dot).toContain("content: ''");
    expect(dot).toContain('align-self: center');
    expect(dot).toContain('flex: none');
    expect(dot).toContain('border-radius: 50%');
    expect(dot).toContain('background: var(--text-3)');
    expect(rule('.ui-version-latest .ui-version-head::before')).toContain('background: var(--base-strong)');
  });

  it('i margini lo portano nell\'imbottitura sinistra e la sua larghezza esterna con il gap è zero', () => {
    const dot = rule('.ui-version-head::before');
    expect(dot).toMatch(
      /margin-inline: calc\(var\(--version-dot-left\) - var\(--space-6\)\)\s+calc\(var\(--space-6\) - var\(--version-dot-left\) - var\(--version-dot-size\) - var\(--space-3\)\)/,
    );
    expect(rule('.ui-version')).toContain('var(--space-6)');
    expect(rule('.ui-version-head')).toContain('gap: var(--space-2) var(--space-3)');
  });
});

describe('diario delle iniziative a 375 px', () => {
  it('testi delle voci e regola di stop vanno a capo anche su parole lunghe e indirizzi', () => {
    expect(rule('.ini-journal-text')).toContain('overflow-wrap: anywhere');
    expect(rule('.ini-stop-rule')).toContain('overflow-wrap: anywhere');
  });

  it('le voci stanno in una tabella che passa a schede (`.ui-card-table`)', () => {
    const source = readFileSync(fileURLToPath(new URL('../components/initiative-journal.tsx', import.meta.url)), 'utf8');
    expect(source).toContain('className="ui-table-wrap ui-card-table"');
    expect(rule('.ui-card-table')).toContain('container: card-table / inline-size');
  });
});

// 22/11/2026: `--card-padding` vale due misure («1.5rem 1.625rem»). Messa dentro un `padding` con altri valori
// (`0 var(--card-padding) var(--card-padding)`) dà più di quattro misure: la dichiarazione non è valida e il browser la
// scarta, lasciando il contenuto attaccato al bordo (visto sul corpo delle schede comprimibili).
describe('variabile --card-padding', () => {
  it('compare in `padding` sempre da sola, mai insieme ad altre misure', () => {
    const uses = [...code.matchAll(/padding\s*:\s*([^;}]*var\(--card-padding\)[^;}]*)/g)].map((match) => match[1]?.trim());
    expect(uses.length).toBeGreaterThan(0);
    for (const value of uses) expect(value).toBe('var(--card-padding)');
  });

  it('il corpo della scheda comprimibile ha il margine interno della scheda, senza quello in alto', () => {
    const body = rule('.ui-collapsible-body');
    expect(body).toContain('padding: var(--card-padding)');
    expect(body).toContain('padding-top: 0');
  });
});

// Forma a schede delle tabelle (puntata 59): l'etichetta `data-label` di una cella numerica eredita `white-space:
// nowrap` da `.ui-table .ui-num`; più larga della prima colonna della griglia finiva sopra il valore. L'etichetta va a
// capo tra le parole, il numero resta su una riga.
describe('etichette delle celle nella forma a schede', () => {
  it('ogni etichetta `attr(data-label)` va a capo tra le parole', () => {
    const labels = [...code.matchAll(/content:\s*attr\(data-label\)/g)].map((m) => selectorAt(m.index));
    expect(labels).toEqual(
      expect.arrayContaining(['.inv-table .ui-table td::before', '.ui-card-table .ui-table td::before', '.ui-table td::before']),
    );
    for (const selector of labels) expect(rule(selector), selector).toContain('white-space: normal');
  });

  it('il valore numerico resta su una riga', () => {
    expect(rule('.ui-table .ui-num')).toContain('white-space: nowrap');
  });
});

// Bilancio gestionale a 375 px (Prompt 2 della puntata 60): le sei sezioni sono schede comprimibili (regole della scheda
// comprimibile qui sopra); anno, rimandi e «Scarica il CSV» stanno fuori dalle schede e vanno a capo.
describe('bilancio gestionale a 375 px', () => {
  it('la fila dell’anno e del CSV va a capo; le etichette dello stato in breve vanno a capo tra le parole', () => {
    expect(rule('.mgmt-actions')).toContain('flex-wrap: wrap');
    expect(rule('.ui-collapsible-status .ui-pill')).toContain('white-space: normal');
  });
});

// Elenco dei compiti (puntata 62): a 1024 px di finestra il riquadro misura circa 791 px, sopra 56rem; con otto colonne
// la tabella scorreva di lato. Sei colonne (origine e battito sotto la cella) e forma a schede fino a 72rem di riquadro.
describe('elenco dei compiti senza scorrimento laterale', () => {
  const source = readFileSync(fileURLToPath(new URL('../components/agent-tasks.tsx', import.meta.url)), 'utf8');
  const table = source.slice(source.indexOf('export function AgentTaskTable'), source.indexOf('export function AgentTaskContent'));

  it('la tabella ha la classe modificatrice e al più sei colonne', () => {
    expect(table).toContain('className="ui-table-wrap ui-card-table task-table"');
    expect([...table.matchAll(/<th scope="col"/g)]).toHaveLength(6);
  });

  it('la forma a schede vale fino a 72rem di riquadro, con le regole della forma comune', () => {
    const at = code.indexOf('@container card-table (max-width: 72rem)');
    expect(at).toBeGreaterThan(-1);
    const block = code.slice(at, code.indexOf('\n}\n', at));
    expect(block).toContain('.ui-card-table.task-table .ui-table thead { display: none; }');
    expect(block).toContain('.ui-card-table.task-table .ui-table td::before { content: attr(data-label)');
    expect(block).toContain('.ui-card-table.task-table .ui-table td > .ui-cell-detail { grid-column: 2; margin-top: 0; }');
    // Più spazio fra una cella e l'altra che fra il valore e il suo dettaglio.
    expect(block).toContain('.ui-card-table.task-table .ui-table td:is(:first-child, :not(:first-child)) { padding: 6px 0;');
    expect(block).toMatch(/\.ui-card-table\.task-table \.ui-table td \{[^}]*column-gap: var\(--space-3\); row-gap: 2px;/);
    expect(rule('.ui-card-table.task-table .ui-table td::before')).toContain('white-space: normal');
  });

  it('nella stima del battito il testo «non calcolabile» non è una cella numerica (va a capo)', () => {
    expect(source).toContain("className={task.maxCostEur === null ? undefined : 'ui-num'}");
  });
});

// Lavoro interrotto (puntata 65): con il riquadro largo 791 px la tabella era di 806 px e scorreva di lato. Quattro
// colonne (chi riprende ed effetto come dettagli sotto «Che cosa») e forma a schede fino a 72rem di riquadro.
describe('lavoro interrotto senza scorrimento laterale', () => {
  const source = readFileSync(fileURLToPath(new URL('../components/interrupted-work.tsx', import.meta.url)), 'utf8');
  const table = source.slice(source.indexOf('export function InterruptedWorkTable'), source.indexOf('export function InterruptedWorkCounts'));

  it('la tabella ha la classe modificatrice e quattro colonne; chi riprende ed effetto sono dettagli', () => {
    expect(table).toContain('className="ui-table-wrap ui-card-table interrupted-table"');
    expect([...table.matchAll(/<th scope="col"/g)]).toHaveLength(4);
    expect(table).toContain('<span className="ui-cell-detail">Chi lo riprende:');
    expect(table).toContain('Effetto possibile: <Pill');
  });

  it('la forma a schede vale fino a 72rem di riquadro, con le regole della tabella dei compiti', () => {
    const at = code.indexOf('.ui-card-table.interrupted-table .ui-table thead { display: none; }');
    expect(at).toBeGreaterThan(-1);
    const open = code.lastIndexOf('@container card-table (max-width: 72rem)', at);
    expect(open).toBeGreaterThan(-1);
    const block = code.slice(open, code.indexOf('\n}\n', at));
    expect(block).toContain('.ui-card-table.interrupted-table .ui-table td::before { content: attr(data-label)');
    expect(block).toContain('.ui-card-table.interrupted-table .ui-table td > .ui-cell-detail { grid-column: 2; margin-top: 0; }');
    expect(block).toMatch(/\.ui-card-table\.interrupted-table \.ui-table td \{[^}]*column-gap: var\(--space-3\); row-gap: 2px;/);
    expect(rule('.ui-card-table.interrupted-table .ui-table td::before')).toContain('white-space: normal');
  });

  it('a 375 px le etichette della tabella vanno a capo tra le parole e non superano la riga', () => {
    const pill = rule('.interrupted-table .ui-pill');
    expect(pill).toContain('white-space: normal');
    expect(pill).toContain('max-width: 100%');
    expect(pill).toContain('min-width: 0');
    expect(pill).not.toMatch(/word-break|overflow-wrap: anywhere/);
  });
});

// Deleghe (puntata 80): etichette lunghe (date dei verbali, motivi) e usi a schede fino a 72rem di riquadro.
describe('deleghe a 375 px', () => {
  it('le etichette vanno a capo tra le parole, anche quelle nuove dell’elenco dei compiti', () => {
    const at = code.indexOf('.delegation-table .ui-pill, ');
    const pill = code.slice(at, code.indexOf('}', at));
    for (const part of ['.delegation-grade .ui-pill', '.delegation-gates .ui-pill', '.delegation-state .ui-pill', '.task-table .ui-cell-detail .ui-pill', 'white-space: normal', 'max-width: 100%', 'min-width: 0']) {
      expect(pill).toContain(part);
    }
    expect(pill).not.toMatch(/word-break|overflow-wrap: anywhere/);
  });

  it('gli usi diventano schede con le etichette e le righe dei gate vanno a capo', () => {
    const at = code.indexOf('.ui-card-table.delegation-table .ui-table thead { display: none; }');
    expect(at).toBeGreaterThan(-1);
    const open = code.lastIndexOf('@container card-table', at);
    expect(code.slice(open, at)).toContain('(max-width: 72rem)');
    expect(rule('.ui-card-table.delegation-table .ui-table td::before')).toContain('white-space: normal');
    const row = code.indexOf('.delegation-gates li, .delegation-state {');
    expect(code.slice(row, code.indexOf('}', row))).toContain('flex-wrap: wrap');
  });
});

// Registro delle chiamate ai modelli (puntata 76): otto colonne con «Attribuita a»; forma a schede fino a 72rem di
// riquadro, così a 375 px e nel riquadro di una finestra da 1024 px non scorre di lato.
describe('registro delle chiamate senza scorrimento laterale', () => {
  const source = readFileSync(fileURLToPath(new URL('../components/models.tsx', import.meta.url)), 'utf8');
  const table = source.slice(source.indexOf('export function ModelCallsTable'), source.indexOf('// ——— Collegamenti ———'));

  it('la tabella usa la classe a schede con il modificatore e ha la colonna «Attribuita a»', () => {
    expect(table).toContain('wrapClassName="ui-card-table calls-table"');
    expect(table).toContain("header: 'Attribuita a'");
    expect(table).toContain('calls-row-unattributed');
  });

  it('la forma a schede vale fino a 72rem di riquadro, prima colonna compresa', () => {
    const at = code.indexOf('.ui-card-table.calls-table .ui-table thead { display: none; }');
    expect(at).toBeGreaterThan(-1);
    const open = code.lastIndexOf('@container card-table (max-width: 72rem)', at);
    expect(open).toBeGreaterThan(-1);
    const block = code.slice(open, code.indexOf('\n}\n', at));
    expect(block).toContain('.ui-card-table.calls-table .ui-table th, .ui-card-table.calls-table .ui-table td { display: block; }');
    expect(block).toContain('.ui-card-table.calls-table .ui-table td::before { content: attr(data-label)');
    expect(rule('.ui-card-table.calls-table .ui-table td::before')).toContain('white-space: normal');
  });

  it('a 375 px le etichette vanno a capo tra le parole', () => {
    const pill = rule('.calls-table .ui-pill');
    expect(pill).toContain('white-space: normal');
    expect(pill).toContain('max-width: 100%');
    expect(pill).not.toMatch(/word-break|overflow-wrap: anywhere/);
  });
});

// Confini dei permessi (puntata 78): a 375 px i segni della riga chiusa vanno a capo tra un segno e l'altro, la
// spiegazione dentro il permesso va a capo e non supera la scheda.
describe('permessi senza confini a 375 px', () => {
  it('i segni nella riga chiusa vanno a capo e non superano la riga', () => {
    const pills = rule('.gov-cap-pills');
    expect(pills).toContain('flex-wrap: wrap');
    expect(pills).toContain('max-width: 100%');
    expect(pills).toContain('min-width: 0');
  });

  it('la spiegazione va a capo dentro la scheda', () => {
    const note = rule('.gov-cap-access');
    expect(note).toContain('min-width: 0');
    expect(note).toContain('overflow-wrap: anywhere');
    expect(note).not.toMatch(/white-space: nowrap|(^|\s)width:|min-width: [1-9]/);
  });
});

// Riscontro dell'audit (puntata 79): tabelle a schede come il registro delle chiamate; i percorsi lunghi vanno a capo.
describe('riscontro dell’audit a 375 px', () => {
  it('percorsi e tabelle non allargano la scheda', () => {
    expect(rule('.claims-table .ui-table td .report-plain')).toContain('overflow-wrap: anywhere');
    expect(rule('.claims-table .ui-table td .report-plain')).toContain('min-width: 0');
    expect(rule('.claim-review, .claims-table')).toContain('min-width: 0');
  });
});
