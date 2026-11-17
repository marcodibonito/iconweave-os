import { Module } from '@nestjs/common';
import { ModelsController } from './models.controller.js';
import { ModelsService } from './models.service.js';

/** Un modello per agente: compiti, catalogo, assegnazioni, forzature, registro delle chiamate, strade (`/models/...`). */
@Module({
  controllers: [ModelsController],
  providers: [ModelsService],
})
export class ModelsModule {}
