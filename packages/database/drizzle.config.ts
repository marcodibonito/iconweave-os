import { defineConfig } from 'drizzle-kit';

// Migrazioni: l'SQL in ./drizzle è la fonte autorevole dello schema.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/generated/schema.ts',
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_URL ?? 'postgres://iconweave:iconweave@localhost:5432/iconweave' },
});
