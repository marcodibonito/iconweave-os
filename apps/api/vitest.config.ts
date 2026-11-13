import { defineConfig } from 'vitest/config';

// `pnpm test`: prove senza database. Quelle su PostgreSQL reale (*.db.test.ts) sono in vitest.db.config.ts.
export default defineConfig({
  test: { include: ['src/**/*.test.ts'], exclude: ['src/**/*.db.test.ts'] },
});
