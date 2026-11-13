import { defineConfig } from 'vitest/config';

// `pnpm test`: logica isolabile dell'interfaccia e componenti puri resi come testo, senza avviare Next.js né l'API.
export default defineConfig({
  test: { include: ['src/**/*.test.ts', 'src/**/*.test.tsx'] },
});
