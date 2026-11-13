import { defineConfig } from 'vitest/config';

// `pnpm test`: logica isolabile dell'interfaccia, senza avviare Next.js né l'API.
export default defineConfig({
  test: { include: ['src/**/*.test.ts'] },
});
