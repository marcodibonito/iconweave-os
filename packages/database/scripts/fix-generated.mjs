// Dopo `drizzle-kit pull`: corregge i file generati.
// 1. Aggiunge l'estensione .js agli import relativi, richiesta da Node.js (ESM) e da TypeScript in modalità NodeNext.
// 2. Chiavi esterne composte (organization_id, <colonna>): drizzle-kit ordina le colonne dei due lati ciascuna per
//    posizione nella tabella, e le coppie possono uscire scambiate (organizationId con id). Le si rimette in coppia:
//    organizationId con organizationId. Lo schema nel database è giusto; si corregge solo la sua descrizione.
// Le relazioni (`relations.ts`) non si generano più: con le chiavi composte drizzle-kit le scrive sbagliate.
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';

const dir = new URL('../src/generated/', import.meta.url);
await rm(new URL('relations.ts', dir), { force: true });

const pairForeignKeys = (source) =>
  source.replace(
    /columns: \[([\w.]+), ([\w.]+)\],(\s+)foreignColumns: \[([\w.]+), ([\w.]+)\]/g,
    (match, a, b, space, c, d) => {
      const localFirst = a.endsWith('.organizationId');
      const foreignFirst = c.endsWith('.organizationId');
      if (localFirst === foreignFirst) return match;
      return `columns: [${a}, ${b}],${space}foreignColumns: [${d}, ${c}]`;
    },
  );

for (const name of await readdir(dir)) {
  if (!name.endsWith('.ts')) continue;
  const file = new URL(name, dir);
  const source = await readFile(file, 'utf8');
  const withExtensions = source.replace(/(from\s+["'])(\.{1,2}\/[^"']+?)(["'])/g, (match, start, path, end) =>
    /\.[cm]?js$/.test(path) ? match : `${start}${path}.js${end}`,
  );
  const fixed = name === 'schema.ts' ? pairForeignKeys(withExtensions) : withExtensions;
  if (fixed !== source) {
    await writeFile(file, fixed);
    console.log(`Corretto src/generated/${name}`);
  }
}
