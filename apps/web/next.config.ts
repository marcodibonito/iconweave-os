import type { NextConfig } from 'next';

// API_URL arriva dal .env della radice tramite scripts/next.mjs. Per le riscritture vale il valore
// presente al momento di `build`: dopo averlo cambiato in produzione serve una nuova build.
const apiUrl = process.env.API_URL ?? 'http://localhost:3001';

const nextConfig: NextConfig = {
  // Estratti conto CAMT.053 (puntata 55): il file arriva alla Server Action, che lo manda all'API. Il tetto dell'API è
  // 10 MB (`BANK_STATEMENT_MAX_BYTES`); qui un po' di più per le intestazioni del modulo multipart, così il file oltre il
  // tetto lo rifiuta l'API (o il controllo della Server Action) con un messaggio in parole. Il proxy (`src/proxy.ts`)
  // conserva il corpo fino allo stesso tetto.
  experimental: {
    serverActions: { bodySizeLimit: '11mb' },
    proxyClientMaxBodySize: '11mb',
  },
  // Le chiamate del browser a /api arrivano all'API NestJS: Next.js non ha API proprie.
  async rewrites() {
    return {
      fallback: [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }],
    };
  },
};

export default nextConfig;
