import { Module } from '@nestjs/common';
import { ExpenseClassificationController, ExpensesController, ManualExpensesController } from './expenses.controller.js';
import { ExpenseGroupsService } from './expense-groups.service.js';
import { ExpensesService } from './expenses.service.js';

/** Spese: elenco unico, classificazione delle uscite e spese a mano (puntata 59). */
@Module({
  controllers: [ExpensesController, ExpenseClassificationController, ManualExpensesController],
  providers: [ExpensesService, ExpenseGroupsService],
})
export class ExpensesModule {}
