import { Module } from '@nestjs/common';
import { ImportsController } from './imports.controller.js';
import { ImportsService } from './imports.service.js';
import { QueueService } from './queue.service.js';

/** Importazioni da servizi esterni (oggi Fatture in Cloud): l'API accoda, il worker esegue. */
@Module({
  controllers: [ImportsController],
  providers: [ImportsService, QueueService],
  exports: [QueueService],
})
export class ImportsModule {}
