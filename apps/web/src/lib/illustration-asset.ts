// Il file SVG che il browser scarica una volta e tiene in cache (route app/illustrazioni-tema/[file]), ricostruito
// dalle forme già analizzate da lib/illustration-svg.ts, mai dal testo del file del proprietario:
//   <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><g id="art"><path style="fill:var(--ill-dark)" …/>…</g></svg>
// Ogni tracciato si riempie con una proprietà del suo ruolo (`--ill-dark|mid|light|cream`); la pagina la definisce sul
// proprio <svg> e il disegno la eredita dentro <use> (vedi components/illustration.tsx). Nel nome del file c'è
// l'impronta del contenuto, così una cache lunga non serve mai un disegno vecchio. Codice puro, senza Next.js.
import { createHash } from 'node:crypto';
import { ILLUSTRATION_ROLE_PROPERTY } from './illustration-colors';
import { ILLUSTRATION_NAMES, type IllustrationName } from './illustration-names';
import type { IllustrationShape } from './illustration-svg';

/** Percorso della route che serve i file. */
export const ILLUSTRATION_ROUTE = '/illustrazioni-tema';
/** Identificativo del gruppo dei tracciati nel file, a cui punta `<use href="…#art">`. */
export const ILLUSTRATION_FRAGMENT = 'art';
/** Cache del browser: un anno, immutabile; il nome cambia con il contenuto. */
export const ILLUSTRATION_CACHE_CONTROL = 'public, max-age=31536000, immutable';
export const ILLUSTRATION_CONTENT_TYPE = 'image/svg+xml; charset=utf-8';

const FINGERPRINT_LENGTH = 12;

export interface IllustrationAsset {
  name: IllustrationName;
  /** Testo del file servito. */
  svg: string;
  /** Prime 12 cifre esadecimali dello SHA-256 del testo servito. */
  fingerprint: string;
  /** `<nome>.<impronta>.svg`: il segmento della route. */
  fileName: string;
  /** Indirizzo per `<use href>`, con il frammento. */
  href: string;
}

/** Il testo del file servito: solo svg, g e path, con attributi fissi o già validati dall'analizzatore. */
export function illustrationDocument(shapes: readonly IllustrationShape[]): string {
  // `d` contiene solo comandi, cifre, segni, punto, virgola e spazi, `fillRule` è evenodd o nonzero e la proprietà
  // viene dalla tabella: nessun carattere da proteggere. Gli a capo dei tracciati diventano spazi.
  const paths = shapes
    .map((shape) => `<path style="fill:var(${ILLUSTRATION_ROLE_PROPERTY[shape.role]})" fill-rule="${shape.fillRule}" d="${shape.d.replace(/[\r\n\t]+/g, ' ')}"/>`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><g id="${ILLUSTRATION_FRAGMENT}">${paths}</g></svg>`;
}

export function illustrationAsset(name: IllustrationName, shapes: readonly IllustrationShape[]): IllustrationAsset {
  const svg = illustrationDocument(shapes);
  const fingerprint = createHash('sha256').update(svg).digest('hex').slice(0, FINGERPRINT_LENGTH);
  const fileName = `${name}.${fingerprint}.svg`;
  return { name, svg, fingerprint, fileName, href: `${ILLUSTRATION_ROUTE}/${fileName}#${ILLUSTRATION_FRAGMENT}` };
}

const FILE_NAME = new RegExp(`^(${ILLUSTRATION_NAMES.join('|')})\\.([0-9a-f]{${FINGERPRINT_LENGTH}})\\.svg$`);

/** Nome e impronta dal segmento della route, solo per i quattro nomi ammessi; altrimenti null. */
export function parseIllustrationFileName(file: string): { name: IllustrationName; fingerprint: string } | null {
  const match = FILE_NAME.exec(file);
  const name = ILLUSTRATION_NAMES.find((candidate) => candidate === match?.[1]);
  if (!match || !name) return null;
  return { name, fingerprint: match[2] ?? '' };
}
