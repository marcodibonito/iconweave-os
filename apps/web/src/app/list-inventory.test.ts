import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Inventario degli elenchi a pagine, letto dai sorgenti delle pagine: ogni pagina con la paginazione usa la regola
// comune (`listPagination` di lib/list-params, che porta la scelta degli elementi per pagina), nessuna costruisce
// `limit`/`offset` a mano, e i moduli di ricerca e di filtro conservano la scelta (`keepFields`). Un elenco a pagine
// nuovo fa fallire la prova finché non lo si aggiunge qui sotto: così non può dimenticare la scelta.

const APP = fileURLToPath(new URL('.', import.meta.url));

/** Gli elenchi a pagine dell'interfaccia (17/11/2026: più i quattro dei modelli per agente; 18/11/2026: più i rapporti e il confronto tra modelli; 19/11/2026: più il listino dei servizi e le versioni del costo giornaliero interno; 21/11/2026: più le trattative contate nei consuntivi; 22/11/2026: più le iniziative e il diario della scheda; 23/11/2026: più la storia dei verbali di un gate, e conti, movimenti e caricamenti della Banca, poi proposte e giroconti; 24/11/2026: proposte, abbinamenti e rate da guardare della riconciliazione; 27/11/2026: spese e uscite da classificare, poi le azioni logiche, i compiti degli agenti con le note della scheda e le versioni del battito; 30/11/2026: copie e prove dei backup, poi il lavoro interrotto della Ripresa; 10/12/2026: i riscontri del CEO, gli usi delle deleghe; 11/12/2026: le catene commerciali; 19/12/2026: i gruppi di uscite e le uscite di un gruppo). */
const PAGED_LISTS = [
  'abbonamenti/page.tsx',
  'amministrazione/costo-interno/page.tsx',
  'approvazioni/page.tsx',
  'banca/caricamenti/page.tsx',
  'banca/giroconti/elenco/page.tsx',
  'banca/giroconti/page.tsx',
  'banca/movimenti/page.tsx',
  'banca/page.tsx',
  'banca/riconciliazione/abbinamenti/page.tsx',
  'banca/riconciliazione/da-guardare/page.tsx',
  'banca/riconciliazione/page.tsx',
  'calendario/sincronizzazioni/page.tsx',
  'clienti/page.tsx',
  'compiti/[id]/page.tsx',
  'compiti/page.tsx',
  'contratti/page.tsx',
  'crm/catene/page.tsx',
  'crm/consuntivi/page.tsx',
  'crm/listino/page.tsx',
  'crm/page.tsx',
  'crm/trattative/page.tsx',
  'f24/page.tsx',
  'fatture/importazioni/page.tsx',
  'fatture/page.tsx',
  'fornitori/page.tsx',
  'iniziative/[id]/page.tsx',
  'iniziative/page.tsx',
  'impostazioni/audit/page.tsx',
  'impostazioni/azioni/page.tsx',
  'impostazioni/backup/page.tsx',
  'impostazioni/battito/page.tsx',
  'impostazioni/conservazione/page.tsx',
  'impostazioni/deleghe/page.tsx',
  'impostazioni/gate/[gate]/page.tsx',
  'impostazioni/modelli/[agente]/page.tsx',
  'impostazioni/modelli/catalogo/page.tsx',
  'impostazioni/modelli/chiamate/page.tsx',
  'impostazioni/modelli/confronto/page.tsx',
  'impostazioni/modelli/forzature/page.tsx',
  'impostazioni/modelli/spesa/page.tsx',
  'impostazioni/notifiche/page.tsx',
  'impostazioni/policy/page.tsx',
  'impostazioni/registro/page.tsx',
  'impostazioni/ripresa/page.tsx',
  'posta/inviate/page.tsx',
  'posta/letture/page.tsx',
  'posta/page.tsx',
  'provvigioni/accordi/page.tsx',
  'provvigioni/da-esaminare/page.tsx',
  'provvigioni/pagamenti/page.tsx',
  'provvigioni/page.tsx',
  'rapporti/costi/riferimento/page.tsx',
  'rapporti/page.tsx',
  'rapporti/riscontri/page.tsx',
  'scadenze/page.tsx',
  'spese/da-classificare/gruppi/[chiave]/page.tsx',
  'spese/da-classificare/gruppi/page.tsx',
  'spese/da-classificare/page.tsx',
  'spese/page.tsx',
];

/** Pagina di prova dello stile (solo in sviluppo, dati dimostrativi): usa il componente, non è un elenco dell'API. */
const PREVIEW = ['anteprima-stile/crm-preview.tsx'];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const files = sources(APP).map((path) => ({ name: relative(APP, path).split('\\').join('/'), text: readFileSync(path, 'utf8') }));

describe('inventario degli elenchi a pagine', () => {
  it('le pagine con la paginazione sono esattamente quelle dell\'inventario', () => {
    const withPagination = files.filter((file) => file.text.includes('<Pagination')).map((file) => file.name).sort();
    expect(withPagination).toEqual([...PAGED_LISTS, ...PREVIEW].sort());
  });

  it.each(PAGED_LISTS)('%s: paginazione dalla regola comune, con la scelta degli elementi per pagina', (name) => {
    const text = files.find((file) => file.name === name)?.text ?? '';
    expect(text).toMatch(/<Pagination \{\.\.\.(summary|listPagination\([^)]*\))\} \/>/);
    expect(text).toContain('listPagination(BASE, params,');
    expect(text).not.toMatch(/<Pagination\s+(from|to|total|page|pages|prevHref|nextHref)=/);
  });

  it('nessuna pagina costruisce limit e offset a mano per un elenco a pagine', () => {
    for (const file of files) {
      expect(file.text, file.name).not.toMatch(/offset=\$\{/);
      expect(file.text, file.name).not.toMatch(/offset: String\(/);
      expect(file.text, file.name).not.toContain('PAGE_SIZE');
    }
  });

  it('le richieste di un elenco a pagine stanno solo nelle pagine dell\'inventario', () => {
    const builders = /\b(apiListQuery|auditApiQuery|ledgerApiQuery|commissionApiQuery|deadlineApiQuery|invoiceListQuery)\(/;
    const users = files.filter((file) => builders.test(file.text)).map((file) => file.name).sort();
    for (const name of users) expect(PAGED_LISTS, name).toContain(name);
  });

  it.each(PAGED_LISTS)('%s: ricerca e filtri conservano la scelta', (name) => {
    const text = files.find((file) => file.name === name)?.text ?? '';
    for (const form of text.match(/<(SearchBar|FilterForm)\b[\s\S]*?\/>/g) ?? []) {
      expect(form, name).toMatch(/keep=\{(keep|keepFields\()/);
      if (form.includes('resetHref')) expect(form, name).toContain('resetHref={clearedHref(BASE, params)}');
    }
    if (/keep=\{keep\}/.test(text)) expect(text, name).toMatch(/const keep = keepFields\(/);
  });
});
