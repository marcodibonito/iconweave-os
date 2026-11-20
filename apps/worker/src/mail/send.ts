import { checkOutboundEmailSend, type Database, loadOutboundSendAttachments } from '@iconweave/database';
import { type GmailCredentials, GmailSendProvider, type OutboundMessageAttachment, type Precondition, type ProviderRequest } from '@iconweave/integrations';

// Invio di email approvate dal proprietario: il fornitore vive nello stesso Tool Gateway degli altri lavori e parte solo
// dal lavoro `approval-execution` (consenso L2 sul payload esatto). Prima dell'effetto il Gateway chiede al dominio se
// l'email esiste ancora, combacia con il consenso e il destinatario è ancora in anagrafica: se no, non parte e il
// consenso non si consuma (alla prenotazione) oppure l'azione si annulla senza effetto (al reclamo).

/**
 * Byte degli allegati dell'azione d'invio (oggi il PDF di un'email d'offerta), dalla tabella degli allegati per la riga
 * del registro: una lettura breve fuori dalle transazioni del Gateway, subito prima dell'invio, mai una rigenerazione.
 * Il fornitore ne ricalcola dimensione e impronta contro il payload approvato.
 */
export function attachmentLoader(db: Database): (request: ProviderRequest) => Promise<OutboundMessageAttachment[]> {
  return async (request) => {
    if (!request.ledgerId) return [];
    const rows = await loadOutboundSendAttachments(db, request.organizationId, request.ledgerId);
    return rows.map((row) => ({ filename: row.filename, contentType: 'application/pdf' as const, content: row.content }));
  };
}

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
  /** Database da cui leggere i byte degli allegati (PDF dell'offerta); senza, un'email con allegato non parte. */
  db?: Database;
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
    ...(options.db ? { attachments: attachmentLoader(options.db) } : {}),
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
