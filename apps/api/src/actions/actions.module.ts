import { Module } from '@nestjs/common';
import { ImportsModule } from '../imports/imports.module.js';
import { ActionsController } from './actions.controller.js';
import { ActionsService } from './actions.service.js';

/** Azioni logiche: lettura (elenco e scheda) e avvio della verifica di un esito incerto (indirizzi del proprietario). */
@Module({
  imports: [ImportsModule],
  controllers: [ActionsController],
  providers: [ActionsService],
})
export class ActionsModule {}
