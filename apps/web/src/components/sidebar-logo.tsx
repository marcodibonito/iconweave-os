// Logo in cima alla fascia laterale verde (decisione del proprietario, 16/11/2026): porta alla Home. Sta fuori dalla
// navigazione delle sezioni, così i lettori di schermo non lo contano tra le voci del gruppo. Il nome del collegamento
// è il solo testo alternativo dell'immagine, «Iconweave OS»: una sola etichetta, nessuna doppia lettura.
// Un semplice <img> con le misure naturali del file (60 × 54): il file è piccolo e statico, l'ottimizzazione delle
// immagini di Next.js non aggiunge nulla; la misura mostrata la decide il foglio di stile, senza deformarlo.
import Link from 'next/link';

export const LOGO_SRC = '/logo.png';
export const LOGO_ALT = 'Iconweave OS';

export function SidebarLogo() {
  return (
    <Link href="/" className="sidebar-logo">
      <img src={LOGO_SRC} alt={LOGO_ALT} width={60} height={54} decoding="async" />
    </Link>
  );
}
