import { Module } from '@nestjs/common';
import { BankAccountsService } from './bank-accounts.service.js';
import { BankAccountsController, BankImportProfilesController, BankStatementsController, BankTransactionsController } from './bank.controllers.js';
import { BankImportProfilesService } from './bank-import-profiles.service.js';
import { BankStatementsService } from './bank-statements.service.js';
import { BankTransactionsService } from './bank-transactions.service.js';

/** Conti bancari, estratti conto CAMT.053, CSV ed Excel con i profili di lettura, e movimenti (puntate 55 e 56). */
@Module({
  controllers: [BankAccountsController, BankImportProfilesController, BankStatementsController, BankTransactionsController],
  providers: [BankAccountsService, BankImportProfilesService, BankStatementsService, BankTransactionsService],
})
export class BankModule {}
