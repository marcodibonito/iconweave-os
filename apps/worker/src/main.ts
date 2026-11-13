import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('Manca DATABASE_URL (vedi .env.example): worker non avviato.');
  process.exit(1);
}

// Applicazione senza server HTTP: resta in ascolto dei lavori in background.
const app = await NestFactory.createApplicationContext(WorkerModule.register(databaseUrl));
app.enableShutdownHooks();
