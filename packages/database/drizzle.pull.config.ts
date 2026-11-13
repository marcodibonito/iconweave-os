import { defineConfig } from 'drizzle-kit';

// Ricava lo schema tipizzato dal database dopo le migrazioni.
export default defineConfig({
  dialect: 'postgresql',
  out: './src/generated',
  dbCredentials: { url: process.env.DATABASE_URL ?? 'postgres://iconweave:iconweave@localhost:5432/iconweave' },
});
