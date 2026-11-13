import { defineConfig } from 'vitest/config';

// `pnpm test:db`: Tool Gateway, ledger e policy su PostgreSQL reale, con database usa e getta.
export default defineConfig({
  test: { include: ['test/**/*.db.test.ts'], testTimeout: 60_000, hookTimeout: 60_000, fileParallelism: false },
});
