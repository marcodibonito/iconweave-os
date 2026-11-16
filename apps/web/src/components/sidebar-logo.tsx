// Logo in cima alla fascia laterale verde (decisione del proprietario, 16/11/2026): porta alla Home. Sta fuori dalla
// navigazione delle sezioni, così i lettori di schermo non lo contano tra le voci del gruppo. Il nome del collegamento
// è il solo testo alternativo dell'immagine, «Iconweave OS»: una sola etichetta, nessuna doppia lettura.
// Un semplice <img> con le misure naturali del file: il file è piccolo e statico, l'ottimizzazione delle immagini di
// Next.js non aggiunge nulla. Il foglio di stile non lo mostra mai più grande di LOGO_WIDTH px CSS, senza deformarlo.
import Link from 'next/link';

export const LOGO_SRC = '/logo.png';
export const LOGO_ALT = 'Iconweave OS';
/** Misure naturali di `public/logo.png` in pixel: una prova le confronta con l'intestazione del file. */
export const LOGO_WIDTH = 41;
export const LOGO_HEIGHT = 31;

export function SidebarLogo() {
  return (
    <Link href="/" className="sidebar-logo">
      <img src={LOGO_SRC} alt={LOGO_ALT} width={LOGO_WIDTH} height={LOGO_HEIGHT} decoding="async" />
    </Link>
  );
}
