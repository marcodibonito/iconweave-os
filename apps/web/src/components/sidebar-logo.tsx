// Logo in cima alla fascia laterale (decisione del proprietario, 16/11/2026): porta alla Home. Sta fuori dalla
// navigazione delle sezioni, così i lettori di schermo non lo contano tra le voci del gruppo. Il nome del collegamento
// è il solo testo alternativo dell'immagine, «Iconweave OS»: una sola etichetta, nessuna doppia lettura.
// Un semplice <img> sul file vettoriale `public/SVG/logo.svg` (cartella in maiuscolo: la grafia conta sui server
// Linux, una prova la confronta con i nomi su disco). Vettoriale, quindi nitido a ogni misura. Dal 17/11/2026 sta su un
// riquadro arrotondato --base-strong (classe comune `logo-backdrop`, la stessa della scheda di accesso): sul colore
// principale della fascia il bianco del logo non arrivava a 3:1 in Green. Il riquadro è il collegamento, 3.25rem come
// le voci; l'immagine dentro è larga 2.25rem, con l'altezza dalle proporzioni. Gli attributi width e height
// dichiarano solo le proporzioni del viewBox (39.79 × 29.96, arrotondato a 40 × 30: scarto 0,4%), così il browser
// riserva lo spazio giusto prima di caricarlo. L'ottimizzazione delle immagini di Next.js non serve a un SVG statico.
import Link from 'next/link';

export const LOGO_SRC = '/SVG/logo.svg';
export const LOGO_ALT = 'Iconweave OS';
/** Proporzioni dichiarate: il viewBox di `public/SVG/logo.svg` arrotondato (una prova controlla lo scarto, al più 1%). */
export const LOGO_WIDTH = 40;
export const LOGO_HEIGHT = 30;

/**
 * L'immagine del logo, la stessa ovunque (fascia laterale e scheda di accesso): file, misure e caricamento in un punto
 * solo. Il testo alternativo lo decide chi la usa: vuoto dove il nome del prodotto è già scritto accanto.
 */
export function LogoImage({ alt }: { alt: string }) {
  return <img src={LOGO_SRC} alt={alt} width={LOGO_WIDTH} height={LOGO_HEIGHT} decoding="async" />;
}

/** Classe comune del riquadro del logo (fondo, angoli, centraggio), uguale nella fascia e nella scheda di accesso. */
export const LOGO_BACKDROP_CLASS = 'logo-backdrop';

export function SidebarLogo() {
  return (
    <Link href="/" className={`sidebar-logo ${LOGO_BACKDROP_CLASS}`}>
      <LogoImage alt={LOGO_ALT} />
    </Link>
  );
}
