import type { ReactNode } from 'react';

export const metadata = { title: 'Iconweave OS' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="it">
      <body style={{ margin: 0, background: '#111', color: '#eee', fontFamily: 'system-ui, sans-serif' }}>
        {children}
      </body>
    </html>
  );
}
