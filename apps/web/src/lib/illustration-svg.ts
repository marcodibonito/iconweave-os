// Analizzatore stretto delle illustrazioni del proprietario (public/SVG/<nome>.svg). Il contenuto del file è un dato:
// si accetta solo il formato esatto con cui sono state esportate e se ne ricavano forme sicure ({ ruolo, tracciato,
// regola di riempimento }); da queste si ricostruisce il file servito al browser (lib/illustration-asset.ts), mai dal
// testo del file.
// Formato ammesso, e nient'altro:
//   [<?xml version="1.0" encoding="UTF-8"?>]
//   <svg xmlns="http://www.w3.org/2000/svg" [width="512"] [height="512"] viewBox="0 0 512 512" [role] [aria-label]>
//     [<title>testo</title>]                                   ignorato
//     [<rect [x="0"] [y="0"] width="512" height="512" fill="(bianco)"/>]  fondo, scartato (prima dei tracciati)
//     <path fill="(colore della tabella)" [fill-rule="evenodd|nonzero"] d="…"/>   uno o più
//   </svg>
// Qualsiasi altro elemento, attributo, commento, DOCTYPE, CDATA, entità o testo ⇒ file rifiutato per intero, con un
// codice e mai un pezzo del file. Nessun parser XML generico: solo espressioni regolari rigide su questo formato.
// Codice puro, senza Next.js né accesso al disco.
import { ILLUSTRATION_BACKGROUND, type IllustrationRole, ILLUSTRATION_SOURCE_COLORS } from './illustration-colors';

export type FillRule = 'evenodd' | 'nonzero';

export interface IllustrationShape {
  role: IllustrationRole;
  fillRule: FillRule;
  d: string;
}

export type IllustrationRejection =
  | 'too-large'
  | 'forbidden-markup'
  | 'not-svg'
  | 'svg-attribute'
  | 'element-forbidden'
  | 'attribute-forbidden'
  | 'attribute-duplicate'
  | 'background-invalid'
  | 'color-unknown'
  | 'fill-rule-invalid'
  | 'path-invalid'
  | 'no-shapes'
  | 'trailing-content';

export type IllustrationParse = { ok: true; shapes: IllustrationShape[] } | { ok: false; reason: IllustrationRejection };

/** Tetto alla lunghezza del testo: il più grande dei file veri ne ha circa 277 000 caratteri. */
export const MAX_ILLUSTRATION_CHARS = 1_000_000;

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const SIZE = '512';
const VIEW_BOX = `0 0 ${SIZE} ${SIZE}`;

const XML_DECLARATION = /^﻿?<\?xml version="1\.0"(?: encoding="UTF-8")?\s*\?>/i;
const OPEN_TAG = /<([a-zA-Z][a-zA-Z0-9]*)/y;
const ATTRIBUTE = /\s+([a-zA-Z][a-zA-Z0-9:-]*)="([^"<>&]*)"/y;
const TAG_END = /\s*(\/?)>/y;
const SPACE = /[ \t\r\n]*/y;
const TITLE = /<title>[^<>&]*<\/title>/y;
const SVG_CLOSE = /<\/svg>[ \t\r\n]*$/y;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
/** Solo comandi e numeri dei tracciati: lettere dei comandi, cifre, esponente, segni, punto, virgola e spazi. */
const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-., \n\r\t]+$/;

const SVG_ATTRIBUTES = new Set(['xmlns', 'width', 'height', 'viewBox', 'role', 'aria-label']);
const RECT_ATTRIBUTES = new Set(['x', 'y', 'width', 'height', 'fill']);
const PATH_ATTRIBUTES = new Set(['fill', 'fill-rule', 'd']);

class Rejected extends Error {
  constructor(readonly reason: IllustrationRejection) {
    super(reason);
  }
}

interface Tag {
  name: string;
  attributes: Map<string, string>;
  selfClosing: boolean;
}

/** Legge un tag di apertura a partire da `start`; restituisce il tag e la posizione dopo `>`. */
function readTag(text: string, start: number): { tag: Tag; end: number } {
  OPEN_TAG.lastIndex = start;
  const open = OPEN_TAG.exec(text);
  if (!open) throw new Rejected('element-forbidden');
  const attributes = new Map<string, string>();
  let position = OPEN_TAG.lastIndex;
  for (;;) {
    ATTRIBUTE.lastIndex = position;
    const attribute = ATTRIBUTE.exec(text);
    if (!attribute) break;
    const name = attribute[1] ?? '';
    if (attributes.has(name)) throw new Rejected('attribute-duplicate');
    attributes.set(name, attribute[2] ?? '');
    position = ATTRIBUTE.lastIndex;
  }
  TAG_END.lastIndex = position;
  const end = TAG_END.exec(text);
  if (!end) throw new Rejected('attribute-forbidden');
  return { tag: { name: open[1] ?? '', attributes, selfClosing: end[1] === '/' }, end: TAG_END.lastIndex };
}

