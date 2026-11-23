import { Module } from '@nestjs/common';
import { BankAccountsService } from './bank-accounts.service.js';
import { BankAccountsController, BankStatementsController, BankTransactionsController } from './bank.controllers.js';
import { BankStatementsService } from './bank-statements.service.js';
import { BankTransactionsService } from './bank-transactions.service.js';

/** Conti bancari, estratti conto CAMT.053 e movimenti (puntata 55). */
@Module({
  controllers: [BankAccountsController, BankStatementsController, BankTransactionsController],
  providers: [BankAccountsService, BankStatementsService, BankTransactionsService],
})
export class BankModule {}
