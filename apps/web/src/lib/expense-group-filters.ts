// Campi del filtro delle uscite a gruppi (puntata 99), uguali nell'elenco dei gruppi e nella pagina di un gruppo.
import { type BankAccountResponse, EXPENSE_SIGNAL_FILTERS } from '@iconweave/contracts';
import { accountLabel } from './bank-labels';
import { SIGNAL_FILTER_LABEL } from './expense-group-labels';

export const accountField = (accounts: readonly BankAccountResponse[], value: string | undefined) => ({
  name: 'conto',
  label: 'Conto',
  value: value ?? '',
  allLabel: 'Tutti i conti',
  options: accounts.map((account) => ({ value: account.id, label: accountLabel(account) })),
});

export const signalField = (value: string | undefined) => ({
  name: 'segnale',
  label: 'Segnale',
  value: value ?? '',
  allLabel: 'Con e senza segnali',
  options: EXPENSE_SIGNAL_FILTERS.map((signal) => ({ value: signal, label: SIGNAL_FILTER_LABEL[signal] })),
});