function onlyAllowed(attributes: Map<string, string>, allowed: ReadonlySet<string>): void {
  for (const name of attributes.keys()) if (!allowed.has(name)) throw new Rejected('attribute-forbidden');
}

function checkSvg(tag: Tag): void {
  if (tag.name !== 'svg' || tag.selfClosing) throw new Rejected('not-svg');
  onlyAllowed(tag.attributes, SVG_ATTRIBUTES);
  const { attributes } = tag;
  if (attributes.get('xmlns') !== SVG_NAMESPACE || attributes.get('viewBox') !== VIEW_BOX) throw new Rejected('svg-attribute');
  for (const size of ['width', 'height']) if (attributes.has(size) && attributes.get(size) !== SIZE) throw new Rejected('svg-attribute');
}

function checkBackground(tag: Tag): void {
  if (!tag.selfClosing) throw new Rejected('background-invalid');
  onlyAllowed(tag.attributes, RECT_ATTRIBUTES);
  const { attributes } = tag;
  const atOrigin = ['x', 'y'].every((axis) => !attributes.has(axis) || attributes.get(axis) === '0');
  const covers = attributes.get('width') === SIZE && attributes.get('height') === SIZE;
  if (!atOrigin || !covers || attributes.get('fill')?.toLowerCase() !== ILLUSTRATION_BACKGROUND) throw new Rejected('background-invalid');
}

function readShape(tag: Tag): IllustrationShape {
  if (!tag.selfClosing) throw new Rejected('element-forbidden');
  onlyAllowed(tag.attributes, PATH_ATTRIBUTES);
  const fill = tag.attributes.get('fill') ?? '';
  if (!HEX_COLOR.test(fill)) throw new Rejected('color-unknown');
  const role = ILLUSTRATION_SOURCE_COLORS[fill.toLowerCase()];
  if (!role) throw new Rejected('color-unknown');
  const fillRule = tag.attributes.get('fill-rule') ?? 'nonzero';
  if (fillRule !== 'evenodd' && fillRule !== 'nonzero') throw new Rejected('fill-rule-invalid');
  const d = tag.attributes.get('d') ?? '';
  if (!PATH_DATA.test(d) || !/[MmLlHhVvCcSsQqTtAaZz]/.test(d)) throw new Rejected('path-invalid');
  return { role, fillRule, d };
}

function skipSpace(text: string, position: number): number {
  SPACE.lastIndex = position;
  SPACE.exec(text);
  return SPACE.lastIndex;
}

/** Analizza il testo di un file d'illustrazione: forme sicure, oppure il codice del rifiuto. */
export function parseIllustrationSvg(source: string): IllustrationParse {
  if (source.length > MAX_ILLUSTRATION_CHARS) return { ok: false, reason: 'too-large' };
  // Entità, commenti, DOCTYPE, CDATA e istruzioni di elaborazione: mai, in nessun punto (la dichiarazione XML in testa
  // è tolta prima del controllo).
  const text = source.replace(XML_DECLARATION, '');
  if (/[&]|<!|<\?/.test(text)) return { ok: false, reason: 'forbidden-markup' };
  try {
    let position = skipSpace(text, 0);
    const svg = readTag(text, position);
    checkSvg(svg.tag);
    position = svg.end;
    const shapes: IllustrationShape[] = [];
    let backgroundSeen = false;
    for (;;) {
      position = skipSpace(text, position);
      SVG_CLOSE.lastIndex = position;
      if (SVG_CLOSE.test(text)) break;
      TITLE.lastIndex = position;
      if (TITLE.test(text)) {
        position = TITLE.lastIndex;
        continue;
      }
      if (text[position] !== '<') throw new Rejected(position >= text.length ? 'trailing-content' : 'element-forbidden');
      const next = readTag(text, position);
      if (next.tag.name === 'rect') {
        if (backgroundSeen || shapes.length > 0) throw new Rejected('background-invalid');
        checkBackground(next.tag);
        backgroundSeen = true;
      } else if (next.tag.name === 'path') {
        shapes.push(readShape(next.tag));
      } else {
        throw new Rejected('element-forbidden');
      }
      position = next.end;
    }
    if (shapes.length === 0) return { ok: false, reason: 'no-shapes' };
    return { ok: true, shapes };
  } catch (error) {
    if (error instanceof Rejected) return { ok: false, reason: error.reason };
    throw error;
  }
}
