import { defineConfig } from 'vitest/config';

// `pnpm test`: prove senza database (configurazione dell'importazione, attese).
export default defineConfig({
  test: { include: ['src/**/*.test.ts'], exclude: ['src/**/*.db.test.ts'] },
});
