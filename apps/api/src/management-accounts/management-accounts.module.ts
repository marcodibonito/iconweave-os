import { Module } from '@nestjs/common';
import { ExpenseCategoryVatRatesController, ManagementAccountsController } from './management-accounts.controller.js';
import { ManagementAccountsService } from './management-accounts.service.js';

/** Bilancio gestionale e aliquote presunte delle categorie delle spese (puntata 60). */
@Module({
  controllers: [ManagementAccountsController, ExpenseCategoryVatRatesController],
  providers: [ManagementAccountsService],
})
export class ManagementAccountsModule {}
