import type { ReactNode } from 'react';
import { Barlow_Condensed, Quicksand } from 'next/font/google';
import './globals.css';

// Due caratteri (decisione del proprietario, 17/11/2026): Barlow Condensed 500 per titoli e numeri grandi, Quicksand per
// il testo. next/font li scarica durante la build e li serve dall'applicazione: il browser non contatta Google. Se mancano,
// valgono le pile di riserva di globals.css (--font-heading-stack, --font-body-stack).
// Sottoinsieme `latin`: comprende le lettere accentate italiane (U+00C0–00FF), «€» (U+20AC), «−» (U+2212) e la
// punteggiatura usata (— – ’ …); `latin-ext` non serve.

// Barlow Condensed ha pesi statici: solo il 500, l'unico che i titoli usano.
const heading = Barlow_Condensed({
  weight: '500',
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-heading',
});

// Quicksand è variabile (300–700): un solo file copre i pesi del testo (400, 500, 600, 700).
const body = Quicksand({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-body',
});

export const metadata = { title: 'Iconweave OS' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="it" className={`${heading.variable} ${body.variable}`}>
      <body>{children}</body>
    </html>
  );
}
