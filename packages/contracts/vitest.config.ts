import { defineConfig } from 'vitest/config';

// `pnpm test`: prove degli schemi, senza database.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'] },
});
