import { defineConfig } from 'vitest/config';

// `pnpm test`: prove senza database (regole pure del pacchetto: errori del database, confronto delle migrazioni).
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], exclude: ['test/**/*.db.test.ts'] },
});
