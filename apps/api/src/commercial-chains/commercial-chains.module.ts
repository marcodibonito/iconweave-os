import { Module } from '@nestjs/common';
import { ImportsModule } from '../imports/imports.module.js';
import { CommercialChainsController } from './commercial-chains.controller.js';
import { CommercialChainsService } from './commercial-chains.service.js';

/** Catena commerciale (`/commercial-chains`): l'API avvia, mostra e annulla; i passi li esegue il worker. */
@Module({
  imports: [ImportsModule],
  controllers: [CommercialChainsController],
  providers: [CommercialChainsService],
})
export class CommercialChainsModule {}
