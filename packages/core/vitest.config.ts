import { defineConfig } from 'vitest/config';

// `pnpm test`: codice puro, senza database.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'] },
});
