import type { ReactNode } from 'react';
import { Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

// Carattere geometrico vicino al riferimento. next/font lo scarica durante la build e lo serve
// dall'applicazione: il browser non contatta Google. Se manca, valgono i caratteri di sistema.
const sans = Plus_Jakarta_Sans({
  subsets: ['latin', 'latin-ext'],
  display: 'swap',
  variable: '--font-sans',
});

export const metadata = { title: 'Iconweave OS' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="it" className={sans.variable}>
      <body>{children}</body>
    </html>
  );
}
