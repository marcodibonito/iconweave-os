import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module.js';

// Applicazione senza server HTTP: resta in ascolto dei lavori in background.
const app = await NestFactory.createApplicationContext(WorkerModule);
app.enableShutdownHooks();
