import { type DynamicModule, Module } from '@nestjs/common';
import { WORKER_OPTIONS, type WorkerOptions, WorkerService } from './worker.service.js';

@Module({})
export class WorkerModule {
  static register(options: string | WorkerOptions): DynamicModule {
    const value: WorkerOptions = typeof options === 'string' ? { databaseUrl: options } : options;
    return {
      module: WorkerModule,
      providers: [{ provide: WORKER_OPTIONS, useValue: value }, WorkerService],
    };
  }
}
