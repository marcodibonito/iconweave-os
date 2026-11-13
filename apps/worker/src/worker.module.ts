import { type DynamicModule, Module } from '@nestjs/common';
import { WORKER_DATABASE_URL, WorkerService } from './worker.service.js';

@Module({})
export class WorkerModule {
  static register(databaseUrl: string): DynamicModule {
    return {
      module: WorkerModule,
      providers: [{ provide: WORKER_DATABASE_URL, useValue: databaseUrl }, WorkerService],
    };
  }
}
