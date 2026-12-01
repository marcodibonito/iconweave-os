import { Module } from '@nestjs/common';
import { InterruptedWorkController } from './interrupted-work.controller.js';
import { InterruptedWorkService } from './interrupted-work.service.js';

/** Lavoro interrotto (`/interrupted-work`): vista in sola lettura, calcolata alla lettura. */
@Module({
  controllers: [InterruptedWorkController],
  providers: [InterruptedWorkService],
})
export class InterruptedWorkModule {}
