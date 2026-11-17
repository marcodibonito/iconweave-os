// Illustrazione decorativa della Home con i colori del tema. Componente del server: la pagina contiene solo un
// riferimento, `<svg …><use href="/illustrazioni-tema/<nome>.<impronta>.svg#art"/></svg>`; i tracciati stanno nel file
// servito da app/illustrazioni-tema/[file]/route.ts, che il browser scarica una volta e tiene in cache.
//
// Colori: nel file ogni tracciato ha `style="fill:var(--ill-<ruolo>)"`. Le proprietà personalizzate si ereditano dentro
// l'albero clonato da <use>, anche quando il riferimento è un file esterno della stessa origine: il clone eredita dal
// suo elemento <use>, quindi dalla classe `.illustration` di questo <svg>, che in globals.css lega i ruoli ai colori
// del tema (`--ill-dark: var(--text)` …; `.illustration-on-base` porta gli scuri su `--on-base`). È il meccanismo su
// cui si regge tutto: per questo il file usa `style` e non l'attributo di presentazione `fill="var(…)"`.
//
// File mancante o rifiutato ⇒ <svg> vuoto delle stesse misure, come quando mancava il PNG.
import type { IllustrationTone } from '../lib/illustration-colors';
import type { IllustrationName } from '../lib/illustration-names';
import { processIllustration } from '../lib/illustrations';

/** Resa pura, dall'indirizzo del file (null: nessun disegno). */
export function IllustrationSvg({ href, className, tone = 'surface' }: { href: string | null; className: string; tone?: IllustrationTone }) {
  const classes = ['illustration', tone === 'on-base' ? 'illustration-on-base' : null, className].filter(Boolean).join(' ');
  return (
    <svg viewBox="0 0 512 512" width={512} height={512} aria-hidden="true" focusable="false" className={classes}>
      {href ? <use href={href} /> : null}
    </svg>
  );
}

/** L'illustrazione per nome: `tone="on-base"` sul riquadro pieno del colore principale. */
export function Illustration({ name, className, tone }: { name: IllustrationName; className: string; tone?: IllustrationTone }) {
  return <IllustrationSvg href={processIllustration(name)?.href ?? null} className={className} {...(tone ? { tone } : {})} />;
}
