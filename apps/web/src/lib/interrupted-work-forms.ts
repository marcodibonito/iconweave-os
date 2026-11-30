// Modulo di «Chiedi di nuovo» un rapporto interrotto (puntata 65): nessun dato (il rapporto è nell'indirizzo, l'autore
// nella sessione). La regola è quella di @iconweave/contracts e dell'API; qui si traduce soltanto.
import { agentReportResumeSchema } from '@iconweave/contracts';
import type { FormSpec } from './crm-forms';

export const agentReportResumeSpec: FormSpec<Record<string, never>> = {
  fields: [],
  schema: agentReportResumeSchema,
  read: () => ({}),
};

export const INTERRUPTED_WORK_FORM_SPECS = { agentReportResume: agentReportResumeSpec } as const;
