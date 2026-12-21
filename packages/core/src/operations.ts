import type { RiskLevel } from './levels.js';

/**
 * Condizione che alza il livello di un'operazione. Il livello può solo salire, mai scendere.
 * - `recipients_present`: ci sono destinatari esterni (il campo dei destinatari non è vuoto);
 * - `number_above`: un campo numerico del payload supera la soglia (per esempio un'esportazione massiva).
 */
export type Escalation =
  | { readonly when: 'recipients_present'; readonly level: RiskLevel; readonly reason: string }
  | {
      readonly when: 'number_above';
      readonly field: string;
      readonly threshold: number;
      readonly level: RiskLevel;
      readonly reason: string;
    };

/** Lettura (nessun effetto esterno, niente ledger) o effetto (passa dal ledger). */
export type OperationEffect = 'read' | 'effect';

export interface OperationDefinition {
  /** Tipo dell'operazione: `<sistema>.<oggetto>.<verbo>`. */
  readonly type: string;
  /** Fornitore che la esegue (destinazione effettiva). */
  readonly provider: string;
  readonly description: string;
  readonly baseLevel: RiskLevel;
  readonly effect: OperationEffect;
  /** Campi obbligatori del payload: assenti, nulli, testo vuoto o lista vuota ⇒ richiesta bloccata. */
  readonly requiredFields: readonly string[];
  /** Campo del payload che identifica la risorsa (calendario, casella, azienda su Fatture in Cloud). */
  readonly resourceField?: string;
  /** Campo del payload con i destinatari esterni (lista di indirizzi). */
  readonly recipientsField?: string;
  readonly escalations: readonly Escalation[];
  /** Ammessa anche con l'arresto di emergenza attivo: solo la notifica Telegram. */
  readonly allowedDuringEmergencyStop?: boolean;
}

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
};

const EXPORT_LIMIT = 100;
const massiveExport: Escalation = {
  when: 'number_above',
  field: 'limit',
  threshold: EXPORT_LIMIT,
  level: 'L1',
  reason: `Lettura di oltre ${EXPORT_LIMIT} documenti: esportazione massiva`,
};

/**
 * Registro delle operazioni. Ciò che non è qui non esiste: il Governor lo nega. Togliere un'operazione non riscrive
 * la storia della policy: una capability rimasta in una versione salvata il Governor la ignora e si può solo revocare
 * (`fic.payments.list`, «lettura di rate e pagamenti», tolta nella puntata 58: nessun fornitore la eseguiva, le rate
 * arrivano dentro i documenti).
 * Collegate a un servizio reale: le letture di Fatture in Cloud (fatture emesse e ricevute) e di Gmail (messaggi e
 * allegati, in sola lettura) e Google Calendar (lettura, creazione, aggiornamento e annullamento degli eventi sul solo
 * calendario dedicato alle scadenze) e l'invio di email di Gmail (L2, con il consenso del proprietario) e la registrazione
 * su Fatture in Cloud di incassi, pagamenti e storni di una rata (L2, con il consenso del proprietario). Nessun comando
 * generico, nessuna operazione sui calendari altrui.
 */
