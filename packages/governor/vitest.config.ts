import { defineConfig } from 'vitest/config';

// `pnpm test`: il Governor è codice puro e si prova senza database.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'] },
});
