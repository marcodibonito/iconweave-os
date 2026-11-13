import type { NextConfig } from 'next';

// API_URL arriva dal .env della radice tramite scripts/next.mjs. Per le riscritture vale il valore
// presente al momento di `build`: dopo averlo cambiato in produzione serve una nuova build.
const apiUrl = process.env.API_URL ?? 'http://localhost:3001';

const nextConfig: NextConfig = {
  // Le chiamate del browser a /api arrivano all'API NestJS: Next.js non ha API proprie.
  async rewrites() {
    return {
      fallback: [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }],
    };
  },
};

export default nextConfig;
