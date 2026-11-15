import { checkOutboundEmailSend } from '@iconweave/database';
import { type GmailCredentials, GmailSendProvider, type Precondition } from '@iconweave/integrations';

// Invio di email approvate dal proprietario: il fornitore vive nello stesso Tool Gateway degli altri lavori e parte solo
// dal lavoro `approval-execution` (consenso L2 sul payload esatto). Prima dell'effetto il Gateway chiede al dominio se
// l'email esiste ancora, combacia con il consenso e il destinatario è ancora in anagrafica: se no, non parte e il
// consenso non si consuma (alla prenotazione) oppure l'azione si annulla senza effetto (al reclamo).

/** Ricontrollo del destinatario e dell'email, per l'operazione d'invio (letture nella transazione del Gateway). */
export const MAIL_SEND_PRECONDITIONS: Readonly<Record<string, Precondition>> = {
  'mail.message.send': (tx, input) => checkOutboundEmailSend(tx, input.organizationId, input.logicalActionId, input.payload),
};

export interface MailSendSetup {
  /** Il fornitore d'invio, solo con tutte le credenziali; altrimenti nessuno (operazione senza fornitore). */
  provider: GmailSendProvider | null;
  /** Condizioni del dominio da passare al Gateway: solo se il fornitore c'è (il Gateway le lega alle sue operazioni). */
  preconditions: Readonly<Record<string, Precondition>>;
  /** Riga di log all'avvio: mai i valori. */
  status: string;
}

export function mailSendSetup(options: {
  sendCredentials: GmailCredentials | null;
  /** Credenziali della lettura (stessa casella): servono solo a verificare un invio incerto. */
  readCredentials: GmailCredentials | null;
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  timeoutMs?: number;
  now?: () => number;
}): MailSendSetup {
  if (!options.sendCredentials) {
    return {
      provider: null,
      preconditions: {},
      status: 'invio email non configurato (manca GMAIL_SEND_REFRESH_TOKEN o una delle GMAIL_* condivise)',
    };
  }
  const provider = new GmailSendProvider({
    credentials: options.sendCredentials,
    readCredentials: options.readCredentials,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  return {
    provider,
    preconditions: MAIL_SEND_PRECONDITIONS,
    status: `invio email configurato (${provider.verifiable ? 'esiti incerti verificabili con la lettura' : 'esiti incerti non verificabili: manca la lettura della stessa casella'})`,
  };
}
