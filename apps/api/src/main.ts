import 'reflect-metadata';
import { createApp } from './app.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('Manca DATABASE_URL (vedi .env.example): API non avviata.');
  process.exit(1);
}

const app = await createApp({ databaseUrl, env: process.env });
app.enableShutdownHooks();
await app.listen(Number(process.env.API_PORT ?? 3001));
