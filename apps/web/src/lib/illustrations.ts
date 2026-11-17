// Lettura delle illustrazioni del proprietario dal disco, solo sul server (usa node:fs: un componente client che la
// importasse non compilerebbe). Ogni file si legge e si analizza una volta per processo; il risultato, il file da
// servire con la sua impronta (lib/illustration-asset.ts) o il rifiuto, resta in memoria. La route lo usa al build
// (file statici) e la pagina per l'indirizzo di <use>: stessi file su disco, stessa impronta. File mancante o rifiutato ⇒ nessuna forma e una riga d'avviso con il nome e il codice,
// mai il contenuto del file.
// Cartella: `process.cwd()` più `public/SVG`. Next.js (dev, build, start) e Vitest girano con la cartella di lavoro
// in apps/web (gli script `pnpm --filter @iconweave/web …` e `pnpm -r` partono da lì; la documentazione di Next.js
// legge così i file dei progetti, `join(process.cwd(), …)`); `import.meta.url` non serve, perché nel build il codice
// del server finisce in .next/server. Se il processo partisse dalla radice del repository vale apps/web/public/SVG;
// altrimenti nessuna cartella e nessuna illustrazione.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type IllustrationAsset, illustrationAsset } from './illustration-asset';
import type { IllustrationName } from './illustration-names';
import { parseIllustrationSvg } from './illustration-svg';

const CANDIDATES: ReadonlyArray<readonly string[]> = [
  ['public', 'SVG'],
  ['apps', 'web', 'public', 'SVG'],
];

/** La cartella dei file SVG a partire dalla cartella di lavoro, o null se non c'è. */
export function illustrationDirectory(cwd: string, exists: (path: string) => boolean = existsSync): string | null {
  for (const parts of CANDIDATES) {
    const path = join(cwd, ...parts);
    if (exists(path)) return path;
  }
  return null;
}

export interface IllustrationStoreOptions {
  directory: string | null;
  read?: (path: string) => string;
  warn?: (line: string) => void;
}

export interface IllustrationStore {
  /** Il file da servire, o null se il file del proprietario manca o è stato rifiutato. */
  get(name: IllustrationName): IllustrationAsset | null;
}

/** Codice d'errore del sistema (ENOENT, EACCES, …), mai il messaggio, che contiene il percorso. */
function systemCode(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? (error as { code: unknown }).code : undefined;
  return typeof code === 'string' && /^[A-Z0-9_]+$/.test(code) ? code : 'lettura non riuscita';
}

export function createIllustrationStore({
  directory,
  read = (path) => readFileSync(path, 'utf8'),
  warn = (line) => console.warn(line),
}: IllustrationStoreOptions): IllustrationStore {
  const memo = new Map<IllustrationName, IllustrationAsset | null>();
  const load = (name: IllustrationName): IllustrationAsset | null => {
    if (directory === null) {
      warn(`Illustrazione «${name}» non resa: cartella public/SVG non trovata dalla cartella di lavoro.`);
      return null;
    }
    let text: string;
    try {
      text = read(join(directory, `${name}.svg`));
    } catch (error) {
      warn(`Illustrazione «${name}» non resa: file non leggibile (${systemCode(error)}).`);
      return null;
    }
    const parsed = parseIllustrationSvg(text);
    if (!parsed.ok) {
      warn(`Illustrazione «${name}» non resa: file rifiutato dall'analisi (${parsed.reason}).`);
      return null;
    }
    return illustrationAsset(name, parsed.shapes);
  };
  return {
    get(name) {
      if (!memo.has(name)) memo.set(name, load(name));
      return memo.get(name) ?? null;
    },
  };
}

let processStore: IllustrationStore | null = null;

/** Il file da servire per un'illustrazione, letto e analizzato una volta per processo dalla cartella public/SVG. */
export function processIllustration(name: IllustrationName): IllustrationAsset | null {
  processStore ??= createIllustrationStore({ directory: illustrationDirectory(process.cwd()) });
  return processStore.get(name);
}
