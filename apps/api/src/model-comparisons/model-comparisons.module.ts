import { Module } from '@nestjs/common';
import { ImportsModule } from '../imports/imports.module.js';
import { ModelComparisonsController } from './model-comparisons.controller.js';
import { ModelComparisonsService } from './model-comparisons.service.js';

/** Confronto tra modelli (`/models/comparisons`): l'API crea, accoda e mostra; il worker chiama i modelli. */
@Module({
  imports: [ImportsModule],
  controllers: [ModelComparisonsController],
  providers: [ModelComparisonsService],
})
export class ModelComparisonsModule {}
