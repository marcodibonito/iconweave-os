import { Module } from '@nestjs/common';
import { AgentBudgetService } from './agent-budget.service.js';
import { ModelBudgetService } from './model-budget.service.js';
import { ModelsController } from './models.controller.js';
import { ModelsService } from './models.service.js';

/**
 * Un modello per agente: compiti, catalogo, assegnazioni, forzature, registro delle chiamate, strade e tetto di spesa
 * (`/models/...`).
 */
@Module({
  controllers: [ModelsController],
  providers: [ModelsService, ModelBudgetService, AgentBudgetService],
  exports: [ModelBudgetService, AgentBudgetService],
})
export class ModelsModule {}
