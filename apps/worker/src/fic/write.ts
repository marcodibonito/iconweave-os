import { FIC_PAYMENT_OPERATIONS } from '@iconweave/contracts';
import { checkFicPaymentUpdate } from '@iconweave/database';
import { FattureInCloudWriteProvider, type FattureInCloudWriteCredentials, type Precondition } from '@iconweave/integrations';

// Scrittura delle rate su Fatture in Cloud (incassi, pagamenti, storni; puntata 58). Il fornitore vive nello stesso Tool
// Gateway degli altri lavori e parte solo dal lavoro `approval-execution` (consenso L2 sul payload esatto). Token
// distinto da quello della lettura, letto solo qui:
// - `FIC_WRITE_ACCESS_TOKEN`: token con i permessi di modifica dei documenti; senza, il fornitore non si registra e la
//   scrittura resta «fornitore non registrato» (la richiesta approvata non parte, il consenso non si consuma);
// - `FIC_COMPANY_ID`: la stessa azienda della lettura.
// Prima dell'effetto il Gateway chiede al dominio se la richiesta esiste ancora e combacia con il consenso, se la rata
// è ancora aperta, il documento presente e il conto ancora collegato (`checkFicPaymentUpdate`).

export function readFicWriteCredentials(env: NodeJS.ProcessEnv): FattureInCloudWriteCredentials | null {
  const accessToken = env.FIC_WRITE_ACCESS_TOKEN?.trim();
  const companyId = env.FIC_COMPANY_ID?.trim();
  return accessToken && companyId ? { accessToken, companyId } : null;
}

const check: Precondition = (tx, input) =>
  checkFicPaymentUpdate(tx, input.organizationId, input.logicalActionId, input.operationType, input.payload);

/** Le condizioni per le due operazioni di scrittura. */
export const FIC_WRITE_PRECONDITIONS: Readonly<Record<string, Precondition>> = {
  [FIC_PAYMENT_OPERATIONS.issued]: check,
  [FIC_PAYMENT_OPERATIONS.received]: check,
};

export interface FicWriteSetup {
  provider: FattureInCloudWriteProvider | null;
  preconditions: Readonly<Record<string, Precondition>>;
  /** Riga di log all'avvio: mai i valori. */
  status: string;
}

export function ficWriteSetup(options: {
  credentials: FattureInCloudWriteCredentials | null;
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  timeoutMs?: number;
}): FicWriteSetup {
  if (!options.credentials) {
    return { provider: null, preconditions: {}, status: 'scrittura su Fatture in Cloud non configurata (manca FIC_WRITE_ACCESS_TOKEN o FIC_COMPANY_ID)' };
  }
  const provider = new FattureInCloudWriteProvider({
    credentials: options.credentials,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  });
  return { provider, preconditions: FIC_WRITE_PRECONDITIONS, status: 'scrittura su Fatture in Cloud configurata (incassi, pagamenti e storni con il consenso)' };
}
