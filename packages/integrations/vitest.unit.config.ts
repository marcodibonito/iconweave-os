import { defineConfig } from 'vitest/config';

// `pnpm test`: prove senza database (fornitore di Fatture in Cloud contro un servizio finto, importi, documenti).
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], exclude: ['test/**/*.db.test.ts'] },
});
