import { Module } from '@nestjs/common';
import { ImportsModule } from '../imports/imports.module.js';
import { RetentionController } from './retention.controller.js';
import { RetentionService } from './retention.service.js';

/** Conservazione dei dati (`/retention`): l'API registra le scelte e accoda, il worker pulisce. */
@Module({
  imports: [ImportsModule],
  controllers: [RetentionController],
  providers: [RetentionService],
})
export class RetentionModule {}
