import type { NextConfig } from 'next';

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
