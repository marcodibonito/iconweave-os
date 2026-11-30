// Dopo `drizzle-kit pull`: corregge i file generati.
// 1. Aggiunge l'estensione .js agli import relativi, richiesta da Node.js (ESM) e da TypeScript in modalità NodeNext.
// 2. Chiavi esterne composte (organization_id, <colonna>): drizzle-kit ordina le colonne dei due lati ciascuna per
//    posizione nella tabella, e le coppie possono uscire scambiate (organizationId con id). Le si rimette in coppia:
//    stessa colonna con stessa colonna (organizationId con organizationId), le altre in ordine. Lo schema nel database è giusto; si corregge solo la sua descrizione.
// 3. Colonne `bytea`, che drizzle-kit non riconosce (`unknown` con un TODO): le si scrive con il tipo `bytea` di
//    `src/bytea.ts`, importato in testa allo schema.
// 4. Chiavi esterne circolari tra due tabelle (agent_tasks → agent_reports, agent_reports → agent_tasks): TypeScript non
//    sa dare un tipo a due tabelle che si citano a vicenda nella configurazione. Nella descrizione si toglie il lato più
//    recente (`CIRCULAR_FOREIGN_KEYS`); nel database la chiave esterna resta e la fa rispettare lui.
// Le relazioni (`relations.ts`) non si generano più: con le chiavi composte drizzle-kit le scrive sbagliate.
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';

const dir = new URL('../src/generated/', import.meta.url);
await rm(new URL('relations.ts', dir), { force: true });

// Con tre colonne, per esempio (organization_id, client_id, client_contact_id) verso (organization_id, client_id, id),
// ogni colonna locale va con la colonna remota dello stesso nome; quelle rimaste (di solito `id`) si accoppiano in ordine.
const columnName = (ref) => ref.slice(ref.lastIndexOf('.') + 1);
const pairForeignKeys = (source) =>
  source.replace(/columns: \[([\w., ]+)\],(\s+)foreignColumns: \[([\w., ]+)\]/g, (match, localList, space, foreignList) => {
    const local = localList.split(', ');
    const foreign = foreignList.split(', ');
    if (local.length < 2 || local.length !== foreign.length) return match;
    const left = [...foreign];
    const paired = local.map((ref) => {
      const index = left.findIndex((candidate) => columnName(candidate) === columnName(ref));
      return index === -1 ? null : left.splice(index, 1)[0];
    });
    const ordered = paired.map((ref) => ref ?? left.shift());
    return `columns: [${localList}],${space}foreignColumns: [${ordered.join(', ')}]`;
  });

const CIRCULAR_FOREIGN_KEYS = ['agent_tasks_proposed_by_report_fkey'];
const dropCircularForeignKeys = (source) =>
  CIRCULAR_FOREIGN_KEYS.reduce(
    (text, name) => text.replace(new RegExp(`\\tforeignKey\\(\\{[^}]*?name: "${name}"\\n\\t\\t\\}\\),\\n`, 'g'), ''),
    source,
  );

const fixBytea = (source) => {
  const replaced = source.replace(/\t\/\/ TODO: failed to parse database type 'bytea'\n(\t\w+: )unknown\(/g, '$1bytea(');
  if (replaced === source || replaced.includes("from '../bytea.js'")) return replaced;
  return `import { bytea } from '../bytea.js';\n${replaced}`;
};

for (const name of await readdir(dir)) {
  if (!name.endsWith('.ts')) continue;
  const file = new URL(name, dir);
  const source = await readFile(file, 'utf8');
  const withExtensions = source.replace(/(from\s+["'])(\.{1,2}\/[^"']+?)(["'])/g, (match, start, path, end) =>
    /\.[cm]?js$/.test(path) ? match : `${start}${path}.js${end}`,
  );
  const fixed = name === 'schema.ts' ? dropCircularForeignKeys(fixBytea(pairForeignKeys(withExtensions))) : withExtensions;
  if (fixed !== source) {
    await writeFile(file, fixed);
    console.log(`Corretto src/generated/${name}`);
  }
}
