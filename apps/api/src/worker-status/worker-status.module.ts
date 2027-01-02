import { Module } from '@nestjs/common';
import { WorkerStatusController } from './worker-status.controller.js';
import { WorkerStatusService } from './worker-status.service.js';

/** Stato del worker (puntata 113): sola lettura. */
@Module({ controllers: [WorkerStatusController], providers: [WorkerStatusService] })
export class WorkerStatusModule {}
