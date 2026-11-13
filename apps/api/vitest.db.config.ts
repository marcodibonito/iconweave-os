import { defineConfig } from 'vitest/config';

// `pnpm test:db`: prove su PostgreSQL reale, con database usa e getta.
export default defineConfig({
  test: { include: ['src/**/*.db.test.ts'], testTimeout: 30_000, hookTimeout: 60_000, fileParallelism: false },
});