export const OPERATIONS: readonly OperationDefinition[] = deepFreeze([
  {
    type: 'fic.issued_invoices.list',
    provider: 'fatture-in-cloud',
    description: 'Lettura di una pagina di fatture e note di credito emesse da Fatture in Cloud, con le loro rate',
    baseLevel: 'L0',
    effect: 'read',
    requiredFields: ['companyId'],
    resourceField: 'companyId',
    escalations: [massiveExport],
  },
  {
    type: 'fic.received_invoices.list',
    provider: 'fatture-in-cloud',
    description: 'Lettura di una pagina di documenti ricevuti da Fatture in Cloud (spese e note di credito), con le loro rate',
    baseLevel: 'L0',
    effect: 'read',
    requiredFields: ['companyId'],
    resourceField: 'companyId',
    escalations: [massiveExport],
  },
  {
    type: 'fic.payment_accounts.list',
    provider: 'fatture-in-cloud',
    // Realizzata dal fornitore di lettura (`FIC_ACCESS_TOKEN`): `GET /c/{company_id}/info/payment_accounts`. La usa
    // l'importazione per tenere l'elenco dei conti di pagamento a cui collegare i conti bancari e PayPal.
    description: 'Lettura dei conti di pagamento configurati in Fatture in Cloud',
    baseLevel: 'L0',
    effect: 'read',
    requiredFields: ['companyId'],
    resourceField: 'companyId',
    escalations: [],
  },
  {
    type: 'fic.received_document_categories.list',
    provider: 'fatture-in-cloud',
    // Realizzata dal fornitore di lettura (`FIC_ACCESS_TOKEN`): `GET /c/{company_id}/info/received_document_categories`
    // (puntata 59). La usa l'importazione per tenere l'elenco delle categorie delle spese, scelte poi dal proprietario.
    description: 'Lettura delle categorie dei documenti ricevuti configurate in Fatture in Cloud',
    baseLevel: 'L0',
    effect: 'read',
    requiredFields: ['companyId'],
    resourceField: 'companyId',
    escalations: [],
  },
  {
    type: 'fic.clients.list',
    provider: 'fatture-in-cloud',
    // Realizzata dal fornitore di lettura (`FIC_ACCESS_TOKEN`, permesso `entity.clients:r`): `GET /c/{company_id}/entities/
    // clients` (puntata 102). La usa l'importazione, dopo i documenti, per riempire le email che mancano in anagrafica.
    description: 'Lettura di una pagina di clienti di Fatture in Cloud: identificativo, email e presenza della PEC',
    baseLevel: 'L0',
    effect: 'read',
    requiredFields: ['companyId'],
    resourceField: 'companyId',
    escalations: [massiveExport],
  },
  {
    type: 'fic.suppliers.list',
    provider: 'fatture-in-cloud',
    // Realizzata dal fornitore di lettura (`FIC_ACCESS_TOKEN`, permesso `entity.suppliers:r`): `GET /c/{company_id}/entities/
    // suppliers` (puntata 102). La usa l'importazione, dopo i documenti, per riempire le email che mancano in anagrafica.
    description: 'Lettura di una pagina di fornitori di Fatture in Cloud: identificativo, email e presenza della PEC',
    baseLevel: 'L0',
    effect: 'read',
    requiredFields: ['companyId'],
    resourceField: 'companyId',
    escalations: [massiveExport],
  },
  {
    type: 'fic.document.get',
    provider: 'fatture-in-cloud',
    // Realizzata dal fornitore di scrittura (`FIC_WRITE_ACCESS_TOKEN`): un solo documento con le sue rate, la stessa
    // lettura che il fornitore fa prima e dopo ogni registrazione e nella verifica di un esito incerto.
    description: 'Lettura di un solo documento (fattura o nota di credito, emessa o ricevuta) con le sue rate',
    baseLevel: 'L0',
    effect: 'read',
    requiredFields: ['companyId', 'direction', 'documentId'],
    resourceField: 'companyId',
    escalations: [],
  },
  {
    type: 'fic.issued_invoice.payment.update',
    provider: 'fatture-in-cloud',
    // Prima scrittura su Fatture in Cloud (puntata 58): una sola rata di un documento emesso diventa pagata (incasso già
    // avvenuto, con data e conto) o stornata. Sempre L2: parte solo con il consenso del proprietario sul payload esatto.
    // Registrare un incasso già avvenuto non è eseguire un pagamento (quello resta L3 e il sistema non lo fa).
    description: 'Registrazione su Fatture in Cloud dell’incasso o dello storno di una rata di un documento emesso',
    baseLevel: 'L2',
    effect: 'effect',
    requiredFields: ['companyId', 'documentId', 'paymentId', 'action', 'amount'],
    resourceField: 'companyId',
    escalations: [],
  },
  {
    type: 'fic.received_invoice.payment.update',
    provider: 'fatture-in-cloud',
    // Come sopra, per un documento ricevuto: pagamento già avvenuto (con data e conto) o storno di una rata.
    description: 'Registrazione su Fatture in Cloud del pagamento o dello storno di una rata di un documento ricevuto',
    baseLevel: 'L2',
    effect: 'effect',
    requiredFields: ['companyId', 'documentId', 'paymentId', 'action', 'amount'],
    resourceField: 'companyId',
    escalations: [],
  },
  {
    type: 'mail.messages.list',
    provider: 'gmail',
    description: 'Lettura dei messaggi di una casella di posta',
    baseLevel: 'L0',
    effect: 'read',
    requiredFields: ['mailbox'],
    resourceField: 'mailbox',
    escalations: [massiveExport],
  },
  {
    type: 'mail.attachment.get',
    provider: 'gmail',
    description: 'Lettura di un allegato di un messaggio (per esempio il PDF di un F24): un solo documento',
    baseLevel: 'L0',
    effect: 'read',
    requiredFields: ['mailbox', 'messageId', 'attachmentId'],
    resourceField: 'mailbox',
    escalations: [],
  },
  {
    type: 'calendar.events.list',
    provider: 'google-calendar',
    description: 'Lettura degli eventi di un calendario',
    baseLevel: 'L0',
    effect: 'read',
    requiredFields: ['calendarId', 'from', 'to'],
    resourceField: 'calendarId',
    escalations: [],
  },
  {
    type: 'calendar.event.get',
    provider: 'google-calendar',
    description: 'Lettura di un solo evento di un calendario, per identificativo (confronto con lo scadenzario)',
    baseLevel: 'L0',
    effect: 'read',
    requiredFields: ['calendarId', 'eventId'],
    resourceField: 'calendarId',
    escalations: [],
  },
  {
    type: 'calendar.event.create',
    provider: 'google-calendar',
    description: 'Creazione di un evento di calendario; con invitati è una comunicazione in uscita',
    baseLevel: 'L1',
    effect: 'effect',
    requiredFields: ['calendarId', 'title', 'start', 'end'],
    resourceField: 'calendarId',
    recipientsField: 'attendees',
    escalations: [{ when: 'recipients_present', level: 'L2', reason: 'Evento con invitati: comunicazione in uscita' }],
  },
  {
    type: 'calendar.event.update',
    provider: 'google-calendar',
    description: 'Aggiornamento di un evento di calendario (anche il ripristino); con invitati è una comunicazione in uscita',
    baseLevel: 'L1',
    effect: 'effect',
    requiredFields: ['calendarId', 'eventId', 'title', 'start', 'end'],
    resourceField: 'calendarId',
    recipientsField: 'attendees',
    escalations: [{ when: 'recipients_present', level: 'L2', reason: 'Evento con invitati: comunicazione in uscita' }],
  },
  {
    type: 'calendar.event.cancel',
    provider: 'google-calendar',
    description: 'Annullamento di un evento di calendario; con invitati è una comunicazione in uscita',
    baseLevel: 'L1',
    effect: 'effect',
    requiredFields: ['calendarId', 'eventId'],
    resourceField: 'calendarId',
    recipientsField: 'attendees',
    escalations: [{ when: 'recipients_present', level: 'L2', reason: 'Evento con invitati: comunicazione in uscita' }],
  },
  {
    type: 'mail.message.send',
    provider: 'gmail',
    // Realizzata dal fornitore di invio di Gmail (permesso `gmail.send`, distinto dalla lettura): un solo destinatario
    // in `to`, oggetto e testo semplice esatti; per l'email di un'offerta anche un PDF dichiarato nel payload (nome, tipo,
    // dimensione, impronta: mai i byte). Sempre L2: parte solo con il consenso del proprietario sul payload.
    description: 'Invio di una email di testo a un destinatario, al più con un PDF (consenso del proprietario sul testo e sull’allegato esatti)',
    baseLevel: 'L2',
    effect: 'effect',
    requiredFields: ['mailbox', 'to', 'subject', 'body'],
    resourceField: 'mailbox',
    recipientsField: 'to',
    escalations: [],
  },
  {
    type: 'telegram.notification.send',
    provider: 'telegram',
    // Realizzata da `TelegramProvider`: testo semplice verso la sola conversazione configurata nel worker. La risorsa è
    // `chat`, sempre l'alias `telegram:proprietario` (l'identificativo vero resta nel worker): la capability del
    // `notifier` si concede su quella risorsa, come per posta, calendario e Fatture in Cloud.
    description: 'Notifica Telegram al proprietario: solo avviso con link, nessun effetto di consenso',
    baseLevel: 'L0',
    effect: 'effect',
    requiredFields: ['chat', 'text'],
    resourceField: 'chat',
    escalations: [],
    allowedDuringEmergencyStop: true,
  },
  {
    type: 'payment.transfer.execute',
    provider: 'bank',
    description: 'Pagamento a un beneficiario: riservato al proprietario',
    baseLevel: 'L3',
    effect: 'effect',
    requiredFields: ['beneficiary', 'amount'],
    escalations: [],
  },
  {
    type: 'sdi.invoice.issue',
    provider: 'fatture-in-cloud',
    description: 'Emissione di una fattura verso SDI: riservata al proprietario',
    baseLevel: 'L3',
    effect: 'effect',
    requiredFields: ['invoiceId'],
    escalations: [],
  },
] satisfies OperationDefinition[]);

const byType = new Map(OPERATIONS.map((operation) => [operation.type, operation]));

/** L'operazione dichiarata con questo tipo, oppure undefined. */
export const findOperation = (type: string): OperationDefinition | undefined => byType.get(type);
