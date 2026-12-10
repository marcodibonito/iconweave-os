import { Module } from '@nestjs/common';
import { DelegationsController } from './delegations.controller.js';
import { DelegationsService } from './delegations.service.js';

/** Deleghe a gradi (puntata 80): sola lettura. Concessione, modifica e revoca passano da `POST /policy/changes`. */
@Module({ controllers: [DelegationsController], providers: [DelegationsService] })
export class DelegationsModule {}
