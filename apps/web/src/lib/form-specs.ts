// Tutti i moduli che una pagina può indicare per nome al modulo nel browser (components/form.tsx):
// anagrafiche e CRM, contratti, abbonamenti, F24 e scadenze, governo delle azioni (arresto e policy), fatture,
// provvigioni, posta (lettura e invio con il consenso), consensi sulle azioni L2, riconciliazione delle azioni incerte, tema dell'interfaccia, modelli per agente,
// listino dei servizi, costo giornaliero interno, giudizio sui rapporti e riferimento manuale degli agenti, iniziative e loro tetti, verbali dei gate, conti bancari, giroconti, riconciliazione, registrazione su Fatture in Cloud, spese, verifica delle azioni logiche, compiti degli agenti e battito, backup, ripresa di un rapporto interrotto, conservazione dei dati, catena commerciale, tetto mensile per agente.
import { ACCOUNTING_FORM_SPECS } from './accounting-forms';
import { ACTION_FORM_SPECS } from './action-forms';
import { AGENT_BUDGET_FORM_SPECS } from './agent-budget-forms';
import { AGENT_TASK_FORM_SPECS } from './agent-task-forms';
import { AGENT_COST_FORM_SPECS } from './agent-cost-forms';
import { APPROVAL_FORM_SPECS } from './approval-forms';
import { BACKUP_FORM_SPECS } from './backup-forms';
import { BANK_FORM_SPECS } from './bank-forms';
import { COMMERCIAL_CHAIN_FORM_SPECS } from './commercial-chain-forms';
import { COMMISSION_FORM_SPECS } from './commission-forms';
import { FORM_SPECS as CRM_FORM_SPECS } from './crm-forms';
import { DELEGATION_FORM_SPECS } from './delegation-forms';
import { GATE_FORM_SPECS } from './gate-forms';
import { GOVERNANCE_FORM_SPECS } from './governance-forms';
import { INITIATIVE_FORM_SPECS } from './initiative-forms';
import { INTERNAL_COST_FORM_SPECS } from './internal-cost-forms';
import { INTERNAL_TRANSFER_FORM_SPECS } from './internal-transfer-forms';
import { INTERRUPTED_WORK_FORM_SPECS } from './interrupted-work-forms';
import { INVOICE_FORM_SPECS } from './invoice-forms';
import { MAIL_FORM_SPECS } from './mail-forms';
import { MODEL_FORM_SPECS } from './model-forms';
import { PAYMENT_MATCH_FORM_SPECS } from './payment-match-forms';
import { FIC_PAYMENT_FORM_SPECS } from './fic-payment-forms';
import { EXPENSE_FORM_SPECS } from './expense-forms';
import { NOTIFICATION_FORM_SPECS } from './notification-forms';
import { OUTBOUND_EMAIL_FORM_SPECS } from './outbound-email-forms';
import { RECONCILIATION_FORM_SPECS } from './reconciliation-forms';
import { RETENTION_FORM_SPECS } from './retention-forms';
import { SERVICE_CATALOG_FORM_SPECS } from './service-catalog-forms';
import { THEME_FORM_SPECS } from './theme-forms';

export const FORM_SPECS = {
  ...CRM_FORM_SPECS, ...ACCOUNTING_FORM_SPECS, ...GOVERNANCE_FORM_SPECS, ...INVOICE_FORM_SPECS,
  ...COMMISSION_FORM_SPECS, ...MAIL_FORM_SPECS, ...APPROVAL_FORM_SPECS, ...RECONCILIATION_FORM_SPECS,
  ...OUTBOUND_EMAIL_FORM_SPECS, ...NOTIFICATION_FORM_SPECS, ...THEME_FORM_SPECS, ...MODEL_FORM_SPECS, ...SERVICE_CATALOG_FORM_SPECS,
  ...INTERNAL_COST_FORM_SPECS, ...AGENT_COST_FORM_SPECS, ...INITIATIVE_FORM_SPECS, ...GATE_FORM_SPECS, ...BANK_FORM_SPECS,
  ...INTERNAL_TRANSFER_FORM_SPECS, ...PAYMENT_MATCH_FORM_SPECS, ...FIC_PAYMENT_FORM_SPECS,
  ...EXPENSE_FORM_SPECS, ...ACTION_FORM_SPECS, ...AGENT_TASK_FORM_SPECS, ...BACKUP_FORM_SPECS, ...INTERRUPTED_WORK_FORM_SPECS,
  ...RETENTION_FORM_SPECS, ...DELEGATION_FORM_SPECS, ...COMMERCIAL_CHAIN_FORM_SPECS, ...AGENT_BUDGET_FORM_SPECS,
} as const;

export type FormSpecName = keyof typeof FORM_SPECS;
