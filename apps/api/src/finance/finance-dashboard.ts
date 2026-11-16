// La composizione del cruscotto sta in `@iconweave/database` (`finance-composition.ts`), condivisa con il worker che
// conta i segnali attivi per il riepilogo del mattino: qui si riesporta, stessa funzione e stesso comportamento.
export {
  composeCommissions,
  composeFinanceDashboard,
  type FinanceDashboardContext,
  financeFactsRange,
  financeThresholds,
} from '@iconweave/database';
