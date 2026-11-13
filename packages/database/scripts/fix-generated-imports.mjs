// Dopo `drizzle-kit pull`: aggiunge l'estensione .js agli import relativi dei file generati,
// richiesta da Node.js (ESM) e da TypeScript in modalità NodeNext.
import { readdir, readFile, writeFile } from 'node:fs/promises';

const dir = new URL('../src/generated/', import.meta.url);
for (const name of await readdir(dir)) {
  if (!name.endsWith('.ts')) continue;
  const file = new URL(name, dir);
  const source = await readFile(file, 'utf8');
  const fixed = source.replace(/(from\s+["'])(\.{1,2}\/[^"']+?)(["'])/g, (match, start, path, end) =>
    /\.[cm]?js$/.test(path) ? match : `${start}${path}.js${end}`,
  );
  if (fixed !== source) {
    await writeFile(file, fixed);
    console.log(`Import corretti in src/generated/${name}`);
  }
}
